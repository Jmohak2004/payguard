import assert from 'node:assert/strict';
import test from 'node:test';
import { createDesk } from '../src/desk.js';
import { emptyState } from '../src/core/store.js';
import { dispatch } from '../src/core/wallet.js';

const payee = '0x' + '12'.repeat(20);
const hash = '0x' + 'ef'.repeat(32);
async function setup(post) {
  const data = emptyState();
  let time = Date.now();
  const network = {
    resolve: async ({ name, chainId, token }) => ({ name, address: payee, preferences: [{ chainId, token }], rawPreference: 'v1' }),
    metadata: async () => ({ symbol: 'HBAR', decimals: 8 }),
    prepare: async invoice => ({ action:'pay', account:payee, plan:'Direct payment', transaction:{ chainId:296, to:invoice.address, value:1n, data:'0x' } }),
    preflight: async () => 10n, send: async () => hash, receipt: async () => 'paid'
  };
  const store = { read: async () => structuredClone(data), update: async fn => structuredClone(fn(data)) };
  const desk = await createDesk('testnet', { network, store, now: () => time, post });
  const input = { name:'studio.eth', chainId:296, token:'native', limit:'2', confirmed:true };
  const contact = await desk.saveContact(input);
  const invoice = JSON.parse(desk.sample(contact));
  return { desk, network, input, contact, invoice, advance: () => { time += 91000; } };
}

test('an approved attempt is single-use and settles exactly once', async () => {
  const {desk,contact,invoice} = await setup();
  const {decision,approvalId} = await desk.review(invoice,contact);
  assert.equal(decision,'PAY');
  assert.equal((await desk.approve(approvalId)).status,'paid');
  await assert.rejects(desk.approve(approvalId), /expired or already used/);
  assert.equal((await desk.review(invoice,contact)).decision,'BLOCK');
  assert.equal((await desk.snapshot()).payments.length,1);
});
test('selection, approval expiry and reconfirmation invalidate stale intent', async () => {
  const {desk,contact,invoice,input,advance} = await setup();
  assert.equal((await desk.review(invoice,null)).decision,'ASK');
  assert.equal((await desk.review({...invoice,seller:'else.eth'},contact)).decision,'BLOCK');
  const a = await desk.review(invoice,contact);
  advance();
  await assert.rejects(desk.approve(a.approvalId),/expired/);
  const b = await desk.review(invoice,contact);
  await desk.saveContact(input);
  await assert.rejects(desk.approve(b.approvalId),/changed/);
});
test('a changed seller is rejected before the approval reaches re-assessment', async () => {
  const {desk,contact,invoice,input} = await setup();
  const {approvalId} = await desk.review(invoice,contact);
  await desk.saveContact(input);
  const before = (await desk.snapshot()).events.filter(event => event.type === 'PAY').length;
  await assert.rejects(desk.approve(approvalId),/changed/);
  const state = await desk.snapshot();
  assert.equal(state.events.filter(event => event.type === 'PAY').length, before);
  assert.equal(state.payments.length,0);
});
test('approval re-resolves seller and checks asset metadata before invoking the wallet', async () => {
  const {desk,network,contact,invoice} = await setup();
  const {approvalId} = await desk.review(invoice,contact);
  const original = network.resolve;
  network.resolve = async args => ({...await original(args), rawPreference:'v2'});
  await assert.rejects(desk.approve(approvalId),/records changed/);
  network.resolve = original;
  network.metadata = async () => ({ symbol:'TOK',decimals:6 });
  assert.equal((await desk.review(invoice,contact)).decision,'ASK');
  assert.equal((await desk.snapshot()).payments.length,0);
});
test('removing a seller invalidates pending approvals and records the removal', async () => {
  const {desk,contact,invoice} = await setup();
  const {decision,approvalId} = await desk.review(invoice,contact);
  assert.equal(decision,'PAY');
  await assert.rejects(desk.removeContact('stale-revision'), /already removed or changed/);
  const removed = await desk.removeContact(contact.revision);
  assert.equal(removed.name, contact.name);
  const state = await desk.snapshot();
  assert.equal(state.contacts.length, 0);
  assert.equal(state.events.at(-1).type, 'Seller removed');
  await assert.rejects(desk.approve(approvalId), /expired|changed/);
  assert.equal((await desk.review(invoice, null)).decision, 'ASK');
  assert.equal(state.payments.length, 0);
});

