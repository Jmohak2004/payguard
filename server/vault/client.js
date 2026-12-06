/** Vault client: agent-signed ERC20 meta-tx plus on-chain time-lock request/approve/cancel. */
import { createPublicClient, http, createWalletClient, decodeAbiParameters, encodeFunctionData, erc20Abi, keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { sepolia } from 'viem/chains';
import * as defaultSdk from '@bloxchain/sdk';

/** ERC20 transfer(address,uint256) selector; must match the on-chain ERC20_TRANSFER schema. */
export const ERC20_TRANSFER_SELECTOR = '0xa9059cbb';
/** Inner gas forwarded by the vault for a token transfer. Sepolia gas overlay; GAS_ENVELOPE is fork-era (only gas used is charged). */
export const TRANSFER_GAS_LIMIT = 1_000_000n;
/** Meta-tx validity window in seconds (the SDK takes a duration, not a timestamp). */
export const META_TX_DEADLINE_SEC = 3600n;
/** Gas for the demo force-broadcast that bypasses simulation. */
export const FORCE_BROADCAST_GAS = 1_000_000n;
/** JSON marker for bigints (matches the verified t6.mts round trip). */
const BIGINT_MARKER = '__bigint';

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const TXID_RE = /^\d{1,30}$/;
/** Operation-type hash for plain ERC20 transfers (matches the on-chain ERC20_TRANSFER schema). */
const ERC20_TRANSFER_OPERATION = keccak256(toHex('ERC20_TRANSFER'));
const EXPLORER_TX_BASE = 'https://sepolia.etherscan.io/tx';

/** Normalize a decimal on-chain transaction id to bigint. Fails closed. */
function normalizeTxId(id) {
  const text = typeof id === 'bigint' ? id.toString() : typeof id === 'number' ? String(id) : id;
  if (typeof text !== 'string' || !TXID_RE.test(text)) {
    throw new Error('Vault request id must be a decimal on-chain transaction id.');
  }
  return BigInt(text);
}

/**
 * Decode an ERC20 transfer executionParams blob (`abi.encode(address to, uint256 amount)`)
 * from a vault TxRecord into display-safe strings. No bigints escape.
 * @param {string} executionParams 0x hex params from the TxRecord.
 * @returns {{to: `0x${string}`, amount: string}} recipient and base-units amount as text.
 */
export function decodeTransferExecutionParams(executionParams) {
  if (typeof executionParams !== 'string' || !/^0x[0-9a-fA-F]+$/.test(executionParams)) {
    throw new Error('Transfer execution params must be 0x hex.');
  }
  try {
    const [to, amount] = decodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], executionParams);
    return { to, amount: amount.toString() };
  } catch {
    throw new Error('Transfer execution params are not an encoded (address, uint256) pair.');
  }
}
const bigintReplacer = (_key, value) => (typeof value === 'bigint' ? { [BIGINT_MARKER]: value.toString() } : value);
const bigintReviver = (_key, value) =>
  (value && typeof value === 'object' && typeof value[BIGINT_MARKER] === 'string' ? BigInt(value[BIGINT_MARKER]) : value);
/** Stringify any value, converting bigints to decimal strings so JSON never throws. */
const stringifyBigints = (value) => JSON.parse(JSON.stringify(value, bigintReplacer));

function addressOf(wallet) {
  const address = wallet?.account?.address;
  if (!address || !ADDRESS_RE.test(address)) throw new Error('Wallet has no usable account address.');
  return address;
}

function normalizeAmount(amount) {
  const value = typeof amount === 'bigint' ? amount : typeof amount === 'string' && /^\d+$/.test(amount) ? BigInt(amount) : undefined;
  if (value === undefined || value <= 0n) throw new Error('Amount must be a positive bigint (token base units).');
  return value;
}

/**
 * Create the vault client. Wallets/publicClient/sdk are injectable so tests can mock the chain.
 * @param {{config: {rpcUrl: string, vaultAddress?: string, agentPrivateKey: string, broadcasterPrivateKey: string, token: string}, publicClient?: any, agentWallet?: any, broadcasterWallet?: any, sdk?: any}} deps
 */
