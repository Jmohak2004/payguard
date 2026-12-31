import assert from 'node:assert/strict';
import test from 'node:test';
import { reserve } from '../src/core/settle.js';

const payee = '0x' + '12'.repeat(20);
const invoice = { seller: 'studio.eth', number: 'INV-1', address: payee, chainId: 296,
  token: 'native', amount: '1', due: '2030-01-01' };
const contact = { name: 'studio.eth', chainId: 296, token: 'native', address: payee,
  symbol: 'HBAR', decimals: 8, limit: '2', revision: 'r1' };
const intent = prepared => ({ invoice, contact, prepared, expiresAt: 2000 });
const state = () => ({ version: 1, contacts: [contact], payments: [], events: [] });

test('testnet reservations require a bound transaction, account and funding target', () => {
  assert.throws(() => reserve(state(), intent({ action: 'pay', account: payee }), 'testnet', 1n, 1000),
    /incomplete/);
  assert.throws(() => reserve(state(), intent({ action: 'pay', account: '', transaction: { to: payee } }), 'testnet', 1n, 1000),
    /incomplete/);
  assert.throws(() => reserve(state(),
    intent({ action: 'fund', account: payee, transaction: { to: payee, value: 1n, data: '0x' } }), 'testnet', 1n, 1000),
    /Funding plan is incomplete/);
  const target = state();
  const payment = reserve(target, intent({ action: 'pay', account: payee,
    transaction: { to: payee, value: 1n, data: '0x' } }), 'testnet', 1n, 1000);
  assert.equal(payment.status, 'dispatching');
  assert.equal(payment.firstBlock, '1');
  assert.equal(target.payments.length, 1);
});

test('practice reservations do not require a wallet transaction', () => {
  const target = state();
  const payment = reserve(target, intent({ action: 'simulate' }), 'practice', 0n, 1000);
  assert.equal(payment.status, 'simulated');
  assert.equal(payment.transaction, undefined);
});
