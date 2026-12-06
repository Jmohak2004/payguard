#!/usr/bin/env node
/**
 * Idempotent Sepolia vault setup for the PayGuard Bloxchain vault.
 *
 * Run: node --env-file-if-exists=.env scripts/vault-setup.js [--fund <amount>] [--fund-agent-eth <eth>]
 *
 * Reads env (see .env.example "Bloxchain vault" block): SEPOLIA_RPC_URL,
 * OWNER_PRIVATE_KEY, BROADCASTER_PRIVATE_KEY (defaults to the owner, with a
 * warning), AGENT_PRIVATE_KEY (address only; never granted Owner/Broadcaster),
 * RECOVERY_ADDRESS (defaults to the owner), VAULT_TOKEN (defaults to Sepolia
 * USDC), VAULT_ADDRESS (or deployments/sepolia.json from a previous run).
 *
 * Steps (port of SPEC.md section 9 + the verified lib.mts/t1.mts/t2.mts flow):
 * mint a BasicAccount via the official BasicFactory (if no vault is known),
 * whitelist VAULT_TOKEN for ERC20 transfer, create the AGENT_SIGNER role and
 * grant the on-chain approval permissions (agent request/time-lock gates,
 * owner sign-approve/sign-cancel, broadcaster meta-execute). Existing vaults
 * get the same grants via one idempotent approvals-migration role batch.
 * Re-running skips the mint and any batch whose on-chain state already
 * exists. Writes deployments/sepolia.json (public addresses and tx links only).
 * --fund-agent-eth <eth> tops the agent wallet up with Sepolia ETH for request gas.
 *
 * Never prints private keys. Failures go through explainVaultError.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, createWalletClient, erc20Abi, http, keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import {
  assertOwnedAccount,
  BasicFactory,
  encodeAddFunctionToRole,
  encodeAddTargetToWhitelist,
  encodeAddWallet,
  encodeCreateRole,
  encodeRemoveFunctionFromRole,
  EngineBlox,
  GuardConfigActionType,
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  GuardController,
  guardConfigBatchExecutionParams,
  MetaTransactionSigner,
  RoleConfigActionType,
  roleConfigBatchExecutionParams,
  RUNTIME_RBAC_FUNCTION_SELECTORS,
  RuntimeRBAC,
  TxAction,
} from '@bloxchain/sdk';
import {
  buildApprovalsMigrationActions,
  buildFreshVaultGrants,
  needsApprovalsMigration,
  roleHashFor,
} from '../server/vault/migration.js';
import { readVaultConfig } from '../server/vault/config.js';
import {
  getFactorySendGasLimit,
  getGuardControllerDefinitions,
  getRuntimeRbacDefinitions,
  getSepoliaNetwork,
  getVaultFactory,
  SEPOLIA_CHAIN_ID,
} from '../server/vault/network.js';
import { explainVaultError } from '../server/vault/errors.js';

const TIME_LOCK_PERIOD_SEC = 86_400n;
const AGENT_ROLE_NAME = 'AGENT_SIGNER';
const AGENT_ROLE_MAX_WALLETS = 2n;
const META_TX_DEADLINE_SEC = 3600n;
/** Outer gas for config-batch submits (SPEC section 9.3: over-provision, basefee is ~0.001 gwei). */
const BATCH_SUBMIT_GAS = 40_000_000n;
/* Sepolia gas overlay; GAS_ENVELOPE is fork-era. */
const GUARD_BATCH_INNER_GAS = 8_000_000n;
const ROLE_BATCH_INNER_GAS = 15_000_000n;
const EXPLORER_TX_BASE = 'https://sepolia.etherscan.io/tx';
const CIRCLE_FAUCET_URL = 'https://faucet.circle.com';
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

const TRANSFER_SELECTOR = EngineBlox.ERC20_TRANSFER_SELECTOR;
const AGENT_ROLE = keccak256(toHex(AGENT_ROLE_NAME));

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const deploymentsPath = join(repoRoot, 'deployments', 'sepolia.json');

function fail(message) {
  console.error(`vault-setup: ${message}`);
  process.exit(1);
}

function explorerTx(hash) {
  return `${EXPLORER_TX_BASE}/${hash}`;
}

/** Encode one grant/migration spec into a role-config batch action. */
function encodeGrantAction(publicClient, rbacDefs, spec) {
  if (spec.op === 'remove') {
    return {
      actionType: RoleConfigActionType.REMOVE_FUNCTION_FROM_ROLE,
      data: encodeRemoveFunctionFromRole(publicClient, rbacDefs, roleHashFor(spec.role), spec.selector),
    };
  }
  return {
    actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
    data: encodeAddFunctionToRole(publicClient, rbacDefs, roleHashFor(spec.role), {
      functionSelector: spec.selector,
      grantedActionsBitmap: spec.bitmap,
      handlerForSelectors: spec.handlers,
    }),
  };
}

