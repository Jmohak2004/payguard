#!/usr/bin/env node
/**
 * Vault demo CLI for the PayGuard Bloxchain vault (Ethereum Sepolia).
 *
 * Run: node --env-file-if-exists=.env scripts/vault-demo.js <command>
 *
 *   pay <to|name.eth> <amount>      agent signs + broadcaster executes an allowed
 *                                   VAULT_TOKEN transfer; prints the Etherscan link.
 *   offpolicy <to> <amount> [--broadcast]
 *                                   agent signs a transfer of a NON-whitelisted ERC20
 *                                   (VAULT_OFFPOLICY_TOKEN, default Sepolia WETH) to prove
 *                                   the chain rejects it. Without --broadcast it only shows
 *                                   the strict-simulation rejection; with --broadcast it
 *                                   force-broadcasts once for a red on-chain "Fail" tx.
 *   status                          vault balances + role/whitelist readout.
 *   request <to> <amount>          agent requests an on-chain time-locked transfer (needs owner approve).
 *   pending                         list pending on-chain time-lock transfer requests.
 *   approve <txId>                  owner signs + broadcaster submits the approve meta-tx.
 *   cancel <txId>                   owner signs + broadcaster submits the cancel meta-tx.
 *
 * Amounts are human token units ("1.5" = 1.5 tokens). Never prints private keys.
 * Failures go through explainVaultError.
 */
