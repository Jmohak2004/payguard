/** Vault decision service: routes PayGuard decisions to agent-signed meta-tx. Server only. */
import { readVaultConfig, vaultEnabled, DEFAULT_VAULT_TOKEN } from './config.js';
import { createVaultClient } from './client.js';
import { explainVaultError } from './errors.js';
import { createPendingStore } from './pending.js';
import { ServiceError, requireFields } from '../errors.js';
import { routeDecision } from '../../src/core/vault-route.js';
import { decimal, units } from '../../src/core/inputs.js';

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const AUTO_LIMIT_DEFAULT = '5';
const TOKEN_DECIMALS_DEFAULT = 6;

function autoLimitOf(env) {
  const raw = env.VAULT_AUTO_LIMIT === undefined || env.VAULT_AUTO_LIMIT === '' ? AUTO_LIMIT_DEFAULT : env.VAULT_AUTO_LIMIT;
  try {
    return decimal(raw);
  } catch {
    throw new ServiceError(503, 'The vault auto-limit is misconfigured.');
  }
}

function tokenDecimalsOf(env) {
  const raw = env.VAULT_TOKEN_DECIMALS === undefined || env.VAULT_TOKEN_DECIMALS === '' ? TOKEN_DECIMALS_DEFAULT : Number(env.VAULT_TOKEN_DECIMALS);
  if (!Number.isInteger(raw) || raw < 0 || raw > 77) throw new ServiceError(503, 'The vault token decimals are misconfigured.');
  return raw;
}

function baseUnits(amount, tokenDecimals) {
  try {
    return units(amount, tokenDecimals).toString();
  } catch {
    throw new ServiceError(400, 'Amount must be positive decimal text within the token precision.');
  }
}

function checkSubmit(env, body, tokenDecimals) {
  requireFields(body, ['decision', 'invoiceKey', 'seller', 'to', 'amount', 'reasons']);
  if (typeof body.invoiceKey !== 'string' || !body.invoiceKey || body.invoiceKey.length > 200) {
    throw new ServiceError(400, 'A vault submission needs an invoice key.');
  }
  if (typeof body.seller !== 'string' || !body.seller || body.seller.length > 253) {
    throw new ServiceError(400, 'A vault submission needs a seller name.');
  }
  if (typeof body.to !== 'string' || !ADDRESS_RE.test(body.to)) {
    throw new ServiceError(400, 'A vault submission needs a recipient address.');
  }
  if (!Array.isArray(body.reasons) || body.reasons.some(reason => typeof reason !== 'string' || reason.length > 500)) {
    throw new ServiceError(400, 'A vault submission needs reasons as text.');
  }
  let route;
  try {
    route = routeDecision({ decision: body.decision, amount: body.amount, autoLimit: autoLimitOf(env) });
  } catch {
    throw new ServiceError(400, 'A vault submission needs a PAY, ASK or BLOCK decision with a valid amount.');
  }
  return route;
}

/**
 * @param {{env?: NodeJS.ProcessEnv, client?: any, pending?: any}} [options]
 * The client and pending store are injectable so tests can mock the chain.
 */
