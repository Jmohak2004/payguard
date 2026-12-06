/** File-backed store of agent-signed, not-yet-broadcast vault requests. Server only. */
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { ServiceError } from '../errors.js';

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADDRESS_RE = /^0x[a-fA-F0-9]{40}$/;

function storageDir(env, override) {
  return override ?? join(env.PAYGUARD_STATE_DIR || '.payguard-vault', 'pending');
}

function checkRecord(value) {
  if (!value || typeof value !== 'object') throw new ServiceError(400, 'Invalid vault request.');
  const { invoiceKey, seller, to, amount, reasons, signedJson } = value;
  if (typeof invoiceKey !== 'string' || !invoiceKey || invoiceKey.length > 200) {
    throw new ServiceError(400, 'A vault request needs an invoice key.');
  }
  if (typeof seller !== 'string' || !seller || seller.length > 253) {
    throw new ServiceError(400, 'A vault request needs a seller name.');
  }
  if (typeof to !== 'string' || !ADDRESS_RE.test(to)) {
    throw new ServiceError(400, 'A vault request needs a recipient address.');
  }
  if (typeof amount !== 'string' || !amount) throw new ServiceError(400, 'A vault request needs an amount.');
  if (!Array.isArray(reasons) || reasons.some(reason => typeof reason !== 'string' || reason.length > 500)) {
    throw new ServiceError(400, 'A vault request needs reasons as text.');
  }
  if (typeof signedJson !== 'string' || !signedJson || signedJson.length > 1_048_576) {
    throw new ServiceError(400, 'A vault request needs the signed transfer.');
  }
}

/** Public view: everything the UI may see (never the signed meta-tx). */
function toPublic(record) {
  const { signedJson: _signed, ...rest } = record;
  return rest;
}

/**
 * @param {{env?: NodeJS.ProcessEnv, dir?: string, now?: () => number}} [options]
 */
export function createPendingStore({ env = process.env, dir, now = Date.now } = {}) {
  const directory = storageDir(env, dir);

  async function ensureDir() {
    await mkdir(directory, { recursive: true, mode: 0o700 });
  }

  function pathFor(id) {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new ServiceError(400, 'Unknown vault request.');
    return join(directory, id + '.json');
  }

  async function readRecord(id) {
    let raw;
    try {
      raw = await readFile(pathFor(id), 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') throw new ServiceError(404, 'Unknown vault request.');
      throw error;
    }
    return JSON.parse(raw);
  }

  async function writeRecord(record) {
    await ensureDir();
    const file = pathFor(record.id);
    const temporary = file + '.' + randomUUID() + '.tmp';
    await writeFile(temporary, JSON.stringify(record), { mode: 0o600 });
    await rename(temporary, file);
  }

  return {
    /**
     * Store an agent-signed request. A still-pending duplicate invoiceKey
     * reuses the existing record instead of creating a second one.
     */
    async create(value) {
      checkRecord(value);
      const existing = (await this.list()).find(entry => entry.invoiceKey === value.invoiceKey && entry.status === 'pending');
      // list() strips the signed meta-tx, so re-read the reusable record.
      if (existing) return this.get(existing.id).then(toPublic);
      const record = {
        id: randomUUID(),
        invoiceKey: value.invoiceKey,
        seller: value.seller,
        to: value.to,
        amount: value.amount,
        reasons: value.reasons,
        signedJson: value.signedJson,
        status: 'pending',
        createdAt: new Date(now()).toISOString(),
      };
      await writeRecord(record);
      return toPublic(record);
    },

    /** Newest first, without the signed meta-tx payloads. */
    async list() {
      await ensureDir();
      const files = (await readdir(directory)).filter(name => ID_RE.test(name.replace(/\.json$/, '')) && name.endsWith('.json'));
      const records = [];
      for (const name of files) {
        try {
          records.push(toPublic(JSON.parse(await readFile(join(directory, name), 'utf8'))));
        } catch { /* Skip unreadable entries; get() reports them individually. */ }
      }
      return records.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    },

    async get(id) {
      return readRecord(id);
    },

    /**
     * Mark a pending request approved or rejected. Extra carries only
     * JSON-safe strings (txHash, explorerUrl); bigints are refused.
     */
    async resolve(id, verdict, extra = {}) {
      if (verdict !== 'approved' && verdict !== 'rejected') throw new ServiceError(400, 'Unknown vault resolution.');
      if (!extra || typeof extra !== 'object' || Array.isArray(extra) ||
          Object.values(extra).some(value => typeof value !== 'string')) {
        throw new ServiceError(400, 'Resolution details must be text.');
      }
      const record = await readRecord(id);
      if (record.status !== 'pending') throw new ServiceError(409, 'This vault request is already resolved.');
      const updated = { ...record, ...extra, status: verdict, resolvedAt: new Date(now()).toISOString() };
      await writeRecord(updated);
      return toPublic(updated);
    },
  };
}
