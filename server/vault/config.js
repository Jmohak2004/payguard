/** Vault config: validated env for the Sepolia Bloxchain vault. Never logs key values. */

const SEPOLIA_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';

/** Default vault token (Sepolia USDC) when VAULT_TOKEN is unset. */
export const DEFAULT_VAULT_TOKEN = SEPOLIA_USDC;

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const PRIVKEY_HEX_RE = /^(0[xX])?[0-9a-fA-F]{64}$/;

function hasValue(value) {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * Normalize a private key: trims whitespace, accepts 64 hex chars with or
 * without a 0x prefix, returns the 0x-prefixed lowercase form.
 * Anything else is invalid. Never includes the value in the error.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizePrivateKey(value) {
  if (typeof value !== 'string') {
    throw new Error('Invalid private key: want 64 hex chars with or without 0x.');
  }
  const trimmed = value.trim();
  if (!PRIVKEY_HEX_RE.test(trimmed)) {
    throw new Error('Invalid private key: want 64 hex chars with or without 0x.');
  }
  const hex = trimmed.replace(/^0[xX]/, '');
  return `0x${hex.toLowerCase()}`;
}

/**
 * Read and validate vault env vars. Throws naming missing/invalid vars (never their values).
 * VAULT_ADDRESS and OWNER_PRIVATE_KEY are optional (setup may not have run; owner is setup-only).
 * BROADCASTER_PRIVATE_KEY is optional: when unset or empty it falls back to
 * OWNER_PRIVATE_KEY (reported via `broadcasterIsOwner: true`, no key values).
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {Readonly<{rpcUrl: string, vaultAddress: string|undefined, agentPrivateKey: string, broadcasterPrivateKey: string, broadcasterIsOwner: boolean, ownerPrivateKey: string|undefined, token: string, tokenDecimals: number}>}
 */
export function readVaultConfig(env = process.env) {
  const missing = [];
  if (!hasValue(env.SEPOLIA_RPC_URL)) missing.push('SEPOLIA_RPC_URL');
  if (!hasValue(env.AGENT_PRIVATE_KEY)) missing.push('AGENT_PRIVATE_KEY');
  const hasBroadcaster = hasValue(env.BROADCASTER_PRIVATE_KEY);
  const hasOwner = hasValue(env.OWNER_PRIVATE_KEY);
  if (!hasBroadcaster && !hasOwner) missing.push('BROADCASTER_PRIVATE_KEY');
  if (missing.length) {
    throw new Error(`Vault is not configured. Missing: ${missing.join(', ')}.`);
  }
  const invalid = [];
  let rpcUrl;
  try {
    const url = new URL(env.SEPOLIA_RPC_URL);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Unsupported protocol');
    rpcUrl = env.SEPOLIA_RPC_URL;
  } catch {
    invalid.push('SEPOLIA_RPC_URL');
  }
  let agentPrivateKey;
  try {
    agentPrivateKey = normalizePrivateKey(env.AGENT_PRIVATE_KEY);
  } catch {
    invalid.push('AGENT_PRIVATE_KEY');
  }
  let ownerPrivateKey;
  if (hasOwner) {
    try {
      ownerPrivateKey = normalizePrivateKey(env.OWNER_PRIVATE_KEY);
    } catch {
      invalid.push('OWNER_PRIVATE_KEY');
    }
  }
  let broadcasterPrivateKey;
  const broadcasterIsOwner = !hasBroadcaster;
  if (hasBroadcaster) {
    try {
      broadcasterPrivateKey = normalizePrivateKey(env.BROADCASTER_PRIVATE_KEY);
    } catch {
      invalid.push('BROADCASTER_PRIVATE_KEY');
    }
  } else {
    broadcasterPrivateKey = ownerPrivateKey;
    if (hasOwner && broadcasterPrivateKey === undefined && !invalid.includes('OWNER_PRIVATE_KEY')) {
      invalid.push('OWNER_PRIVATE_KEY');
    }
  }
  const token = env.VAULT_TOKEN || SEPOLIA_USDC;
  if (!ADDRESS_RE.test(token) || /^0x0{40}$/i.test(token)) invalid.push('VAULT_TOKEN');
  const tokenDecimals = env.VAULT_TOKEN_DECIMALS === undefined || env.VAULT_TOKEN_DECIMALS === ''
    ? 6
    : Number(env.VAULT_TOKEN_DECIMALS);
  if (!Number.isInteger(tokenDecimals) || tokenDecimals < 0 || tokenDecimals > 77) invalid.push('VAULT_TOKEN_DECIMALS');
  if (invalid.length) {
    throw new Error(`Vault is misconfigured. Invalid: ${invalid.join(', ')}.`);
  }
  if (
    (broadcasterPrivateKey !== undefined && agentPrivateKey === broadcasterPrivateKey) ||
    (ownerPrivateKey !== undefined && agentPrivateKey === ownerPrivateKey)
  ) {
    throw new Error(
      'Vault is misconfigured. Invalid: AGENT_PRIVATE_KEY must differ from BROADCASTER_PRIVATE_KEY and OWNER_PRIVATE_KEY.',
    );
  }
  return Object.freeze({
    rpcUrl,
    vaultAddress: env.VAULT_ADDRESS || undefined,
    agentPrivateKey,
    broadcasterPrivateKey,
    broadcasterIsOwner,
    ownerPrivateKey: ownerPrivateKey ?? undefined,
    token,
    tokenDecimals,
  });
}

/**
 * Whether the vault integration has its required runtime vars
 * (RPC + agent + (broadcaster or owner) keys).
 * VAULT_ADDRESS is optional: setup may not have run yet.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {boolean}
 */
export function vaultEnabled(env = process.env) {
  return Boolean(
    hasValue(env.SEPOLIA_RPC_URL) &&
      hasValue(env.AGENT_PRIVATE_KEY) &&
      (hasValue(env.BROADCASTER_PRIVATE_KEY) || hasValue(env.OWNER_PRIVATE_KEY)),
  );
}