export function createVaultService({ env = process.env, client, pending } = {}) {
  const store = pending ?? createPendingStore({ env });
  // In-process per-id approval lock: a second concurrent approve of the same
  // id is refused before any chain call, so one request broadcasts at most once.
  const approving = new Set();
  let liveClient;

  function chain() {
    if (client) return client;
    if (!vaultEnabled(env)) throw new ServiceError(503, 'The Bloxchain vault is not configured.');
    liveClient ??= createVaultClient({ config: readVaultConfig(env) });
    return liveClient;
  }

  function requireEnabled() {
    if (!vaultEnabled(env)) throw new ServiceError(503, 'The Bloxchain vault is not configured.');
  }

  return {
    /** No secrets: RPC URLs and private keys never leave the server. */
    status() {
      return {
        enabled: vaultEnabled(env),
        vaultAddress: env.VAULT_ADDRESS || undefined,
        token: env.VAULT_TOKEN || DEFAULT_VAULT_TOKEN,
        autoLimit: env.VAULT_AUTO_LIMIT || AUTO_LIMIT_DEFAULT,
        broadcasterIsOwner: !(
          typeof env.BROADCASTER_PRIVATE_KEY === 'string' && env.BROADCASTER_PRIVATE_KEY.trim() !== ''
        ),
      };
    },

    async submit(body) {
      requireEnabled();
      const tokenDecimals = tokenDecimalsOf(env);
      const route = checkSubmit(env, body, tokenDecimals);
      if (route.action === 'none') return { status: 'blocked', reason: route.reason };
      const base = baseUnits(body.amount, tokenDecimals);
      const agent = chain();
      if (route.action === 'execute') {
        try {
          const signed = await agent.signTransfer({ to: body.to, amount: base });
          const result = await agent.broadcast(signed);
          return { status: 'executed', txHash: String(result.txHash), explorerUrl: String(result.explorerUrl) };
        } catch (error) {
          if (error instanceof ServiceError) throw error;
          return explainVaultError(error);
        }
      }
      const duplicate = (await store.list()).find(entry => entry.invoiceKey === body.invoiceKey && entry.status === 'pending');
      if (duplicate) return { status: 'pending_approval', id: duplicate.id, reason: route.reason };
      try {
        const signed = await agent.signTransfer({ to: body.to, amount: base });
        const stored = await store.create({
          invoiceKey: body.invoiceKey,
          seller: body.seller,
          to: body.to,
          amount: body.amount,
          reasons: body.reasons,
          signedJson: agent.serializeSigned(signed),
        });
        return { status: 'pending_approval', id: stored.id, reason: route.reason };
      } catch (error) {
        if (error instanceof ServiceError) throw error;
        return explainVaultError(error);
      }
    },

    /**
     * Human approval: the agent re-signs the same transfer (same to/amount/token)
     * fresh — the request-time signature may be past its META_TX_DEADLINE_SEC
     * window — and the relay broadcasts the fresh signature. The stored
     * request-time signature is kept as proof the agent asked; the resolved
     * record carries both broadcast outputs (txHash, explorerUrl) as text.
     */
    async approve(body) {
      requireEnabled();
      requireFields(body, ['id']);
      if (approving.has(body.id)) throw new ServiceError(409, 'This vault request is already being approved.');
      approving.add(body.id);
      try {
        const record = await store.get(body.id);
        if (!record || record.status !== 'pending') throw new ServiceError(409, 'This vault request is already resolved.');
        const agent = chain();
        let fresh;
        try {
          fresh = await agent.signTransfer({ to: record.to, amount: baseUnits(record.amount, tokenDecimalsOf(env)) });
        } catch (error) {
          if (error instanceof ServiceError) throw error;
          return { ...explainVaultError(error), id: record.id };
        }
        try {
          const result = await agent.broadcast(fresh);
          const resolved = await store.resolve(record.id, 'approved',
            { txHash: String(result.txHash), explorerUrl: String(result.explorerUrl) });
          return { status: 'approved', id: resolved.id, txHash: String(result.txHash), explorerUrl: String(result.explorerUrl) };
        } catch (error) {
          if (error instanceof ServiceError) throw error;
          return { ...explainVaultError(error), id: record.id };
        }
      } finally {
        approving.delete(body.id);
      }
    },

    /** Human rejection: recorded, no chain call. */
    async reject(body) {
      requireEnabled();
      requireFields(body, ['id']);
      const record = await store.get(body.id);
      if (!record || record.status !== 'pending') throw new ServiceError(409, 'This vault request is already resolved.');
      const resolved = await store.resolve(record.id, 'rejected', {});
      return { status: 'rejected', id: resolved.id };
    },

    async list() {
      requireEnabled();
      return store.list();
    },
  };
}
