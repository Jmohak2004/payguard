import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVaultService } from '../server/vault/service.js';
import { createPendingStore } from '../server/vault/pending.js';

const TO = '0x' + 'ab'.repeat(20);
const TX = '0x' + 'cd'.repeat(32);
const ENABLED = {
  SEPOLIA_RPC_URL: 'http://127.0.0.1:8545',
  AGENT_PRIVATE_KEY: '0x' + '11'.repeat(32),
  BROADCASTER_PRIVATE_KEY: '0x' + '22'.repeat(32),
};

/** Offline fake chain: records sign/broadcast calls, mints serial numbers. */
function fakeClient({ broadcastError } = {}) {
  const calls = { sign: [], broadcast: [] };
  return {
    calls,
    async signTransfer({ to, amount }) {
      calls.sign.push({ to, amount });
      return { marker: 'signed-meta-tx', to, amount, serial: calls.sign.length };
    },
    serializeSigned(signed) {
      return JSON.stringify(signed);
    },
    deserializeSigned(json) {
      return JSON.parse(json);
    },
    async broadcast(signed) {
      calls.broadcast.push(signed);
      if (broadcastError) throw broadcastError;
      // Slight async gap so concurrent approves actually overlap.
      await new Promise(resolve => setImmediate(resolve));
      return { txHash: TX, explorerUrl: 'https://sepolia.etherscan.io/tx/' + TX };
    },
  };
}