export function createVaultClient({ config, publicClient, agentWallet, broadcasterWallet, sdk = defaultSdk }) {
  if (!config?.rpcUrl || !config?.agentPrivateKey || !config?.broadcasterPrivateKey || !config?.token) {
    throw new Error('Vault client needs rpcUrl, agentPrivateKey, broadcasterPrivateKey and token.');
  }
  const chain = sepolia;
  const pub = publicClient ?? createPublicClient({ chain, transport: http(config.rpcUrl) });
  const agent = agentWallet ?? createWalletClient({ account: privateKeyToAccount(config.agentPrivateKey), chain, transport: http(config.rpcUrl) });
  const broadcaster = broadcasterWallet ?? createWalletClient({ account: privateKeyToAccount(config.broadcasterPrivateKey), chain, transport: http(config.rpcUrl) });
  const REA = sdk.GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR;
  const SIGN = sdk.TxAction.SIGN_META_REQUEST_AND_APPROVE;

  function requireVault() {
    if (!config.vaultAddress || !ADDRESS_RE.test(config.vaultAddress)) {
      throw new Error('VAULT_ADDRESS is not set. Run the vault setup before signing.');
    }
    return config.vaultAddress;
  }

  function requireOwnerWallet() {
    if (!config.ownerPrivateKey) {
      throw new Error('OWNER_PRIVATE_KEY is required to approve or cancel a vault request.');
    }
    return createWalletClient({ account: privateKeyToAccount(config.ownerPrivateKey), chain, transport: http(config.rpcUrl) });
  }

  /** Reads are role-gated: prefer the owner, fall back to the broadcaster. */
  function readAs() {
    if (config.ownerPrivateKey) return privateKeyToAccount(config.ownerPrivateKey).address;
    return addressOf(broadcaster);
  }

  function explorerUrl(hash) {
    return `${EXPLORER_TX_BASE}/${hash}`;
  }

  return {
    /**
     * Agent signs an ERC20 transfer(to, amount) meta-tx from the vault. Signs only; never broadcasts.
     * The optional token override exists only for the off-policy demo proof
     * (scripts/vault-demo.js signs a NON-whitelisted token to show the chain rejects it).
     * Production callers omit it and always sign the allowlisted config.token.
     * @param {{to: `0x${string}`, amount: bigint|string, token?: `0x${string}`}} transfer
     * @returns {Promise<any>} the signed meta-tx (serialize with serializeSigned for storage).
     */
    async signTransfer({ to, amount, token }) {
      if (!ADDRESS_RE.test(to)) throw new Error('Transfer recipient must be a 0x address.');
      const tokenAddress = token === undefined ? config.token : token;
      if (!ADDRESS_RE.test(tokenAddress)) throw new Error('Transfer token must be a 0x address.');
      const value = normalizeAmount(amount);
      if (sdk.EngineBlox.ERC20_TRANSFER_SELECTOR !== ERC20_TRANSFER_SELECTOR) {
        throw new Error('SDK ERC20 transfer selector mismatch. Refusing to sign.');
      }
      const vault = requireVault();
      const signerAddress = addressOf(agent);
      const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, value] });
      const guard = new sdk.GuardController(pub, agent, vault, chain);
      const params = await guard.createMetaTxParams(vault, REA, SIGN, META_TX_DEADLINE_SEC, 0n, signerAddress);
      const unsigned = await guard.generateUnsignedMetaTransactionForNew(
        signerAddress, tokenAddress, 0n, TRANSFER_GAS_LIMIT,
        keccak256(toHex('ERC20_TRANSFER')), ERC20_TRANSFER_SELECTOR, `0x${data.slice(10)}`, params,
      );
      return new sdk.MetaTransactionSigner(pub, agent, vault, chain).signMetaTransactionWithWallet(unsigned);
    },

    /**
     * Broadcaster submits a signed meta-tx and waits for the inner outcome.
     * @param {any} signed meta-tx from signTransfer/deserializeSigned.
     * @returns {Promise<{status: 'executed', txHash: string, explorerUrl: string, outcomes: any[]}>} outcomes are bigint-free.
     */
    async broadcast(signed) {
      if (!signed || typeof signed !== 'object') throw new Error('A signed meta-tx object is required.');
      const vault = requireVault();
      const from = addressOf(broadcaster);
      const guard = new sdk.GuardController(pub, broadcaster, vault, chain);
      const res = await guard.requestAndApproveExecution(signed, { from });
      const receipt = await guard.waitForTransactionAndAssertInner(res);
      return {
        status: 'executed',
        txHash: res.hash,
        explorerUrl: `https://sepolia.etherscan.io/tx/${res.hash}`,
        outcomes: stringifyBigints(guard.readInnerOutcomes(receipt)),
      };
    },

    /**
     * Agent requests a time-locked ERC20 transfer on-chain (agent wallet sends
     * directly; it holds a little Sepolia ETH for request gas). Creates a
     * PENDING TxRecord on the vault with releaseTime = now + timelock.
     * @param {{to: `0x${string}`, amount: bigint|string}} transfer
     * @returns {Promise<{status: 'pending_approval', txId: string, txHash: string, explorerUrl: string}>} txId is decimal text.
     */
    async requestTransfer({ to, amount }) {
      if (!ADDRESS_RE.test(to)) throw new Error('Transfer recipient must be a 0x address.');
      const value = normalizeAmount(amount);
      if (sdk.EngineBlox.ERC20_TRANSFER_SELECTOR !== ERC20_TRANSFER_SELECTOR) {
        throw new Error('SDK ERC20 transfer selector mismatch. Refusing to request.');
      }
      const vault = requireVault();
      const from = addressOf(agent);
      const data = encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, value] });
      const argsOnly = `0x${data.slice(10)}`;
      const guard = new sdk.GuardController(pub, agent, vault, chain);
      // Snapshot pending ids first so a receipt without a decodable event can
      // still resolve the new txId by diffing (reads are role-gated; the agent
      // holds AGENT_SIGNER so it can read as itself).
      const before = await guard.getPendingTransactions(from).catch(() => null);
      const res = await guard.executeWithTimeLock(
        config.token, 0n, ERC20_TRANSFER_SELECTOR, argsOnly,
        TRANSFER_GAS_LIMIT, ERC20_TRANSFER_OPERATION, { from },
      );
      const receipt = await guard.waitForTransactionAndAssertInner(res);
      let txId;
      if (typeof sdk.txIdFromReceipt === 'function') {
        try {
          txId = sdk.txIdFromReceipt(receipt, { address: vault });
        } catch {
          txId = undefined;
        }
      }
      if (txId === undefined) {
        const after = await guard.getPendingTransactions(from);
        const fresh = after.filter(id => !(before ?? []).some(known => known === id));
        if (fresh.length !== 1) {
          throw new Error('The request was recorded but its on-chain id is ambiguous; check the vault pending list.');
        }
        txId = fresh[0];
      }
      return { status: 'pending_approval', txId: txId.toString(), txHash: res.hash, explorerUrl: explorerUrl(res.hash) };
    },

    /**
     * Owner signs an approve meta-tx for an existing time-lock record; the
     * broadcaster submits it. The meta-tx path intentionally bypasses the
     * releaseTime wait (EngineBlox txApprovalWithMetaTx docs).
     * @param {string|bigint|number} txId decimal on-chain transaction id.
     * @returns {Promise<{status: 'approved', txId: string, txHash: string, explorerUrl: string}>}
     */
    async approveRequest(txId) {
      const id = normalizeTxId(txId);
      const vault = requireVault();
      const ownerWallet = requireOwnerWallet();
      const from = addressOf(broadcaster);
      const ownerAddress = addressOf(ownerWallet);
      const guard = new sdk.GuardController(pub, broadcaster, vault, chain);
      const params = await guard.createMetaTxParams(
        vault, sdk.GUARD_CONTROLLER_FUNCTION_SELECTORS.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR,
        sdk.TxAction.SIGN_META_APPROVE, META_TX_DEADLINE_SEC, 0n, ownerAddress,
      );
      const unsigned = await guard.generateUnsignedMetaTransactionForExisting(id, params);
      const signed = await new sdk.MetaTransactionSigner(pub, ownerWallet, vault, chain).signMetaTransactionWithWallet(unsigned);
      const res = await guard.approveTimeLockExecutionWithMetaTx(signed, { from });
      await guard.waitForTransactionAndAssertInner(res);
      return { status: 'approved', txId: id.toString(), txHash: res.hash, explorerUrl: explorerUrl(res.hash) };
    },

    /**
     * Owner signs a cancel meta-tx for an existing time-lock record; the
     * broadcaster submits it.
     * @param {string|bigint|number} txId decimal on-chain transaction id.
     * @returns {Promise<{status: 'cancelled', txId: string, txHash: string, explorerUrl: string}>}
     */
    async cancelRequest(txId) {
      const id = normalizeTxId(txId);
      const vault = requireVault();
      const ownerWallet = requireOwnerWallet();
      const from = addressOf(broadcaster);
      const ownerAddress = addressOf(ownerWallet);
      const guard = new sdk.GuardController(pub, broadcaster, vault, chain);
      const params = await guard.createMetaTxParams(
        vault, sdk.GUARD_CONTROLLER_FUNCTION_SELECTORS.CANCEL_TIMELOCK_EXECUTION_META_SELECTOR,
        sdk.TxAction.SIGN_META_CANCEL, META_TX_DEADLINE_SEC, 0n, ownerAddress,
      );
      const unsigned = await guard.generateUnsignedMetaTransactionForExisting(id, params);
      const signed = await new sdk.MetaTransactionSigner(pub, ownerWallet, vault, chain).signMetaTransactionWithWallet(unsigned);
      const res = await guard.cancelTimeLockExecutionWithMetaTx(signed, { from });
      await guard.waitForTransactionAndAssertInner(res);
      return { status: 'cancelled', txId: id.toString(), txHash: res.hash, explorerUrl: explorerUrl(res.hash) };
    },

    /**
     * Read pending on-chain time-lock transfer requests from the vault.
     * Only records targeting the vault token with the ERC20 transfer selector.
     * @returns {Promise<Array<{txId: string, to: `0x${string}`, amount: string, releaseTime: string, requester: `0x${string}`}>>} amounts are base-unit text.
     */
    async listPendingRequests() {
      const vault = requireVault();
      const reader = readAs();
      const guard = new sdk.GuardController(pub, broadcaster, vault, chain);
      const ids = await guard.getPendingTransactions(reader);
      const records = [];
      for (const id of ids) {
        const record = await guard.getTransaction(id, reader);
        const params = record?.params;
        if (!params || typeof params.target !== 'string' || params.target.toLowerCase() !== config.token.toLowerCase()) continue;
        if (typeof params.executionSelector !== 'string' ||
            params.executionSelector.toLowerCase() !== ERC20_TRANSFER_SELECTOR.toLowerCase()) continue;
        let decoded;
        try {
          decoded = decodeTransferExecutionParams(params.executionParams);
        } catch {
          continue;
        }
        records.push({
          txId: id.toString(),
          to: decoded.to,
          amount: decoded.amount,
          releaseTime: record.releaseTime?.toString() ?? '0',
          requester: params.requester,
        });
      }
      records.sort((a, b) => (BigInt(a.txId) < BigInt(b.txId) ? -1 : 1));
      return records;
    },

    /** @param {any} signed @returns {string} JSON-safe serialization (bigint-safe). */
    serializeSigned(signed) {
      return JSON.stringify(signed, bigintReplacer);
    },

    /** @param {string} json @returns {any} the revived signed meta-tx. */
    deserializeSigned(json) {
      if (typeof json !== 'string' || !json) throw new Error('A serialized meta-tx string is required.');
      return JSON.parse(json, bigintReviver);
    },

    /**
     * Demo-only: force-broadcast skipping simulation so an off-policy call visibly reverts on-chain.
     * @param {any} signed
     * @returns {Promise<{status: 'reverted', txHash: string, explorerUrl: string, receiptStatus: string}>}
     */
    async forceBroadcast(signed) {
      if (!signed || typeof signed !== 'object') throw new Error('A signed meta-tx object is required.');
      const vault = requireVault();
      const from = addressOf(broadcaster);
      const guard = new sdk.GuardController(pub, broadcaster, vault, chain);
      const res = await guard.requestAndApproveExecution(signed, { from, simulationMode: 'skip', gas: FORCE_BROADCAST_GAS });
      const receipt = await res.wait();
      return {
        status: 'reverted',
        txHash: res.hash,
        explorerUrl: `https://sepolia.etherscan.io/tx/${res.hash}`,
        receiptStatus: String(receipt.status),
      };
    },

    /**
     * Read-only vault balances.
     * @returns {Promise<{tokenAddress: string, tokenBalance: string, ethBalance: string}>} amounts as decimal strings.
     */
    async balances() {
      const vault = requireVault();
      const [tokenBalance, ethBalance] = await Promise.all([
        pub.readContract({ address: config.token, abi: erc20Abi, functionName: 'balanceOf', args: [vault] }),
        pub.getBalance({ address: vault }),
      ]);
      return { tokenAddress: config.token, tokenBalance: tokenBalance.toString(), ethBalance: ethBalance.toString() };
    },
  };
}
