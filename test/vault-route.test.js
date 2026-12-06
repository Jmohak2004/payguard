import test from 'node:test';
import assert from 'node:assert/strict';
import { routeDecision } from '../src/core/vault-route.js';

test('BLOCK never touches the chain', () => {
  assert.deepEqual(routeDecision({ decision: 'BLOCK', amount: '5', autoLimit: '5' }), {
    action: 'none',
    reason: 'Blocked invoices never touch the chain.',
  });
});

test('PAY at or under the limit executes immediately', () => {
  for (const amount of ['4.999999', '5', '5.0', '5.000000']) {
    assert.equal(routeDecision({ decision: 'PAY', amount, autoLimit: '5' }).action, 'execute', amount);
  }
});

test('PAY above the limit is stored for human approval', () => {
  for (const amount of ['5.000001', '5.0000001', '6', '500']) {
    const routed = routeDecision({ decision: 'PAY', amount, autoLimit: '5' });
    assert.equal(routed.action, 'request', amount);
    assert.match(routed.reason, /human approval/);
  }
});

test('ASK is always stored for human approval', () => {
  assert.equal(routeDecision({ decision: 'ASK', amount: '1', autoLimit: '5' }).action, 'request');
  assert.equal(routeDecision({ decision: 'ASK', amount: '500', autoLimit: '5' }).action, 'request');
});

test('unknown decisions fail closed', () => {
  for (const decision of ['MAYBE', '', 'pay', 'PAY ', undefined]) {
    assert.throws(() => routeDecision({ decision, amount: '1', autoLimit: '5' }), /Refusing to touch the vault/);
  }
});

test('malformed amounts fail closed', () => {
  for (const amount of ['', 'abc', '0', '0.00', '-3', '1,000', ' 5', '5 ', 'NaN']) {
    assert.throws(() => routeDecision({ decision: 'PAY', amount, autoLimit: '5' }), Error, amount);
  }
  assert.throws(() => routeDecision({ decision: 'PAY', amount: '1', autoLimit: 'lots' }), Error);
});
