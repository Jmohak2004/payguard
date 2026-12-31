import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVaultService } from '../server/vault/service.js';
import { createPendingStore } from '../server/vault/pending.js';

const TO = '0x' + 'ab'.repeat(20);
const REQUESTER = '0x' + 'ef'.repeat(20);
const TX = '0x' + 'cd'.repeat(32);
const APPROVE_TX = '0x' + 'aa'.repeat(32);
const CANCEL_TX = '0x' + 'cc'.repeat(32);
const ENABLED = {
  SEPOLIA_RPC_URL: 'http://127.0.0.1:8545',
  AGENT_PRIVATE_KEY: '0x' + '11'.repeat(32),
  BROADCASTER_PRIVATE_KEY: '0x' + '22'.repeat(32),
};

/** Offline fake chain: on-chain pending records keyed by decimal txId. */
function fakeChain() {
  const pending = new Map();
  let next = 1;
  const calls = { sign: [], broadcast: [], request: [], approve: [], cancel: [], list: 0 };
  return {
    calls,
    async signTransfer({ to, amount }) {
      calls.sign.push({ to, amount });
      return { marker: 'signed-meta-tx', serial: calls.sign.length };
    },
    serializeSigned(signed) {
      return JSON.stringify(signed);
    },
    deserializeSigned(json) {
      return JSON.parse(json);
    },
    async broadcast(signed) {
      calls.broadcast.push(signed);
      await new Promise(resolve => setImmediate(resolve));
      return { txHash: TX, explorerUrl: 'https://sepolia.etherscan.io/tx/' + TX };
    },
    async requestTransfer({ to, amount }) {
      calls.request.push({ to, amount });
      const txId = String(next++);
      pending.set(txId, { txId, to, amount: String(amount), releaseTime: '9999999999', requester: REQUESTER });
      return { status: 'pending_approval', txId, txHash: TX, explorerUrl: 'https://sepolia.etherscan.io/tx/' + TX };
    },
    async approveRequest(txId) {
      await new Promise(resolve => setImmediate(resolve));
      calls.approve.push(txId);
      if (!pending.has(txId)) throw new Error('Unknown transaction.');
      pending.delete(txId);
      return { status: 'approved', txId, txHash: APPROVE_TX, explorerUrl: 'https://sepolia.etherscan.io/tx/' + APPROVE_TX };
    },
    async cancelRequest(txId) {
      await new Promise(resolve => setImmediate(resolve));
      calls.cancel.push(txId);
      if (!pending.has(txId)) throw new Error('Unknown transaction.');
      pending.delete(txId);
      return { status: 'cancelled', txId, txHash: CANCEL_TX, explorerUrl: 'https://sepolia.etherscan.io/tx/' + CANCEL_TX };
    },
    async listPendingRequests() {
      calls.list += 1;
      return [...pending.values()];
    },
  };
}

async function setup(t, chain) {
  const dir = await mkdtemp(join(tmpdir(), 'payguard-vault-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pending = createPendingStore({ env: ENABLED, dir });
  const service = createVaultService({ env: { ...ENABLED }, client: chain ?? fakeChain(), pending });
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
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  const result = await service.submit(submitBody({ decision: 'BLOCK', amount: '500' }));
  assert.equal(result.status, 'blocked');
  assert.deepEqual([chain.calls.sign.length, chain.calls.request.length], [0, 0]);
});

test('PAY under the limit signs, broadcasts and returns JSON-safe output', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  const result = await service.submit(submitBody({ amount: '4' }));
  assert.equal(result.status, 'executed');
  assert.equal(result.txHash, TX);
  assert.match(result.explorerUrl, /^https:\/\/sepolia\.etherscan\.io\/tx\/0x/);
  assert.deepEqual([chain.calls.sign.length, chain.calls.broadcast.length], [1, 1]);
  assert.deepEqual(chain.calls.sign[0], { to: TO, amount: '4000000' });
  assertJsonSafe(result);
});

