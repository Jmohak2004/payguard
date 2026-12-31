/** Vault decision service: PayGuard decisions backed by on-chain time-lock requests. Server only. */
import { readVaultConfig, vaultEnabled, DEFAULT_VAULT_TOKEN } from './config.js';
import { createVaultClient } from './client.js';
import { explainVaultError } from './errors.js';
import { createPendingStore } from './pending.js';
import { ServiceError, requireFields } from '../errors.js';
import { routeDecision } from '../../src/core/vault-route.js';
import { decimal, units } from '../../src/core/inputs.js';

const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;
const TXID_RE = /^\d{1,30}$/;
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

/** Render base-unit text in human token units (no bigints, no float math). */
function tokenUnits(base, tokenDecimals) {
  if (typeof base !== 'string' || !/^\d+$/.test(base)) throw new ServiceError(503, 'The vault returned an unreadable amount.');
  if (tokenDecimals === 0) return base.replace(/^0+(?=\d)/, '') || '0';
  const padded = base.padStart(tokenDecimals + 1, '0');
  const whole = padded.slice(0, -tokenDecimals).replace(/^0+(?=\d)/, '') || '0';
  const frac = padded.slice(-tokenDecimals).replace(/0+$/, '');
  return frac === '' ? whole : `${whole}.${frac}`;
}

