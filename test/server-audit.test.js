import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createAudit } from '../server/audit.js';

const digest = 'a'.repeat(64);
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'payguard-audit-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const env = { PAYGUARD_STATE_DIR: root, HEDERA_TOPIC_ID: '0.0.111', HEDERA_OPERATOR_ID: '0.0.222',
    HEDERA_OPERATOR_KEY: 'not-a-real-key' };
  const receipt = { status: 'SUCCESS', topicSequenceNumber: 5n };
  const ledger = { allocate: () => '0.0.222@1.000000000', submit: async () => receipt,
    lookup: async () => receipt, close() {} };
  return { env, ledger, receipt, filename: join(root, 'hcs-testnet', '0.0.111', '0.0.222', digest + '.json') };
}

test('coalesces concurrent HCS sends and replays a persisted receipt across restarts', async t => {
  const { env, ledger, receipt, filename } = await fixture(t);
  let sends = 0;
  ledger.submit = async (id, value) => { sends++; assert.equal(value, digest); return receipt; };
  const audit = createAudit(env, async () => ledger);
  const [a, b] = await Promise.all([audit({ digest }), audit({ digest: '0x' + digest.toUpperCase() })]);
  const c = await createAudit(env, async () => ledger)({ digest });
  assert.deepEqual(a, b);
  assert.deepEqual(a, c);
  assert.deepEqual(JSON.parse(await readFile(filename, 'utf8')), a);
  assert.equal(a.sequence, '5');
  assert.equal(sends, 1);
});

test('ambiguous consensus status is reconciled under the original ID', async t => {
  const { env, ledger, receipt } = await fixture(t);
  let sends = 0, queries = 0;
  ledger.submit = async () => { sends++; throw new Error('transport timed out'); };
  ledger.lookup = async id => { queries++; assert.equal(id, ledger.allocate()); return receipt; };
  const audit = createAudit(env, async () => ledger);
  await assert.rejects(audit({ digest }), { status: 502 });
  const resolved = await createAudit(env, async () => ledger)({ digest });
  assert.equal(resolved.sequence, '5');
  assert.equal(sends, 1);
  assert.equal(queries, 1);
});

test('an unreadable journal entry fails closed without allocating a new transaction id', async t => {
  const { env, ledger, filename } = await fixture(t);
  await mkdir(dirname(filename), { recursive: true });
  let allocations = 0;
  const realAllocate = ledger.allocate;
  ledger.allocate = () => { allocations++; return realAllocate(); };
  const audit = createAudit(env, async () => ledger);
  for (const contents of ['{broken', JSON.stringify({ transactionId: 'not-an-id' }), 'null']) {
    await writeFile(filename, contents);
    await assert.rejects(audit({ digest }), { status: 502 });
  }
  assert.equal(allocations, 0);
});

test('an unsupported operator key type is refused instead of guessed', async () => {
  const audit = createAudit({ HEDERA_TOPIC_ID: '0.0.111', HEDERA_OPERATOR_ID: '0.0.222',
    HEDERA_OPERATOR_KEY: 'not-a-real-key', HEDERA_KEY_TYPE: 'rsa' });
  await assert.rejects(audit({ digest }), { status: 503 });
});

test('only fixed-size digests reach configured testnet operators', async () => {
  const audit = createAudit({});
  await assert.rejects(audit({ digest: 'buyer@company.com' }), { status: 400 });
  await assert.rejects(audit({ digest, invoice: 'raw text' }), { status: 400 });
  await assert.rejects(audit({ digest }), { status: 503 });
});