test('over-limit PAY and ASK request on-chain and never broadcast', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  const over = await service.submit(submitBody({ invoiceKey: 'inv-over', amount: '6' }));
  assert.equal(over.status, 'pending_approval');
  assert.match(over.id, /^\d+$/);
  assert.match(over.txHash, /^0x/);
  assert.match(over.explorerUrl, /^https:\/\/sepolia\.etherscan\.io\/tx\/0x/);
  const ask = await service.submit(submitBody({ decision: 'ASK', invoiceKey: 'inv-ask', amount: '1' }));
  assert.equal(ask.status, 'pending_approval');
  assert.deepEqual([chain.calls.request.length, chain.calls.broadcast.length], [2, 0]);
  assert.deepEqual(chain.calls.request[0], { to: TO, amount: '6000000' });
  assertJsonSafe(over);
});

test('a duplicate pending invoiceKey is refused with 409 and does not re-request', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  await service.submit(submitBody({ invoiceKey: 'inv-dup', amount: '6' }));
  await assert.rejects(service.submit(submitBody({ invoiceKey: 'inv-dup', amount: '6' })), /already has a pending/);
  assert.equal(chain.calls.request.length, 1);
});

test('a resolved invoiceKey may be submitted again', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  const first = await service.submit(submitBody({ invoiceKey: 'inv-again', amount: '6' }));
  await service.approve({ id: first.id });
  const second = await service.submit(submitBody({ invoiceKey: 'inv-again', amount: '6' }));
  assert.equal(second.status, 'pending_approval');
  assert.notEqual(second.id, first.id);
});

test('list reads the chain and joins metadata with token-unit amounts', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  await service.submit(submitBody({ invoiceKey: 'inv-list', seller: 'studio', amount: '6' }));
  const entries = await service.list();
  assert.equal(entries.length, 1);
  assert.match(entries[0].txId, /^\d+$/);
  assert.equal(entries[0].id, entries[0].txId);
  assert.equal(entries[0].to, TO);
  assert.equal(entries[0].amount, '6');
  assert.equal(entries[0].amountBaseUnits, '6000000');
  assert.equal(entries[0].invoiceKey, 'inv-list');
  assert.equal(entries[0].seller, 'studio');
  assert.deepEqual(entries[0].reasons, ['verified']);
  assert.equal(entries[0].status, 'pending');
  assertJsonSafe(entries);
});

test('approve calls the client once and resolves the on-chain request', async t => {
  const chain = fakeChain();
  const { service, pending } = await setup(t, chain);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-ok', amount: '6' }));
  const approved = await service.approve({ id });
  assert.equal(approved.status, 'approved');
  assert.equal(approved.id, id);
  assert.equal(approved.txHash, APPROVE_TX);
  assert.match(approved.explorerUrl, /^https:\/\/sepolia\.etherscan\.io\/tx\/0x/);
  assert.deepEqual(chain.calls.approve, [id]);
  assert.deepEqual(chain.calls.broadcast.length, 0);
  assertJsonSafe(approved);
  assert.deepEqual(await service.list(), []);
  assert.deepEqual(await pending.list(), []);
});

test('reject cancels on-chain via the client', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-no', amount: '6' }));
  const cancelled = await service.reject({ id });
  assert.deepEqual(cancelled.status, 'cancelled');
  assert.equal(cancelled.id, id);
  assert.equal(cancelled.txHash, CANCEL_TX);
  assert.match(cancelled.explorerUrl, /^https:\/\/sepolia\.etherscan\.io\/tx\/0x/);
  assert.deepEqual(chain.calls.cancel, [id]);
  assert.deepEqual([chain.calls.sign.length, chain.calls.broadcast.length], [0, 0]);
  assert.deepEqual(await service.list(), []);
});

test('a concurrent double-approve decides exactly once', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-race', amount: '6' }));
  const [first, second] = await Promise.allSettled([service.approve({ id }), service.approve({ id })]);
  assert.equal(chain.calls.approve.length, 1);
  const winners = [first, second].filter(outcome => outcome.status === 'fulfilled');
  const losers = [first, second].filter(outcome => outcome.status === 'rejected');
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 1);
  assert.equal(winners[0].value.status, 'approved');
  assert.match(String(losers[0].reason?.message || losers[0].reason), /already/);
});

