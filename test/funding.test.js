import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareFunding } from '../src/core/funding.js';
const payee = '0x'+'12'.repeat(20), token = '0x'+'34'.repeat(20), payer = '0x'+'56'.repeat(20);
const invoice = { address:payee, token:'native', chainId:296, amount:'1.23', due: new Date().toISOString().slice(0,10) };
function network(balance = 5n*10n**18n, inventory=0n) {
  return { client: async () => ({ getBalance: async()=>balance, estimateGas: async()=>21000n,
    getGasPrice: async()=>1n, readContract: async()=>inventory }), account: async()=>payer };
}
test('direct HBAR uses tinybar input precision and weibars on the RPC', async () => {
  const plan = await prepareFunding(invoice,{decimals:8,symbol:'HBAR'},network());
  assert.equal(plan.transaction.value,123n*10n**16n);
  assert.equal(plan.transaction.to,payee);
  await assert.rejects(prepareFunding(invoice,{decimals:8,symbol:'HBAR'},network(plan.transaction.value)), /balance/);
});
test('token inventory pays directly or funds exactly the shortfall with an explicit cap', async () => {
  const bill = {...invoice,token};
  const contact = {decimals:2,symbol:'TOK'};
  assert.equal((await prepareFunding(bill,contact,network(undefined,123n))).action,'pay');
  const deps = network(undefined,3n);
  deps.quote = async args => {
    assert.equal(args.amountOut,120n);
    assert.equal(args.account,payer);
    assert.equal(args.slippageBps,50);
    return { amountIn:900n,maxAmountIn:905n,expiresAt:Date.now()+50000,transaction:{to:token,data:'0x1234',value:905n} };
  };
  assert.equal((await prepareFunding(bill,contact,deps)).action,'fund');
  await assert.rejects(prepareFunding({...bill,due:'2099-12-31'},contact,deps),/48 hours/);
});
test('quotes that do not fund the exact shortfall are rejected', async () => {
  const bill = {...invoice, token, due: new Date().toISOString().slice(0, 10)};
  const contact = {decimals: 2, symbol: 'TOK'};
  for (const quote of [
    {amountIn: 900n, maxAmountIn: 800n, transaction: {to: token, data: '0x1234', value: 800n}},
    {amountIn: 900n, maxAmountIn: 905n, transaction: {to: token, data: '0x1234', value: 904n}},
    {amountIn: 0n, maxAmountIn: 0n, transaction: {to: token, data: '0x1234', value: 0n}},
    {amountIn: 900n, maxAmountIn: 905n, transaction: {to: token, data: '0x1234', value: 905n}, expiresAt: NaN},
  ]) {
    const deps = network(undefined, 3n);
    deps.quote = async () => quote;
    await assert.rejects(prepareFunding(bill, contact, deps), /does not match/);
  }
});