function checkSubmit(env, body, tokenDecimals) {
  requireFields(body, ['decision', 'invoiceKey', 'seller', 'to', 'amount', 'reasons']);
  if (typeof body.invoiceKey !== 'string' || !body.invoiceKey || body.invoiceKey.length > 200) {
    throw new ServiceError(400, 'A vault submission needs an invoice key.');
  }
  if (typeof body.seller !== 'string' || !body.seller || body.seller.length > 253) {
    throw new ServiceError(400, 'A vault submission needs a seller name.');
  }
  if (typeof body.to !== 'string' || !ADDRESS_RE.test(body.to) || /^0x0{40}$/i.test(body.to)) {
    throw new ServiceError(400, 'A vault submission needs a nonzero recipient address.');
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

function checkTxId(id) {
  if (typeof id !== 'string' || !TXID_RE.test(id)) {
    throw new ServiceError(400, 'A vault request id must be a decimal on-chain transaction id.');
  }
}

/**
 * @param {{env?: NodeJS.ProcessEnv, client?: any, pending?: any, readRetries?: number, readDelayMs?: number}} [options]
 * The client and metadata store are injectable so tests can mock the chain.
 * readRetries is the number of extra pending-list re-reads when an id is
 * missing (default 4); readDelayMs is the delay between re-reads (default 1500).
 */
export function createVaultService({ env = process.env, client, pending, readRetries = 4, readDelayMs = 1500 } = {}) {
  const store = pending ?? createPendingStore({ env });
  // In-process per-id decision lock: a second concurrent approve or reject of
  // the same on-chain id is refused before any chain call, so one request is
  // decided at most once.
  const deciding = new Set();
  const submitting = new Set();
  // Ids this service instance decided (approved/cancelled) with their
  // outcome. A stale load-balanced RPC read can still list a decided id as
  // pending, so list() filters these out. Entries persist for the life of
  // the service (including across the deciding-lock release).
  const decided = new Map();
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

  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

  /** Re-read the pending list when a fresh request may not be visible yet on a load-balanced RPC. */
  async function findOpenRequest(agent, txId) {
    for (let attempt = 0; ; attempt += 1) {
      const open = await pendingWithMetadata(agent);
      if (open.some(entry => entry.txId === txId)) return open;
      if (attempt >= readRetries) return open;
      await delay(readDelayMs);
    }
  }

  /**
   * Chain pending ids joined with display metadata. Never prunes metadata
   * on a missing read: a single (possibly stale, load-balanced RPC) pending
   * read must not delete local display details. Metadata is only dropped by
   * approve()/reject() after this service itself decided the id. Ids this
   * service decided are filtered out so a stale RPC read cannot resurrect
   * them as pending.
   */
  async function pendingWithMetadata(agent) {
    const [onchain, metadata] = await Promise.all([agent.listPendingRequests(), store.list()]);
    const byTxId = new Map(metadata.map(entry => [entry.txId, entry]));
    const tokenDecimals = tokenDecimalsOf(env);
    return onchain.filter(entry => !decided.has(entry.txId)).map(entry => {
      const meta = byTxId.get(entry.txId);
      return {
        id: entry.txId,
        txId: entry.txId,
        to: entry.to,
        amount: tokenUnits(entry.amount, tokenDecimals),
        amountBaseUnits: entry.amount,
        releaseTime: entry.releaseTime,
        requester: entry.requester,
        invoiceKey: meta?.invoiceKey,
        seller: meta?.seller,
        reasons: meta?.reasons ?? [],
        status: 'pending',
      };
    });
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
      if (submitting.has(body.invoiceKey)) {
        throw new ServiceError(409, 'This invoice is already being submitted.');
      }
      submitting.add(body.invoiceKey);
      try {
        const base = baseUnits(body.amount, tokenDecimals);
        const agent = chain();
        const open = await pendingWithMetadata(agent);
        if (open.some(entry => entry.invoiceKey === body.invoiceKey)) {
          throw new ServiceError(409, 'This invoice already has a pending on-chain vault request.');
        }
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
        try {
          const created = await agent.requestTransfer({ to: body.to, amount: base });
          await store.create({
            txId: created.txId,
            invoiceKey: body.invoiceKey,
            seller: body.seller,
            to: body.to,
            amount: body.amount,
            reasons: body.reasons,
          });
          return {
            status: 'pending_approval',
            id: created.txId,
            txId: created.txId,
            txHash: String(created.txHash),
            explorerUrl: String(created.explorerUrl),
            reason: route.reason,
          };
        } catch (error) {
          if (error instanceof ServiceError) throw error;
          return explainVaultError(error);
        }
      } finally {
        submitting.delete(body.invoiceKey);
      }
    },

    /**
     * Human approval: the owner signs an approve meta-tx for the on-chain
     * record and the broadcaster submits it (bypassing the releaseTime wait).
     */
    async approve(body) {
      requireEnabled();
      requireFields(body, ['id']);
      checkTxId(body.id);
      if (decided.has(body.id)) throw new ServiceError(409, 'This vault request is already resolved.');
      if (deciding.has(body.id)) throw new ServiceError(409, 'This vault request is already being decided.');
      deciding.add(body.id);
      try {
        const agent = chain();
        const open = await findOpenRequest(agent, body.id);
        if (!open.some(entry => entry.txId === body.id)) {
          throw new ServiceError(409, 'This vault request is already resolved.');
        }
        try {
          const result = await agent.approveRequest(body.id);
          decided.set(body.id, 'approved');
          await store.remove(body.id).catch(() => {});
          return {
            status: 'approved',
            id: result.txId,
            txId: result.txId,
            txHash: String(result.txHash),
            explorerUrl: String(result.explorerUrl),
          };
        } catch (error) {
          if (error instanceof ServiceError) throw error;
          return { ...explainVaultError(error), id: body.id };
        }
      } finally {
        deciding.delete(body.id);
      }
    },

    /** Human rejection: cancels the on-chain time-lock record via owner-signed meta-tx. */
    async reject(body) {
      requireEnabled();
      requireFields(body, ['id']);
      checkTxId(body.id);
      if (decided.has(body.id)) throw new ServiceError(409, 'This vault request is already resolved.');
      if (deciding.has(body.id)) throw new ServiceError(409, 'This vault request is already being decided.');
      deciding.add(body.id);
      try {
        const agent = chain();
        const open = await findOpenRequest(agent, body.id);
        if (!open.some(entry => entry.txId === body.id)) {
          throw new ServiceError(409, 'This vault request is already resolved.');
        }
        try {
          const result = await agent.cancelRequest(body.id);
          decided.set(body.id, 'cancelled');
          await store.remove(body.id).catch(() => {});
          return {
            status: 'cancelled',
            id: result.txId,
            txId: result.txId,
            txHash: String(result.txHash),
            explorerUrl: String(result.explorerUrl),
          };
        } catch (error) {
          if (error instanceof ServiceError) throw error;
          return { ...explainVaultError(error), id: body.id };
        }
      } finally {
        deciding.delete(body.id);
      }
    },

    /** Pending on-chain requests with display metadata; the chain is the source of truth. */
    async list() {
      requireEnabled();
      return pendingWithMetadata(chain());
    },
  };
}