test('unknown submission stays reserved and receipt recovery never dispatches again', async () => {
  const {desk,network,contact,invoice} = await setup();
  let sends = 0;
  network.send = async () => { sends++; throw new Error('Wallet lost connection'); };
  const {approvalId} = await desk.review(invoice,contact);
  await assert.rejects(desk.approve(approvalId),/outcome is unknown/);
  const [row] = (await desk.snapshot()).payments;
  assert.equal(row.status,'dispatching');
  assert.equal((await desk.review(invoice,contact)).decision,'BLOCK');
  assert.equal((await desk.reconcile(row.id, hash)).status,'paid');
  assert.equal(sends,1);
});
test('an explicit wallet rejection releases the invoice for a fresh human review', async () => {
  const {desk,network,contact,invoice} = await setup();
  network.send = async () => { throw Object.assign(new Error('Declined'),{code:4001}); };
  const {approvalId} = await desk.review(invoice,contact);
  await assert.rejects(desk.approve(approvalId),/cancelled/);
  assert.equal((await desk.review(invoice,contact)).decision,'PAY');
});
test('a chain switch before dispatch releases the reservation without sending', async () => {
  const {desk,network,contact,invoice} = await setup();
  const methods = [];
  network.send = (tx,account) => dispatch(tx,account,{request:async ({method}) => {
    methods.push(method);
    return '0x1';
  }});
  const {approvalId} = await desk.review(invoice,contact);
  await assert.rejects(desk.approve(approvalId), /cancelled/);
  assert.deepEqual(methods,['eth_chainId']);
  assert.equal((await desk.review(invoice,contact)).decision,'PAY');
});

test('unsupported asset precision produces a recorded review decision', async () => {
  const {desk,contact,invoice} = await setup();
  const result = await desk.review({...invoice, amount: '0.000000001'}, contact);
  assert.equal(result.decision, 'ASK');
  assert.match(result.reasons.join(' '), /precision/);
  assert.equal(result.approvalId, undefined);
  assert.equal((await desk.snapshot()).events.at(-1).type, 'ASK');
});

test('audit anchoring continues past a failing digest and drains events logged during a flush', async t => {
  const originalFetch = globalThis.fetch;
  const originalLocation = globalThis.location;
  t.after(() => { globalThis.fetch = originalFetch; globalThis.location = originalLocation; });
  globalThis.location = { hostname: '127.0.0.1' };
  globalThis.fetch = async url => {
    if (String(url) === '/api/status') return Response.json({ audit: true, csrfToken: 'a'.repeat(64) });
    throw new Error('unexpected relay call');
  };
  let failAll = false;
  let blocked = null;
  const post = async (path, body) => {
    if (failAll || body.digest === blocked) throw new Error('HCS unavailable');
    return { transactionId: '0.0.1@1.0', topicId: '0.0.2', sequence: '7' };
  };
  const until = async check => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('timed out waiting for audit anchoring');
  };
  const { desk, contact, invoice } = await setup(post);
  await until(async () => (await desk.snapshot()).events[0]?.anchored);
  failAll = true;
  await desk.review(invoice, contact);
  await new Promise(resolve => setTimeout(resolve, 20));
  const stuck = (await desk.snapshot()).events.at(-1);
  assert.equal(stuck.anchored, undefined);
  failAll = false;
  blocked = stuck.digest;
  await desk.review(invoice, contact);
  await until(async () => {
    const events = (await desk.snapshot()).events;
    return events.length === 3 && events[2].anchored && !events[1].anchored;
  });
  const events = (await desk.snapshot()).events;
  assert.equal(events[0].anchored.sequence, '7');
  assert.equal(events[1].digest, stuck.digest);
  blocked = null;
  await desk.review(invoice, contact);
  await until(async () => {
    const all = (await desk.snapshot()).events;
    return all.length === 4 && all.every(event => event.anchored);
  });
});

test('a reconcile hash must match the hash recorded for the attempt', async () => {
  const {desk,network,contact,invoice} = await setup();
  network.receipt = async () => { throw new Error('offline'); };
  const {approvalId} = await desk.review(invoice,contact);
  const pending = await desk.approve(approvalId);
  assert.equal(pending.status,'pending');
  await assert.rejects(desk.reconcile(pending.id, '0x' + 'aa'.repeat(32)), /differs/);
  network.receipt = async () => 'paid';
  assert.equal((await desk.reconcile(pending.id)).status,'paid');
});

test('wallet connection detects a network switch during account authorization', async () => {
  const { walletAccount } = await import('../src/core/wallet.js');
  let reads = 0;
  const provider = { request: async ({method}) => {
    if (method === 'eth_chainId') return reads++ === 0 ? '0x128' : '0x1';
    return [payee];
  }};
  await assert.rejects(walletAccount(296, true, provider), /network changed/);
});

test('vault eligibility requires a verified seller, route and supported amount', async () => {
  const {desk,contact,invoice,network} = await setup();
  assert.equal((await desk.review(invoice,null)).vaultEligible, false);
  assert.equal((await desk.review({...invoice, amount: '3'},contact)).vaultEligible, true);
  assert.equal((await desk.review({...invoice, amount: '0.000000001'},contact)).vaultEligible, false);
  assert.equal((await desk.review({...invoice, address: '0x' + '34'.repeat(20)},contact)).vaultEligible, false);
  const resolve = network.resolve;
  network.resolve = async args => ({...await resolve(args), rawPreference: 'changed'});
  assert.equal((await desk.review(invoice,contact)).vaultEligible, false);
});