/** Parse a human token amount ("10", "2.5") into base units. Fails closed. */
function parseHumanAmount(text, decimals, label) {
  if (typeof text !== 'string' || !/^\d+(\.\d+)?$/.test(text)) {
    fail(`${label} must be a positive number like "10" or "2.5".`);
  }
  const [whole, frac = ''] = text.split('.');
  if (frac.length > decimals) {
    fail(`${label} has more decimals than the token supports (${decimals}).`);
  }
  const value = BigInt(whole) * 10n ** BigInt(decimals) + (frac === '' ? 0n : BigInt(frac.padEnd(decimals, '0')));
  if (value <= 0n) fail(`${label} must be greater than zero.`);
  return value;
}

function loadPrevious() {
  if (!existsSync(deploymentsPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(deploymentsPath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

async function main() {
  // Pure env validation first: no network calls happen before this passes.
  const missing = ['SEPOLIA_RPC_URL', 'OWNER_PRIVATE_KEY', 'AGENT_PRIVATE_KEY'].filter((k) => !process.env[k]);
  if (missing.length) {
    fail(`missing required env: ${missing.join(', ')}. Copy .env.example to .env and fill them in.`);
  }
  const raw = { ...process.env };
  // BROADCASTER_PRIVATE_KEY is optional: readVaultConfig falls back to the
  // owner key (normalized with or without 0x). Warn here to preserve the
  // existing setup behaviour.
  const broadcasterDefaulted =
    typeof raw.BROADCASTER_PRIVATE_KEY !== 'string' || raw.BROADCASTER_PRIVATE_KEY.trim() === '';
  let config;
  try {
    config = readVaultConfig(raw);
  } catch (err) {
    fail(err.message);
  }
  if (broadcasterDefaulted) {
    console.warn('vault-setup: warning: BROADCASTER_PRIVATE_KEY is unset, using the owner as broadcaster.');
  }

  const owner = privateKeyToAccount(config.ownerPrivateKey);
  const broadcaster = privateKeyToAccount(config.broadcasterPrivateKey);
  const agent = privateKeyToAccount(config.agentPrivateKey);
  if (agent.address.toLowerCase() === owner.address.toLowerCase()) {
    fail('AGENT_PRIVATE_KEY must belong to a dedicated agent address, never the owner.');
  }
  if (agent.address.toLowerCase() === broadcaster.address.toLowerCase()) {
    fail('AGENT_PRIVATE_KEY must belong to a dedicated agent address, never the broadcaster.');
  }
  const recovery = process.env.RECOVERY_ADDRESS || owner.address;
  if (!ADDRESS_RE.test(recovery)) fail('RECOVERY_ADDRESS is invalid (want a 0x address).');
  const token = config.token;

  const fundFlag = process.argv.indexOf('--fund');
  const fundAmount = fundFlag === -1 ? null : parseHumanAmount(process.argv[fundFlag + 1], config.tokenDecimals, '--fund <amount>');

  const previous = loadPrevious();
  let vault = process.env.VAULT_ADDRESS || previous?.vault || undefined;
  if (vault !== undefined && !ADDRESS_RE.test(vault)) fail('VAULT_ADDRESS is invalid (want a 0x address).');
  const sameVault = (entry) => typeof vault === 'string' && entry?.vault?.toLowerCase?.() === vault.toLowerCase();

  const network = getSepoliaNetwork();
  const catalog = typeof network?.catalog === 'string' ? network.catalog : 'createx-v1.1.0';
  const publicClient = createPublicClient({ chain: sepolia, transport: http(config.rpcUrl) });
  const ownerWallet = createWalletClient({ account: owner, chain: sepolia, transport: http(config.rpcUrl) });
  const broadcasterWallet = createWalletClient({ account: broadcaster, chain: sepolia, transport: http(config.rpcUrl) });

  const txLinks = { mint: sameVault(previous?.mint) ? previous.mint : null };
  let guardTx = sameVault(previous?.guardBatch) && previous?.guardBatch?.token?.toLowerCase?.() === token.toLowerCase()
    ? previous.guardBatch
    : null;
  let roleTx = sameVault(previous?.roleBatch)
    && previous?.roleBatch?.agentRole?.toLowerCase?.() === AGENT_ROLE.toLowerCase()
    && previous?.roleBatch?.agent?.toLowerCase?.() === agent.address.toLowerCase()
    ? previous.roleBatch
    : null;

  const guardDefs = getGuardControllerDefinitions();
  const rbacDefs = getRuntimeRbacDefinitions();

  /** Owner signs a controller/role config batch; the broadcaster submits it (lib.mts guardBatch/roleBatch). */
  async function signConfigBatch(kind, executionParams, innerGas) {
    const isGuard = kind === 'guard';
    const reader = new GuardController(publicClient, ownerWallet, vault, sepolia);
    const params = await reader.createMetaTxParams(
      vault,
      isGuard
        ? GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_META_SELECTOR
        : RUNTIME_RBAC_FUNCTION_SELECTORS.ROLE_CONFIG_BATCH_META_SELECTOR,
      TxAction.SIGN_META_REQUEST_AND_APPROVE,
      META_TX_DEADLINE_SEC,
      0n,
      owner.address,
    );
    const unsigned = await reader.generateUnsignedMetaTransactionForNew(
      owner.address,
      vault,
      0n,
      innerGas,
      keccak256(toHex(isGuard ? 'CONTROLLER_CONFIG_BATCH' : 'ROLE_CONFIG_BATCH')),
      isGuard
        ? GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR
        : RUNTIME_RBAC_FUNCTION_SELECTORS.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
      executionParams,
      params,
    );
    return new MetaTransactionSigner(publicClient, ownerWallet, vault, sepolia).signMetaTransactionWithWallet(unsigned);
  }

  if (!vault) {
    const { factory } = getVaultFactory();
    const factoryClient = new BasicFactory(publicClient, ownerWallet, factory, sepolia, getFactorySendGasLimit());
    const mint = await factoryClient.cloneBlox(
      { initialOwner: owner.address, broadcaster: broadcaster.address, recovery, timeLockPeriodSec: TIME_LOCK_PERIOD_SEC },
      { from: owner.address },
    );
    const receipt = await mint.wait();
    vault = factoryClient.cloneAddressFromReceipt(receipt);
    if (!vault) throw new Error('The factory receipt did not contain a clone address.');
    await assertOwnedAccount(publicClient, vault, owner.address);
    txLinks.mint = { txHash: mint.hash, explorerUrl: explorerTx(mint.hash) };
    console.log(`vault-setup: minted vault ${vault}`);
    console.log(`vault-setup: mint tx ${explorerTx(mint.hash)}`);
  } else {
    await assertOwnedAccount(publicClient, vault, owner.address);
    console.log(`vault-setup: reusing vault ${vault}`);
  }

  const guardReader = new GuardController(publicClient, ownerWallet, vault, sepolia);
  const rbacReader = new RuntimeRBAC(publicClient, ownerWallet, vault, sepolia);
  const sameAddress = (a, b) => a?.toLowerCase?.() === b?.toLowerCase?.();

  async function isTokenWhitelisted() {
    try {
      const targets = await guardReader.getFunctionWhitelistTargets(TRANSFER_SELECTOR);
      return targets.some((t) => sameAddress(t, token));
    } catch {
      return false; // a fresh vault may gate reads before policy exists; then the batch runs
    }
  }

  async function agentRoleExists() {
    try {
      const roles = await rbacReader.getSupportedRoles();
      return roles.some((r) => sameAddress(r, AGENT_ROLE));
    } catch {
      return false; // same as above: a gated read means the role batch must run
    }
  }

  if (!guardTx && !(await isTokenWhitelisted())) {
    const signed = await signConfigBatch(
      'guard',
      guardConfigBatchExecutionParams(publicClient, guardDefs, [
        {
          actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST,
          data: encodeAddTargetToWhitelist(publicClient, guardDefs, TRANSFER_SELECTOR, token),
        },
      ]),
      GUARD_BATCH_INNER_GAS,
    );
    const submitter = new GuardController(publicClient, broadcasterWallet, vault, sepolia);
    const res = await submitter.guardConfigBatchRequestAndApprove(signed, { from: broadcaster.address, gas: BATCH_SUBMIT_GAS });
    await submitter.waitForTransactionAndAssertInner(res);
    guardTx = { token, txHash: res.hash, explorerUrl: explorerTx(res.hash) };
    console.log(`vault-setup: whitelisted token for ERC20 transfer: ${explorerTx(res.hash)}`);
  } else {
    console.log('vault-setup: token already whitelisted for ERC20 transfer, skipping guard batch.');
  }

  if (!roleTx && !(await agentRoleExists())) {
    const signed = await signConfigBatch(
      'role',
      roleConfigBatchExecutionParams(publicClient, rbacDefs, [
        { actionType: RoleConfigActionType.CREATE_ROLE, data: encodeCreateRole(publicClient, rbacDefs, AGENT_ROLE_NAME, AGENT_ROLE_MAX_WALLETS) },
        { actionType: RoleConfigActionType.ADD_WALLET, data: encodeAddWallet(publicClient, rbacDefs, AGENT_ROLE, agent.address) },
        ...buildFreshVaultGrants().map(spec => encodeGrantAction(publicClient, rbacDefs, { ...spec, op: 'add' })),
      ]),
      ROLE_BATCH_INNER_GAS,
    );
    const submitter = new RuntimeRBAC(publicClient, broadcasterWallet, vault, sepolia);
    const res = await submitter.roleConfigBatchRequestAndApprove(signed, { from: broadcaster.address, gas: BATCH_SUBMIT_GAS });
    await submitter.waitForTransactionAndAssertInner(res);
    roleTx = { agentRole: AGENT_ROLE, agent: agent.address, txHash: res.hash, explorerUrl: explorerTx(res.hash) };
    console.log(`vault-setup: created AGENT_SIGNER role and grants: ${explorerTx(res.hash)}`);
  } else {
    console.log('vault-setup: AGENT_SIGNER role already exists, skipping role batch.');
  }

  let approvalsMigration = sameVault(previous?.approvalsMigration) ? previous.approvalsMigration : null;
  if (!approvalsMigration) {
    let agentPermissions = null;
    try {
      agentPermissions = await rbacReader.getActiveRolePermissions(AGENT_ROLE, owner.address);
    } catch {
      agentPermissions = null;
    }
    if (!needsApprovalsMigration(agentPermissions)) {
      console.log('vault-setup: agent already has the on-chain approval grants, skipping migration.');
    } else {
      const signed = await signConfigBatch(
        'role',
        roleConfigBatchExecutionParams(
          publicClient,
          rbacDefs,
          buildApprovalsMigrationActions().map(spec => encodeGrantAction(publicClient, rbacDefs, spec)),
        ),
        ROLE_BATCH_INNER_GAS,
      );
      const submitter = new RuntimeRBAC(publicClient, broadcasterWallet, vault, sepolia);
      const res = await submitter.roleConfigBatchRequestAndApprove(signed, { from: broadcaster.address, gas: BATCH_SUBMIT_GAS });
      await submitter.waitForTransactionAndAssertInner(res);
      approvalsMigration = { txHash: res.hash, explorerUrl: explorerTx(res.hash) };
      console.log(`vault-setup: migrated vault to on-chain approvals: ${explorerTx(res.hash)}`);
    }
  } else {
    console.log('vault-setup: approvals migration already recorded, skipping.');
  }

  const fundAgentEthFlag = process.argv.indexOf('--fund-agent-eth');
  const fundAgentEth = fundAgentEthFlag === -1 ? null : parseHumanAmount(process.argv[fundAgentEthFlag + 1], 18, '--fund-agent-eth <eth>');
  if (fundAgentEth !== null) {
    const agentBalance = await publicClient.getBalance({ address: agent.address });
    if (agentBalance >= fundAgentEth) {
      console.log('vault-setup: agent ETH balance already covers --fund-agent-eth, skipping.');
    } else {
      const hash = await ownerWallet.sendTransaction({ to: agent.address, value: fundAgentEth });
      await publicClient.waitForTransactionReceipt({ hash });
      console.log(`vault-setup: funded agent with ${process.argv[fundAgentEthFlag + 1]} ETH: ${explorerTx(hash)}`);
    }
  }

  if (fundAmount !== null) {
    const hash = await ownerWallet.writeContract({
      address: token,
      abi: erc20Abi,
      functionName: 'transfer',
      args: [vault, fundAmount],
    });
    await publicClient.waitForTransactionReceipt({ hash });
    console.log(`vault-setup: funded vault with ${process.argv[fundFlag + 1]} tokens: ${explorerTx(hash)}`);
  }

  mkdirSync(dirname(deploymentsPath), { recursive: true });
  writeFileSync(
    deploymentsPath,
    `${JSON.stringify(
      {
        chainId: SEPOLIA_CHAIN_ID,
        vault,
        token,
        tokenDecimals: config.tokenDecimals,
        owner: owner.address,
        broadcaster: broadcaster.address,
        agent: agent.address,
        agentRole: AGENT_ROLE,
        catalog,
        mint: txLinks.mint,
        guardBatch: guardTx,
        roleBatch: roleTx,
        approvalsMigration,
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    )}\n`,
  );
  console.log(`vault-setup: wrote ${deploymentsPath}`);
  console.log(`VAULT_ADDRESS=${vault}`);
  if (fundAmount === null) {
    console.log(`vault-setup: no funds moved. Fund the vault with Sepolia USDC (${CIRCLE_FAUCET_URL}), or re-run with --fund <amount>.`);
  }
}

main().catch((err) => {
  const explained = explainVaultError(err);
  console.error(`vault-setup: failed [${explained.errorName}]: ${explained.message}`);
  console.error(`vault-setup: hint: ${explained.hint}`);
  process.exit(1);
});
