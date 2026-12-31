import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPendingStore } from '../server/vault/pending.js';

const TO = '0x' + 'ab'.repeat(20);

async function setup(t) {
  const dir = await mkdtemp(join(tmpdir(), 'payguard-pending-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, store: createPendingStore({ env: {}, dir }) };
}

function metadata(overrides = {}) {
  return {
    txId: '7',
    invoiceKey: 'inv-1',
    seller: 'studio',
    to: TO,
    amount: '5',
    reasons: ['human review'],
    ...overrides,
  };
}

async function tmpFiles(dir) {
  return (await readdir(dir)).filter(name => name.endsWith('.tmp'));
}

test('path traversal and malformed ids are rejected', async t => {
  const { store } = await setup(t);
  for (const id of ['../escape', '..', 'not-a-number', '', '0x7', '12a', '9'.repeat(31), 42, null]) {
    await assert.rejects(store.get(id), /Unknown vault request/);
    await assert.rejects(store.remove(id), /Unknown vault request/);
  }
});

test('metadata needs a decimal txId and display details', async t => {
  const { store } = await setup(t);
  await assert.rejects(store.create(metadata({ txId: 'abc' })), /transaction id/);
  await assert.rejects(store.create(metadata({ invoiceKey: '' })), /invoice key/);
  await assert.rejects(store.create(metadata({ seller: '' })), /seller/);
  await assert.rejects(store.create(metadata({ to: 'nope' })), /recipient/);
  for (const amount of ['', 'five', '-1', '1e3', 5]) {
    await assert.rejects(store.create(metadata({ amount })), /amount/, String(amount));
  }
});

test('writes are atomic and leave no .tmp files behind', async t => {
  const { dir, store } = await setup(t);
  await store.create(metadata());
  assert.deepEqual(await tmpFiles(dir), []);
  await store.remove('7');
  assert.deepEqual(await tmpFiles(dir), []);
  await store.create(metadata({ txId: '8', invoiceKey: 'inv-2' }));
  assert.deepEqual(await tmpFiles(dir), []);
});

test('create reuses existing metadata for the same txId', async t => {
  const { store } = await setup(t);
  const first = await store.create(metadata());
  const second = await store.create(metadata({ seller: 'someone-else' }));
  assert.equal(second.seller, first.seller);
  assert.equal((await store.list()).length, 1);
});

test('corrupt metadata files report a clear error and are skipped by list', async t => {
  const { dir, store } = await setup(t);
  await writeFile(join(dir, '7.json'), '{not json');
  await assert.rejects(store.get('7'), error => error.status === 500 && /unreadable/.test(error.message));
  assert.deepEqual(await store.list(), []);
});

test('remove drops the entry; unknown txIds report cleanly', async t => {
  const { store } = await setup(t);
  await store.create(metadata());
  await store.remove('7');
  assert.deepEqual(await store.list(), []);
  await assert.rejects(store.get('7'), /Unknown vault request/);
  await assert.rejects(store.remove('7'), /Unknown vault request/);
});
