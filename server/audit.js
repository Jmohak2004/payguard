import { mkdir, open, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ServiceError, requireFields } from './errors.js';

const entity = /^0\.0\.[1-9]\d{0,18}$/;
export function auditReady(env) {
  const keyType = env.HEDERA_KEY_TYPE;
  const validKeyType = keyType === undefined || keyType === '' || keyType === 'ed25519' || keyType === 'ecdsa';
  return validKeyType && entity.test(env.HEDERA_TOPIC_ID || '') && entity.test(env.HEDERA_OPERATOR_ID || '') &&
    Boolean(env.HEDERA_OPERATOR_KEY);
}

async function connectTestnet(env) {
  const sdk = await import('@hashgraph/sdk');
  const client = sdk.Client.forTestnet();
  try {
    const signer = env.HEDERA_KEY_TYPE === 'ecdsa'
      ? sdk.PrivateKey.fromStringECDSA(env.HEDERA_OPERATOR_KEY)
      : sdk.PrivateKey.fromStringED25519(env.HEDERA_OPERATOR_KEY);
    client.setOperator(env.HEDERA_OPERATOR_ID, signer);
    client.setRequestTimeout(18_000);
    const receiptFor = id => new sdk.TransactionReceiptQuery()
      .setTransactionId(sdk.TransactionId.fromString(id)).execute(client);
    return {
      allocate: () => sdk.TransactionId.generate(client.operatorAccountId).toString(),
      lookup: receiptFor,
      async submit(id, digest) {
        const tx = await new sdk.TopicMessageSubmitTransaction()
          .setTopicId(env.HEDERA_TOPIC_ID)
          .setTransactionId(sdk.TransactionId.fromString(id))
          .setMaxTransactionFee(new sdk.Hbar(1))
          .setMessage(JSON.stringify({ v: 1, sha256: digest }))
          .execute(client);
        return tx.getReceipt(client);
      },
      close: () => client.close(),
    };
  } catch (error) {
    client.close();
    throw error;
  }
}

export function createAudit(env, connect = connectTestnet) {
  const pending = new Map();
  async function anchor(digest) {
    const directory = join(env.PAYGUARD_STATE_DIR || join(homedir(), '.local', 'state', 'payguard'),
      'hcs-testnet', env.HEDERA_TOPIC_ID, env.HEDERA_OPERATOR_ID);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const file = join(directory, digest + '.json');
    const client = await connect(env);
    try {
      let state;
      let newlyAllocated = false;
      try {
        const handle = await open(file, 'wx', 0o600);
        try {
          state = { transactionId: client.allocate() };
          await handle.writeFile(JSON.stringify(state));
          await handle.sync();
          newlyAllocated = true;
        } finally { await handle.close(); }
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        let stored;
        try { stored = JSON.parse(await readFile(file, 'utf8')); }
        catch { throw new Error('The HCS journal entry is unreadable. Check the state directory before retrying.'); }
        if (typeof stored?.transactionId !== 'string' || !/^\d+\.\d+\.\d+@\d+\.\d+$/.test(stored.transactionId)) {
          throw new Error('The HCS journal entry is incomplete. Check the state directory before retrying.');
        }
        state = stored;
        if (state.sequence) return state;
      }
      // An uncertain send is looked up by its original ID. Never allocate a
      // replacement ID automatically, including after a process restart.
      const receipt = newlyAllocated ? await client.submit(state.transactionId, digest)
        : await client.lookup(state.transactionId);
      const sequence = receipt.topicSequenceNumber?.toString();
      if (receipt.status?.toString() !== 'SUCCESS' || !/^[1-9]\d*$/.test(sequence || '')) {
        throw new Error('Consensus receipt unavailable');
      }
      const result = { transactionId: state.transactionId, topicId: env.HEDERA_TOPIC_ID, sequence };
      const temporary = file + '.' + randomUUID();
      await writeFile(temporary, JSON.stringify(result), { mode: 0o600 });
      await rename(temporary, file);
      return result;
    } finally { client.close(); }
  }
  return async body => {
    requireFields(body, ['digest']);
    if (typeof body.digest !== 'string' || !/^(?:0x)?[0-9a-f]{64}$/i.test(body.digest)) {
      throw new ServiceError(400, 'A SHA-256 digest is required.');
    }
    if (!auditReady(env)) throw new ServiceError(503, 'Hedera testnet audit is not configured.');
    const digest = body.digest.replace(/^0x/i, '').toLowerCase();
    if (!pending.has(digest)) {
      pending.set(digest, anchor(digest).catch(() => {
        throw new ServiceError(502, 'Consensus confirmation unavailable. Recheck this digest before any resubmission.');
      }).finally(() => pending.delete(digest)));
    }
    return pending.get(digest);
  };
}