test('a concurrent approve+reject decides exactly once', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-race2', amount: '6' }));
  const [first, second] = await Promise.allSettled([service.approve({ id }), service.reject({ id })]);
  assert.equal(chain.calls.approve.length + chain.calls.cancel.length, 1);
  assert.equal([first, second].filter(outcome => outcome.status === 'fulfilled').length, 1);
  assert.equal([first, second].filter(outcome => outcome.status === 'rejected').length, 1);
});

test('approve and reject refuse malformed, unknown and resolved ids', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-done', amount: '6' }));
  await service.reject({ id });
  await assert.rejects(service.approve({ id }), /already resolved/);
  await assert.rejects(service.reject({ id }), /already resolved/);
  await assert.rejects(service.approve({ id: '99999' }), /already resolved/);
  await assert.rejects(service.reject({ id: '99999' }), /already resolved/);
  for (const bad of ['abc', '0x7', '', '-1', '1.5', '9'.repeat(31)]) {
    await assert.rejects(service.approve({ id: bad }), /transaction id/);
    await assert.rejects(service.reject({ id: bad }), /transaction id/);
  }
  await assert.rejects(service.approve({}), /expected format|fields/);
});

test('a failing request returns the explained rejection and stores nothing', async t => {
  const chain = fakeChain();
  const { service, pending } = await setup(t, chain);
  chain.requestTransfer = async () => { throw new Error('agent key offline'); };
  const result = await service.submit(submitBody({ invoiceKey: 'inv-req-fail', amount: '6' }));
  assert.equal(result.status, 'rejected');
  assert.equal(result.errorName, 'Unknown');
  assert.ok(result.hint);
  assert.deepEqual(await pending.list(), []);
});

test('an approve chain failure explains the error and leaves the request pending', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-flaky', amount: '6' }));
  const recognised = Object.assign(new Error('reverted on chain'), { data: { errorName: 'TargetNotWhitelisted' } });
  chain.approveRequest = async () => { throw recognised; };
  const result = await service.approve({ id });
  assert.equal(result.status, 'rejected');
  assert.equal(result.errorName, 'TargetNotWhitelisted');
  assert.match(result.hint, /allowlisted/);
  assert.equal(result.id, id);
  assert.equal((await service.list()).length, 1);
});

test('a submit-time broadcast failure returns a generic explained rejection', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  chain.broadcast = async () => { throw new Error('relay unreachable'); };
  const result = await service.submit(submitBody({ amount: '1' }));
  assert.equal(result.status, 'rejected');
  assert.equal(result.errorName, 'Unknown');
  assert.match(result.hint, /human/);
});

test('approve retries a stale pending read and proceeds when the id appears', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-stale-ok', amount: '6' }));
  const realList = chain.listPendingRequests.bind(chain);
  let reads = 0;
  chain.listPendingRequests = async () => {
    reads += 1;
    if (reads === 1) return [];
    return realList();
  };
  const dir = await mkdtemp(join(tmpdir(), 'payguard-vault-retry-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const pending = createPendingStore({ env: ENABLED, dir });
  const retrying = createVaultService({ env: { ...ENABLED }, client: chain, pending, readRetries: 4, readDelayMs: 0 });
  const approved = await retrying.approve({ id });
  assert.equal(approved.status, 'approved');
  assert.deepEqual(chain.calls.approve, [id]);
  assert.equal(reads, 2);
});

test('reject retries a stale pending read and proceeds when the id appears', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-stale-reject', amount: '6' }));
  const realList = chain.listPendingRequests.bind(chain);
  let reads = 0;
  chain.listPendingRequests = async () => {
    reads += 1;
    if (reads === 1) return [];
    return realList();
  };
  const dir = await mkdtemp(join(tmpdir(), 'payguard-vault-retry-reject-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const retrying = createVaultService({
    env: { ...ENABLED },
    client: chain,
    pending: createPendingStore({ env: ENABLED, dir }),
    readRetries: 4,
    readDelayMs: 0,
  });
  const cancelled = await retrying.reject({ id });
  assert.equal(cancelled.status, 'cancelled');
  assert.deepEqual(chain.calls.cancel, [id]);
  assert.equal(reads, 2);
});

