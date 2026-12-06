/** Vault client: agent-signed ERC20 meta-tx through the governed Bloxchain BasicAccount. */
import { createPublicClient, http, createWalletClient, encodeFunctionData, erc20Abi, keccak256, toHex } from 'viem';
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
