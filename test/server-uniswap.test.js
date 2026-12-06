import test from 'node:test';
import assert from 'node:assert/strict';
import { createUniswap } from '../server/uniswap.js';

const token = '0x' + '1'.repeat(40), wallet = '0x' + 'a'.repeat(40), native = '0x' + '0'.repeat(40);
const router = '0x7e4f6c5e954da5c61b3423d81e2277431ac043f3';
const body = { tokenOut: token, amount: '1000', swapper: wallet, slippageBps: 50 };
const quote = { chainId: 11155111, swapper: wallet, input: { token: native, amount: '500' },
  output: { token, amount: '1000', recipient: wallet } };
const swap = { chainId: 11155111, from: wallet, to: router, data: '0x3593564c', value: '503' };

function setup(responses, now = () => 123_000) {
  const calls = [];
  const client = createUniswap({ UNISWAP_API_KEY: 'test' }, async (url, request) => {
    calls.push({ url, headers: request.headers, body: JSON.parse(request.body) });
    return Response.json(responses.shift());
  }, now);
  return { client, calls };
}

test('binds exact-output Sepolia quotes to the original session, version and deadline', async () => {
  const { client, calls } = setup([{ quote, routing: 'CLASSIC' }, { swap }]);
  const { quoteId } = await client.quote(body, 'a');
  await assert.rejects(client.swap({ quoteId }, 'b'), { status: 409 });
  assert.deepEqual(await client.swap({ quoteId }, 'a'), { swap });
  await assert.rejects(client.swap({ quoteId }, 'a'), { status: 409 });
  assert.equal(calls[0].body.type, 'EXACT_OUTPUT');
  assert.equal(calls[0].body.tokenInChainId, 11155111);
  assert.deepEqual(calls[0].body.protocols, ['V3']);
  assert.equal(calls[0].body.slippageTolerance, 0.5);
  assert.equal(calls[0].headers['x-universal-router-version'], '2.1.2');
  assert.equal(calls[1].headers['x-universal-router-version'], '2.1.2');
  assert.equal(calls[1].body.deadline, 243);
  assert.equal(calls[1].body.simulateTransaction, true);
});

test('expired quotes and modified inputs fail closed', async () => {
  let now = 200_000;
  const { client } = setup([{ quote, routing: 'CLASSIC' }], () => now);
  for (const change of [{ chainId: 1 }, { amount: '-1' }, { tokenOut: native }, { swapper: '0x0' },
    { amount: String(2n ** 256n) }, { slippageBps: 101 }]) {
    await assert.rejects(client.quote({ ...body, ...change }, 'a'), { status: 400 });
  }
  const { quoteId } = await client.quote(body, 'a');
  now += 60_000;
  await assert.rejects(client.swap({ quoteId }, 'a'), { status: 409 });
});

test('provider mismatches never reach the wallet', async () => {
  for (const invalid of [{ quote, routing: 'DUTCH_V2' }, { quote: { ...quote, chainId: 1 }, routing: 'CLASSIC' },
    { quote, routing: 'CLASSIC', permitData: {} }]) {
    await assert.rejects(setup([invalid]).client.quote(body, 'a'), { status: 502 });
  }
  for (const change of [{ chainId: 1 }, { to: wallet }, { from: token }, { value: '504' }, { data: 'click here' }]) {
    const { client } = setup([{ quote, routing: 'CLASSIC' }, { swap: { ...swap, ...change } }]);
    const { quoteId } = await client.quote(body, 'a');
    await assert.rejects(client.swap({ quoteId }, 'a'), { status: 502 });
  }
});