test('approve and reject return 409 after the configured read attempts', async t => {
  const chain = fakeChain();
  const dir = await mkdtemp(join(tmpdir(), 'payguard-vault-never-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const retrying = createVaultService({
    env: { ...ENABLED },
    client: chain,
    pending: createPendingStore({ env: ENABLED, dir }),
    readRetries: 2,
    readDelayMs: 0,
  });
  await assert.rejects(retrying.approve({ id: '4242' }), /already resolved/);
  assert.equal(chain.calls.list, 3);
  await assert.rejects(retrying.reject({ id: '4242' }), /already resolved/);
  assert.equal(chain.calls.list, 6);
  assert.deepEqual([chain.calls.approve.length, chain.calls.cancel.length], [0, 0]);
});

test('list never prunes metadata on a stale missing read', async t => {
  const chain = fakeChain();
  const { service, pending } = await setup(t, chain);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-stale-prune', amount: '6' }));
  const realList = chain.listPendingRequests.bind(chain);
  chain.listPendingRequests = async () => [];
  const empty = await service.list();
  assert.deepEqual(empty, []);
  chain.listPendingRequests = realList;
  const entries = await service.list();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].txId, id);
  assert.equal(entries[0].invoiceKey, 'inv-stale-prune');
  const stored = await pending.list();
  assert.equal(stored.length, 1);
  assert.equal(stored[0].txId, id);
});

test('a decided id stays out of list() even when a stale RPC still reports it pending', async t => {
  const chain = fakeChain();
  const { service, pending } = await setup(t, chain);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-decided', amount: '6' }));
  const created = { txId: id, to: TO, amount: '6000000', releaseTime: '9999999999', requester: REQUESTER };
  await service.approve({ id });
  chain.listPendingRequests = async () => [created];
  assert.deepEqual(await service.list(), []);
  assert.deepEqual(await pending.list(), []);
  await assert.rejects(service.approve({ id }), /already resolved/);
  await assert.rejects(service.reject({ id }), /already resolved/);
});

test('a rejected id stays out of list() even when a stale RPC still reports it pending', async t => {
  const chain = fakeChain();
  const { service, pending } = await setup(t, chain);
  const { id } = await service.submit(submitBody({ invoiceKey: 'inv-decided-no', amount: '6' }));
  const created = { txId: id, to: TO, amount: '6000000', releaseTime: '9999999999', requester: REQUESTER };
  await service.reject({ id });
  chain.listPendingRequests = async () => [created];
  assert.deepEqual(await service.list(), []);
  assert.deepEqual(await pending.list(), []);
  await assert.rejects(service.approve({ id }), /already resolved/);
});

test('a disabled vault refuses service calls and reports itself off', async t => {
  // This sandbox denies listening sockets, so the relay HTTP layer
  // (/api/status vault:false, vault routes 503) is not exercised here.
  const dir = await mkdtemp(join(tmpdir(), 'payguard-vault-off-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const off = createVaultService({ env: {}, pending: createPendingStore({ env: {}, dir }) });
  assert.equal(off.status().enabled, false);
  await assert.rejects(off.submit(submitBody()), /not configured/);
  await assert.rejects(off.approve({ id: '7' }), /not configured/);
  await assert.rejects(off.reject({ id: '7' }), /not configured/);
  await assert.rejects(off.list(), /not configured/);
});

test('a vault submission refuses the zero address as recipient', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  for (const decision of ['PAY', 'ASK']) {
    await assert.rejects(service.submit(submitBody({ decision, to: '0x' + '00'.repeat(20) })), {
      status: 400, message: /nonzero recipient/,
    });
  }
  assert.deepEqual([chain.calls.sign.length, chain.calls.request.length], [0, 0]);
});

test('concurrent submissions for the same invoice make one chain request', async t => {
  const chain = fakeChain();
  const { service } = await setup(t, chain);
  const body = submitBody({invoiceKey: 'inv-concurrent', amount: '6'});
  const results = await Promise.allSettled([service.submit(body), service.submit(body)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(chain.calls.request.length, 1);
  await assert.rejects(service.submit({...body, amount: '1'}), /already has a pending/);
  assert.equal(chain.calls.broadcast.length, 0);
});