async function setup(t, client) {
  const dir = await mkdtemp(join(tmpdir(), 'payguard-vault-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pending = createPendingStore({ env: ENABLED, dir });
  const service = createVaultService({ env: { ...ENABLED }, client: client ?? fakeClient(), pending });
  return { service, pending };
}

function submitBody(overrides = {}) {
  return {
    decision: 'PAY',
    invoiceKey: 'inv-1',
    seller: 'studio',
    to: TO,
    amount: '4',
    reasons: ['verified'],
    ...overrides,
  };
}

function assertJsonSafe(value) {
  assert.doesNotThrow(() => JSON.stringify(value));
  const seen = JSON.stringify(value, (_key, entry) => {
    assert.notEqual(typeof entry, 'bigint');
    return entry;
  });
  assert.ok(seen);
}

test('BLOCK never calls the chain', async t => {
  const client = fakeClient();
  const { service } = await setup(t, client);
  const result = await service.submit(submitBody({ decision: 'BLOCK', amount: '500' }));
  assert.equal(result.status, 'blocked');
  assert.deepEqual([client.calls.sign.length, client.calls.broadcast.length], [0, 0]);
});

test('PAY under the limit signs, broadcasts and returns JSON-safe output', async t => {
  const client = fakeClient();
  const { service } = await setup(t, client);
  const result = await service.submit(submitBody({ amount: '4' }));
  assert.equal(result.status, 'executed');
  assert.equal(result.txHash, TX);
  assert.match(result.explorerUrl, /^https:\/\/sepolia\.etherscan\.io\/tx\/0x/);
  assert.deepEqual([client.calls.sign.length, client.calls.broadcast.length], [1, 1]);
  assert.deepEqual(client.calls.sign[0], { to: TO, amount: '4000000' });
  assertJsonSafe(result);
});

test('over-limit PAY and ASK sign but never broadcast', async t => {
  const client = fakeClient();
  const { service } = await setup(t, client);
  const over = await service.submit(submitBody({ invoiceKey: 'inv-over', amount: '6' }));
  assert.equal(over.status, 'pending_approval');
  assert.ok(over.id);
  const ask = await service.submit(submitBody({ decision: 'ASK', invoiceKey: 'inv-ask', amount: '1' }));
  assert.equal(ask.status, 'pending_approval');
  assert.deepEqual([client.calls.sign.length, client.calls.broadcast.length], [2, 0]);
});

test('a duplicate pending invoiceKey reuses the id without re-signing', async t => {
  const client = fakeClient();
  const { service } = await setup(t, client);
  const first = await service.submit(submitBody({ invoiceKey: 'inv-dup', amount: '6' }));
  const second = await service.submit(submitBody({ invoiceKey: 'inv-dup', amount: '6' }));
  assert.equal(second.id, first.id);
  assert.equal(client.calls.sign.length, 1);
});

test('approve re-signs fresh, broadcasts once and marks the request approved', async t => {
  const client = fakeClient();
  const { service, pending } = await setup(t, client);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-ok', amount: '6' }));
  const stored = await pending.get(id);
  const approved = await service.approve({ id });
  assert.equal(approved.status, 'approved');
  assert.equal(approved.id, id);
  assert.equal(approved.txHash, TX);
  assert.match(approved.explorerUrl, /^https:\/\/sepolia\.etherscan\.io\/tx\/0x/);
  // One sign at request time (serial 1), one fresh sign at approval (serial 2);
  // the broadcast carries the fresh signature, not the stored one.
  assert.equal(client.calls.sign.length, 2);
  assert.equal(client.calls.broadcast.length, 1);
  assert.equal(client.calls.broadcast[0].serial, 2);
  assert.deepEqual({ to: client.calls.sign[1].to, amount: client.calls.sign[1].amount }, { to: TO, amount: '6000000' });
  assertJsonSafe(approved);
  const record = await pending.get(id);
  assert.equal(record.status, 'approved');
  assert.equal(record.txHash, TX);
  assert.equal(typeof record.explorerUrl, 'string');
  // The request-time signature is kept as proof the agent asked.
  assert.equal(JSON.parse(record.signedJson).serial, 1);
});

test('a concurrent double-approve broadcasts exactly once', async t => {
  const client = fakeClient();
  const { service } = await setup(t, client);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-race', amount: '6' }));
  const [first, second] = await Promise.allSettled([service.approve({ id }), service.approve({ id })]);
  assert.equal(client.calls.broadcast.length, 1);
  const winners = [first, second].filter(outcome => outcome.status === 'fulfilled');
  const losers = [first, second].filter(outcome => outcome.status === 'rejected');
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);
  assert.equal(winners[0].value.status, 'approved');
  assert.match(String(losers[0].reason?.message || losers[0].reason), /already/);
});

test('reject never calls the chain', async t => {
  const client = fakeClient();
  const { service, pending } = await setup(t, client);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-no', amount: '6' }));
  const signs = client.calls.sign.length;
  const rejected = await service.reject({ id });
  assert.deepEqual(rejected, { status: 'rejected', id });
  assert.deepEqual([client.calls.sign.length, client.calls.broadcast.length], [signs, 0]);
  assert.equal((await pending.get(id)).status, 'rejected');
});

test('approve and reject refuse non-pending and unknown ids', async t => {
  const client = fakeClient();
  const { service } = await setup(t, client);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-done', amount: '6' }));
  await service.reject({ id });
  await assert.rejects(service.approve({ id }), /already resolved/);
  await assert.rejects(service.reject({ id }), /already resolved/);
  await assert.rejects(service.approve({ id: '123e4567-e89b-12d3-a456-426614174000' }), /Unknown vault request|already resolved/);
  await assert.rejects(service.reject({ id: '123e4567-e89b-12d3-a456-426614174000' }), /Unknown vault request|already resolved/);
});

test('a failing re-sign returns the explained rejection and leaves the request pending', async t => {
  const client = fakeClient();
  const { service, pending } = await setup(t, client);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-resign', amount: '6' }));
  const signs = client.calls.sign.length;
  client.signTransfer = async () => { throw new Error('agent key offline'); };
  const result = await service.approve({ id });
  assert.equal(result.status, 'rejected');
  assert.equal(result.id, id);
  assert.equal(result.errorName, 'Unknown');
  assert.ok(result.hint);
  assert.equal(client.calls.sign.length, signs);
  assert.equal(client.calls.broadcast.length, 0);
  assert.equal((await pending.get(id)).status, 'pending');
});

test('a broadcast failure explains the chain error and reverts to pending', async t => {
  const client = fakeClient();
  const { service, pending } = await setup(t, client);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-flaky', amount: '6' }));
  const recognised = Object.assign(new Error('reverted on chain'), { data: { errorName: 'TargetNotWhitelisted' } });
  client.broadcast = async signed => { client.calls.broadcast.push(signed); throw recognised; };
  const result = await service.approve({ id });
  assert.equal(result.status, 'rejected');
  assert.equal(result.errorName, 'TargetNotWhitelisted');
  assert.match(result.hint, /allowlisted/);
  assert.equal((await pending.get(id)).status, 'pending');
  // A later approval can still succeed: nothing was broadcast.
  client.broadcast = async signed => { client.calls.broadcast.push(signed); return { txHash: TX, explorerUrl: 'https://x/' + TX }; };
  assert.equal((await service.approve({ id })).status, 'approved');
});

test('a submit-time broadcast failure returns a generic explained rejection', async t => {
  const client = fakeClient({ broadcastError: new Error('relay unreachable') });
  const { service } = await setup(t, client);
  const result = await service.submit(submitBody({ amount: '1' }));
  assert.equal(result.status, 'rejected');
  assert.equal(result.errorName, 'Unknown');
  assert.match(result.hint, /human/);
});

test('a disabled vault refuses service calls and reports itself off', async t => {
  // Service-level only: this sandbox denies listening sockets, so the relay
  // HTTP layer (/api/status vault:false, vault routes 503) is not exercised here.
  const dir = await mkdtemp(join(tmpdir(), 'payguard-vault-off-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const off = createVaultService({ env: {}, pending: createPendingStore({ env: {}, dir }) });
  assert.equal(off.status().enabled, false);
  await assert.rejects(off.submit(submitBody()), /not configured/);
  await assert.rejects(off.approve({ id: '123e4567-e89b-12d3-a456-426614174000' }), /not configured/);
  await assert.rejects(off.reject({ id: '123e4567-e89b-12d3-a456-426614174000' }), /not configured/);
  await assert.rejects(off.list(), /not configured/);
});
