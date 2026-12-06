import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPendingStore } from '../server/vault/pending.js';

const TO = '0x' + 'ab'.repeat(20);

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'payguard-pending-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, store: createPendingStore({ env: {}, dir }) };
}

function request(overrides = {}) {
  return {
    invoiceKey: 'inv-1',
    seller: 'studio',
    to: TO,
    amount: '5',
    reasons: ['human review'],
    signedJson: '{"marker":"agent-signed-meta-tx"}',
    ...overrides,
  };
}

async function tmpFiles(dir) {
  return (await readdir(dir)).filter(name => name.endsWith('.tmp'));
}

test('path traversal and malformed ids are rejected', async t => {
  const { store } = await setup(t);
  for (const id of ['../escape', '..', 'not-a-uuid', '', 42, null, 'inv-1.json']) {
    await assert.rejects(store.get(id), /Unknown vault request/);
    await assert.rejects(store.resolve(id, 'approved', { txHash: '0x1' }), /Unknown vault request/);
  }
});

test('writes are atomic and leave no .tmp files behind', async t => {
  const { dir, store } = await setup(t);
  const created = await store.create(request());
  assert.deepEqual(await tmpFiles(dir), []);
  await store.resolve(created.id, 'approved', { txHash: '0x' + 'cd'.repeat(32), explorerUrl: 'https://x' });
  assert.deepEqual(await tmpFiles(dir), []);
  await store.create(request({ invoiceKey: 'inv-2' }));
  assert.deepEqual(await tmpFiles(dir), []);
});

test('list() never exposes the signed meta-tx', async t => {
  const { store } = await setup(t);
  const created = await store.create(request());
  const entries = await store.list();
  assert.equal(entries.length, 1);
  assert.ok(!('signedJson' in entries[0]));
  assert.equal(entries[0].id, created.id);
  assert.equal(entries[0].status, 'pending');
  // The full record is still retrievable for the approval path.
  assert.equal((await store.get(created.id)).signedJson, '{"marker":"agent-signed-meta-tx"}');
});

test('resolution details must be plain text', async t => {
  const { store } = await setup(t);
  const created = await store.create(request());
  await assert.rejects(store.resolve(created.id, 'approved', { txHash: 12n }), /text/);
  await assert.rejects(store.resolve(created.id, 'maybe', {}), /Unknown vault resolution/);
});
