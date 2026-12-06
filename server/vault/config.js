/** Vault config: validated env for the Sepolia Bloxchain vault. Never logs key values. */

const SEPOLIA_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

/** Default vault token (Sepolia USDC) when VAULT_TOKEN is unset. */
export const DEFAULT_VAULT_TOKEN = SEPOLIA_USDC;

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const PRIVKEY_RE = /^0x[a-fA-F0-9]{64}$/;

/**
 * Read and validate vault env vars. Throws naming missing/invalid vars (never their values).
 * VAULT_ADDRESS and OWNER_PRIVATE_KEY are optional (setup may not have run; owner is setup-only).
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {Readonly<{rpcUrl: string, vaultAddress: string|undefined, agentPrivateKey: string, broadcasterPrivateKey: string, ownerPrivateKey: string|undefined, token: string, tokenDecimals: number}>}
 */
export function readVaultConfig(env = process.env) {
  const missing = [];
  if (!env.SEPOLIA_RPC_URL) missing.push('SEPOLIA_RPC_URL');
  if (!env.AGENT_PRIVATE_KEY) missing.push('AGENT_PRIVATE_KEY');
  if (!env.BROADCASTER_PRIVATE_KEY) missing.push('BROADCASTER_PRIVATE_KEY');
  if (missing.length) {
    throw new Error(`Vault is not configured. Missing: ${missing.join(', ')}.`);
  }
  const invalid = [];
  if (env.VAULT_ADDRESS !== undefined && env.VAULT_ADDRESS !== '' && !ADDRESS_RE.test(env.VAULT_ADDRESS)) {
    invalid.push('VAULT_ADDRESS');
  }
  if (!PRIVKEY_RE.test(env.AGENT_PRIVATE_KEY)) invalid.push('AGENT_PRIVATE_KEY');
  if (!PRIVKEY_RE.test(env.BROADCASTER_PRIVATE_KEY)) invalid.push('BROADCASTER_PRIVATE_KEY');
  if (env.OWNER_PRIVATE_KEY && !PRIVKEY_RE.test(env.OWNER_PRIVATE_KEY)) invalid.push('OWNER_PRIVATE_KEY');
  const token = env.VAULT_TOKEN || SEPOLIA_USDC;
  if (!ADDRESS_RE.test(token)) invalid.push('VAULT_TOKEN');
  const tokenDecimals = env.VAULT_TOKEN_DECIMALS === undefined || env.VAULT_TOKEN_DECIMALS === ''
    ? 6
    : Number(env.VAULT_TOKEN_DECIMALS);
  if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 77) invalid.push('VAULT_TOKEN_DECIMALS');
  if (invalid.length) {
    throw new Error(`Vault is misconfigured. Invalid: ${invalid.join(', ')}.`);
  }
  return Object.freeze({
    rpcUrl: env.SEPOLIA_RPC_URL,
    vaultAddress: env.VAULT_ADDRESS || undefined,
    agentPrivateKey: env.AGENT_PRIVATE_KEY,
    broadcasterPrivateKey: env.BROADCASTER_PRIVATE_KEY,
    ownerPrivateKey: env.OWNER_PRIVATE_KEY || undefined,
    token,
    tokenDecimals,
  });
}

/**
 * Whether the vault integration has its required runtime vars (RPC + agent + broadcaster keys).
 * VAULT_ADDRESS is optional: setup may not have run yet.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {boolean}
 */
export function vaultEnabled(env = process.env) {
  return Boolean(env.SEPOLIA_RPC_URL && env.AGENT_PRIVATE_KEY && env.BROADCASTER_PRIVATE_KEY);
}