import { createPublicClient, createWalletClient, erc20Abi, http, keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import { EngineBlox, GuardController, RuntimeRBAC } from '@bloxchain/sdk';
import { createVaultClient } from '../server/vault/client.js';
import { readVaultConfig } from '../server/vault/config.js';
import { explainVaultError } from '../server/vault/errors.js';
import { resolveSeller } from '../src/providers/ens.js';

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const AGENT_ROLE = keccak256(toHex('AGENT_SIGNER'));
const DEFAULT_OFFPOLICY_TOKEN = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14'; // Sepolia WETH
const FALLBACK_OFFPOLICY_DECIMALS = 18;

function fail(message) {
  console.error(`vault-demo: ${message}`);
  process.exit(1);
}

function usage() {
  console.log('usage: node --env-file-if-exists=.env scripts/vault-demo.js <pay|offpolicy|status|request|pending|approve|cancel> [...]');
  console.log('  pay <to> <amount>               allowed VAULT_TOKEN transfer, agent signs + broadcaster executes');
  console.log('  offpolicy <to> <amount> [--broadcast]   non-whitelisted token transfer the chain must reject');
  console.log('  status                          balances + role/whitelist readout');
  console.log('  request <to> <amount>          agent requests an on-chain time-locked transfer');
  console.log('  pending                         list pending on-chain transfer requests');
  console.log('  approve <txId>                  owner-signed approve meta-tx, broadcaster submits');
  console.log('  cancel <txId>                   owner-signed cancel meta-tx, broadcaster submits');
}

/** Parse a human token amount ("10", "2.5") into base units. Fails closed. */
function parseHumanAmount(text, decimals) {
  if (typeof text !== 'string' || !/^\d+(\.\d+)?$/.test(text)) {
    fail(`amount must be a positive number like "10" or "2.5" (got "${text ?? ''}").`);
  }
  const [whole, frac = ''] = text.split('.');
  if (frac.length > decimals) fail(`amount has more decimals than the token supports (${decimals}).`);
  const value = BigInt(whole) * 10n ** BigInt(decimals) + (frac === '' ? 0n : BigInt(frac.padEnd(decimals, '0')));
  if (value <= 0n) fail('amount must be greater than zero.');
  return value;
}

function formatHuman(base, decimals) {
  const s = base.toString();
  if (decimals === 0) return s;
  const padded = s.padStart(decimals + 1, '0');
  const int = padded.slice(0, -decimals);
  const frac = padded.slice(-decimals).replace(/0+$/, '');
  return frac === '' ? int : `${int}.${frac}`;
}

function loadConfig() {
  try {
    return readVaultConfig(process.env);
  } catch (err) {
    fail(err.message);
  }
  throw new Error('unreachable');
}

/** Accept a 0x address or a Sepolia ENS name; names resolve live from the seller's ENS records. */
async function resolveRecipient(to) {
  if (ADDRESS_RE.test(to ?? '')) return to;
  if (typeof to !== 'string' || !to.endsWith('.eth')) fail('recipient must be a 0x address or an ENS name ending in .eth.');
  const client = createPublicClient({ chain: sepolia, transport: http(process.env.SEPOLIA_RPC_URL || undefined) });
  try {
    const seller = await resolveSeller({ client, name: to, chainId: sepolia.id });
    console.log(`vault-demo: ${seller.name} resolved on Sepolia ENS to ${seller.address} (payment-preference: ${JSON.stringify(seller.preferences)}).`);
    return seller.address;
  } catch (err) {
    fail(`could not resolve ${to} from ENS: ${err.shortMessage || err.message}`);
  }
}

async function cmdPay(toInput, amountText) {
  if (!toInput) fail('pay needs a recipient: pay <0x address | name.eth> <amount>.');
  const to = await resolveRecipient(toInput);
  const config = loadConfig();
  if (!config.vaultAddress) fail('VAULT_ADDRESS is not set. Run scripts/vault-setup.js first, then add the printed VAULT_ADDRESS= line to .env.');
  const amount = parseHumanAmount(amountText, config.tokenDecimals);
  const client = createVaultClient({ config });
  let signed;
  try {
    signed = await client.signTransfer({ to, amount });
  } catch (err) {
    const explained = explainVaultError(err);
    fail(`signing failed [${explained.errorName}]: ${explained.message} Hint: ${explained.hint}`);
  }
  console.log(`vault-demo: agent signed a ${formatHuman(amount, config.tokenDecimals)} transfer to ${to}. Broadcasting...`);
  try {
    const result = await client.broadcast(signed);
    console.log(`vault-demo: executed: ${result.explorerUrl}`);
  } catch (err) {
    const explained = explainVaultError(err);
    fail(`broadcast rejected [${explained.errorName}]: ${explained.message} Hint: ${explained.hint}`);
  }
}

async function cmdOffpolicy(toInput, amountText, force) {
  if (!toInput) fail('offpolicy needs a recipient: offpolicy <0x address | name.eth> <amount> [--broadcast].');
  const to = await resolveRecipient(toInput);
  const config = loadConfig();
  if (!config.vaultAddress) fail('VAULT_ADDRESS is not set. Run scripts/vault-setup.js first, then add the printed VAULT_ADDRESS= line to .env.');
  const offToken = process.env.VAULT_OFFPOLICY_TOKEN || DEFAULT_OFFPOLICY_TOKEN;
  if (!ADDRESS_RE.test(offToken)) fail('VAULT_OFFPOLICY_TOKEN is invalid (want a 0x address).');
  if (offToken.toLowerCase() === config.token.toLowerCase()) {
    fail('VAULT_OFFPOLICY_TOKEN must differ from VAULT_TOKEN, or the transfer would be allowed.');
  }
  const client = createVaultClient({ config });
  let decimals = FALLBACK_OFFPOLICY_DECIMALS;
  try {
    const pub = createPublicClient({ chain: sepolia, transport: http(config.rpcUrl) });
    decimals = await pub.readContract({ address: offToken, abi: erc20Abi, functionName: 'decimals' });
  } catch {
    console.log(`vault-demo: could not read token decimals, assuming ${FALLBACK_OFFPOLICY_DECIMALS}.`);
  }
  const amount = parseHumanAmount(amountText, decimals);
  const signed = await client.signTransfer({ to, amount, token: offToken });
  console.log(`vault-demo: agent signed an off-policy transfer of ${formatHuman(amount, decimals)} ${offToken} to ${to}.`);
  console.log('vault-demo: submitting with strict simulation (expect a rejection, no tx is sent)...');
  try {
    const result = await client.broadcast(signed);
    console.log(`vault-demo: unexpectedly executed (is the token whitelisted now?): ${result.explorerUrl}`);
    return;
  } catch (err) {
    const explained = explainVaultError(err);
    console.log(`vault-demo: strict simulation rejected [${explained.errorName}]: ${explained.message}`);
    console.log(`vault-demo: hint: ${explained.hint}`);
  }
  if (!force) {
    console.log('vault-demo: stopping here (nothing was broadcast). Re-run with --broadcast to force-broadcast once for an on-chain "Fail" tx.');
    return;
  }
  console.log('vault-demo: force-broadcasting with simulation skipped for on-chain proof...');
  try {
    const forced = await client.forceBroadcast(signed);
    console.log(`vault-demo: force-broadcast receipt status=${forced.receiptStatus}: ${forced.explorerUrl}`);
  } catch (err) {
    const explained = explainVaultError(err);
    fail(`force-broadcast failed [${explained.errorName}]: ${explained.message} Hint: ${explained.hint}`);
  }
}

async function cmdStatus() {
  const config = loadConfig();
  if (!config.vaultAddress) fail('VAULT_ADDRESS is not set. Run scripts/vault-setup.js first, then add the printed VAULT_ADDRESS= line to .env.');
  const client = createVaultClient({ config });
  let balances;
  try {
    balances = await client.balances();
  } catch (err) {
    const explained = explainVaultError(err);
    fail(`balance read failed [${explained.errorName}]: ${explained.message} Hint: ${explained.hint}`);
  }
  console.log(`vault-demo: vault ${config.vaultAddress}`);
  console.log(`vault-demo: token ${balances.tokenAddress} balance ${formatHuman(balances.tokenBalance, config.tokenDecimals)} (base units: ${balances.tokenBalance})`);
  console.log(`vault-demo: ETH balance ${formatHuman(balances.ethBalance, 18)} (base units: ${balances.ethBalance})`);
  const pub = createPublicClient({ chain: sepolia, transport: http(config.rpcUrl) });
  const readerWallet = createWalletClient({
    account: privateKeyToAccount(config.broadcasterPrivateKey),
    chain: sepolia,
    transport: http(config.rpcUrl),
  });
  try {
    const guard = new GuardController(pub, readerWallet, config.vaultAddress, sepolia);
    const targets = await guard.getFunctionWhitelistTargets(EngineBlox.ERC20_TRANSFER_SELECTOR);
    const allowed = targets.some((t) => t.toLowerCase() === config.token.toLowerCase());
    console.log(`vault-demo: ERC20_TRANSFER whitelist: ${targets.length === 0 ? '(empty)' : targets.join(', ')} (vault token ${allowed ? 'allowlisted' : 'NOT allowlisted'})`);
  } catch (err) {
    const explained = explainVaultError(err);
    console.log(`vault-demo: whitelist read failed [${explained.errorName}]: ${explained.message}`);
  }
  try {
    const rbac = new RuntimeRBAC(pub, readerWallet, config.vaultAddress, sepolia);
    const roles = await rbac.getSupportedRoles();
    const present = roles.some((r) => r.toLowerCase() === AGENT_ROLE.toLowerCase());
    console.log(`vault-demo: roles: ${roles.length === 0 ? '(none)' : roles.join(', ')} (AGENT_SIGNER ${present ? 'present' : 'MISSING'})`);
  } catch (err) {
    const explained = explainVaultError(err);
    console.log(`vault-demo: role read failed [${explained.errorName}]: ${explained.message}`);
  }
}

function requireTxId(raw) {
  if (typeof raw !== 'string' || !/^\d{1,30}$/.test(raw)) fail('a decimal on-chain transaction id is required (got "' + (raw ?? '') + '").');
  return raw;
}

async function cmdRequest(to, amountText) {
  if (!ADDRESS_RE.test(to ?? '')) fail('request needs a 0x recipient address: request <to> <amount>.');
  const config = loadConfig();
  if (!config.vaultAddress) fail('VAULT_ADDRESS is not set. Run scripts/vault-setup.js first, then add the printed VAULT_ADDRESS= line to .env.');
  const amount = parseHumanAmount(amountText, config.tokenDecimals);
  const client = createVaultClient({ config });
  try {
    const created = await client.requestTransfer({ to, amount });
    console.log(`vault-demo: agent requested on-chain transfer #${created.txId} (${formatHuman(amount, config.tokenDecimals)} to ${to}).`);
    console.log(`vault-demo: request tx: ${created.explorerUrl}`);
    console.log('vault-demo: an owner approve (vault-demo approve) or cancel (vault-demo cancel) decides it.');
  } catch (err) {
    const explained = explainVaultError(err);
    fail(`request failed [${explained.errorName}]: ${explained.message} Hint: ${explained.hint}`);
  }
}

async function cmdPending() {
  const config = loadConfig();
  if (!config.vaultAddress) fail('VAULT_ADDRESS is not set. Run scripts/vault-setup.js first, then add the printed VAULT_ADDRESS= line to .env.');
  const client = createVaultClient({ config });
  let requests;
  try {
    requests = await client.listPendingRequests();
  } catch (err) {
    const explained = explainVaultError(err);
    fail(`pending read failed [${explained.errorName}]: ${explained.message} Hint: ${explained.hint}`);
  }
  if (!requests.length) {
    console.log('vault-demo: no pending on-chain transfer requests.');
    return;
  }
  for (const request of requests) {
    const release = new Date(Number(request.releaseTime) * 1000).toISOString();
    console.log(`vault-demo: #${request.txId} ${formatHuman(request.amount, config.tokenDecimals)} to ${request.to} (release ${release}, requester ${request.requester})`);
  }
}

async function cmdApprove(txId) {
  const id = requireTxId(txId);
  const config = loadConfig();
  if (!config.vaultAddress) fail('VAULT_ADDRESS is not set. Run scripts/vault-setup.js first, then add the printed VAULT_ADDRESS= line to .env.');
  const client = createVaultClient({ config });
  try {
    const result = await client.approveRequest(id);
    console.log(`vault-demo: approved on-chain request #${result.txId}: ${result.explorerUrl}`);
  } catch (err) {
    const explained = explainVaultError(err);
    fail(`approve failed [${explained.errorName}]: ${explained.message} Hint: ${explained.hint}`);
  }
}

async function cmdCancel(txId) {
  const id = requireTxId(txId);
  const config = loadConfig();
  if (!config.vaultAddress) fail('VAULT_ADDRESS is not set. Run scripts/vault-setup.js first, then add the printed VAULT_ADDRESS= line to .env.');
  const client = createVaultClient({ config });
  try {
    const result = await client.cancelRequest(id);
    console.log(`vault-demo: cancelled on-chain request #${result.txId}: ${result.explorerUrl}`);
  } catch (err) {
    const explained = explainVaultError(err);
    fail(`cancel failed [${explained.errorName}]: ${explained.message} Hint: ${explained.hint}`);
  }
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'pay') {
    await cmdPay(rest[0], rest[1]);
  } else if (cmd === 'offpolicy') {
    await cmdOffpolicy(rest[0], rest[1], rest.includes('--broadcast'));
  } else if (cmd === 'status') {
    await cmdStatus();
  } else if (cmd === 'request') {
    await cmdRequest(rest[0], rest[1]);
  } else if (cmd === 'pending') {
    await cmdPending();
  } else if (cmd === 'approve') {
    await cmdApprove(rest[0]);
  } else if (cmd === 'cancel') {
    await cmdCancel(rest[0]);
  } else {
    usage();
    process.exit(cmd === undefined ? 0 : 1);
  }
}

main().catch((err) => {
  const explained = explainVaultError(err);
  console.error(`vault-demo: failed [${explained.errorName}]: ${explained.message}`);
  console.error(`vault-demo: hint: ${explained.hint}`);
  process.exit(1);
});
