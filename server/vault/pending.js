/** File-backed display metadata for on-chain vault requests (txId → invoice details). Server only. */
import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ServiceError } from '../errors.js';
import { decimal } from '../../src/core/inputs.js';

const TXID_RE = /^\d{1,30}$/;
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

function storageDir(env, override) {
  return override ?? join(env.PAYGUARD_STATE_DIR || '.payguard-vault', 'pending');
}

function checkMetadata(value) {
  if (!value || typeof value !== 'object') throw new ServiceError(400, 'Invalid vault request.');
  const { txId, invoiceKey, seller, to, amount, reasons } = value;
  if (typeof txId !== 'string' || !TXID_RE.test(txId)) {
    throw new ServiceError(400, 'Vault metadata needs an on-chain transaction id.');
  }
  if (typeof invoiceKey !== 'string' || !invoiceKey || invoiceKey.length > 200) {
    throw new ServiceError(400, 'A vault request needs an invoice key.');
  }
  if (typeof seller !== 'string' || !seller || seller.length > 253) {
    throw new ServiceError(400, 'A vault request needs a seller name.');
  }
  if (typeof to !== 'string' || !ADDRESS_RE.test(to)) {
    throw new ServiceError(400, 'A vault request needs a recipient address.');
  }
  try {
    decimal(amount);
  } catch {
    throw new ServiceError(400, 'A vault request needs a positive decimal amount.');
  }
  if (!Array.isArray(reasons) || reasons.some(reason => typeof reason !== 'string' || reason.length > 500)) {
    throw new ServiceError(400, 'A vault request needs reasons as text.');
  }
}

/**
 * The chain is the source of truth for request status and listing; this store
 * only keeps the off-chain display details (invoice key, seller, reasons) so
 * the UI can show context next to each on-chain request id.
 * @param {{env?: NodeJS.ProcessEnv, dir?: string, now?: () => number}} [options]
 */
export function createPendingStore({ env = process.env, dir, now = Date.now } = {}) {
  const directory = storageDir(env, dir);

  async function ensureDir() {
    await mkdir(directory, { recursive: true, mode: 0o700 });
  }

  function pathFor(txId) {
    if (typeof txId !== 'string' || !TXID_RE.test(txId)) throw new ServiceError(400, 'Unknown vault request.');
    return join(directory, txId + '.json');
  }

  async function readMetadata(txId) {
    let raw;
    try {
      raw = await readFile(pathFor(txId), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') throw new ServiceError(404, 'Unknown vault request.');
      throw error;
    }
    try {
      return JSON.parse(raw);
    } catch {
      throw new ServiceError(500, 'Stored vault request metadata is unreadable. Check the state directory.');
    }
  }

  async function writeMetadata(record) {
    await ensureDir();
    const file = pathFor(record.txId);
    const temporary = file + '.' + randomUUID() + '.tmp';
    await writeFile(temporary, JSON.stringify(record), { mode: 0o600 });
    await rename(temporary, file);
  }

  return {
    /**
     * Remember display details for an on-chain request. Reuses the existing
     * entry when metadata for the txId is already stored.
     */
    async create(value) {
      checkMetadata(value);
      try {
        return await readMetadata(value.txId);
      } catch (error) {
        if (!(error instanceof ServiceError) || !/Unknown vault request/.test(error.message)) throw error;
      }
      const record = {
        txId: value.txId,
        invoiceKey: value.invoiceKey,
        seller: value.seller,
        to: value.to,
        amount: value.amount,
        reasons: value.reasons,
        createdAt: new Date(now()).toISOString(),
      };
      await writeMetadata(record);
      return record;
    },

    /** Newest first. Never carries chain state — the caller joins with the chain. */
    async list() {
      await ensureDir();
      const files = (await readdir(directory)).filter(name => TXID_RE.test(name.replace(/\.json$/, '')) && name.endsWith('.json'));
      const records = [];
      for (const name of files) {
        try {
          records.push(JSON.parse(await readFile(join(directory, name), 'utf8')));
        } catch { /* Skip unreadable entries; get() reports them individually. */ }
      }
      return records.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    },

    async get(txId) {
      return readMetadata(txId);
    },

    /** Drop display metadata (e.g. once the chain no longer lists the request). */
    async remove(txId) {
      try {
        await unlink(pathFor(txId));
      } catch (error) {
        if (error.code === 'ENOENT') throw new ServiceError(404, 'Unknown vault request.');
        throw error;
      }
    },
  };
}
