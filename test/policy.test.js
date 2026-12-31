import assert from 'node:assert/strict';
import test from 'node:test';
import { assess, invoiceKey, preventsRetry } from '../src/core/policy.js';

const payee = '0x' + '12'.repeat(20);
const invoice = { seller: 'studio.eth', number: 'INV-1', address: payee, chainId: 296,
  token: 'native', amount: '1', due: '2030-01-01' };
const contact = { name: 'studio.eth', chainId: 296, token: 'native', address: payee,
  rawPreference: 'v1', symbol: 'HBAR', decimals: 8, limit: '2', revision: 'r1' };
const current = { address: payee, rawPreference: 'v1', preferences: [{ chainId: 296, token: 'native' }] };

test('duplicate attempts name the payment status that blocks the invoice', () => {
  for (const status of ['paid', 'simulated', 'pending', 'dispatching']) {
    const result = assess(invoice, contact, current, [{ key: invoiceKey(invoice), status }]);
    assert.equal(result.decision, 'BLOCK');
    assert.match(result.reasons.join(' '), new RegExp('already have a ' + status + ' payment'));
  }
  for (const status of ['failed', 'funded', 'cancelled']) {
    assert.equal(preventsRetry({ status }), false);
    assert.equal(assess(invoice, contact, current, [{ key: invoiceKey(invoice), status }]).decision, 'PAY');
  }
});

test('duplicate numbers are matched case-insensitively within one seller only', () => {
  const other = 'other.eth/' + invoice.number.toLowerCase();
  assert.equal(assess(invoice, contact, current, [{ key: other, status: 'paid' }]).decision, 'PAY');
  assert.equal(assess({ ...invoice, number: 'inv-1' }, contact, current,
    [{ key: invoiceKey(invoice), status: 'paid' }]).decision, 'BLOCK');
});

test('verified sellers pay only when the route, payee and limit all match', () => {
  assert.equal(assess(invoice, contact, current, []).decision, 'PAY');
  const changedPreference = { ...current, rawPreference: 'v2' };
  assert.equal(assess(invoice, contact, changedPreference, []).decision, 'ASK');
  const noRoute = { ...current, preferences: [{ chainId: 11155111, token: 'native' }] };
  assert.equal(assess(invoice, contact, noRoute, []).decision, 'ASK');
  const wrongPayee = { ...invoice, address: '0x' + '34'.repeat(20) };
  assert.equal(assess(wrongPayee, contact, current, []).decision, 'BLOCK');
  assert.equal(assess({ ...invoice, amount: '2.00000001' }, contact, current, []).decision, 'ASK');
});
