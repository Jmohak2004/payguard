import test from 'node:test';
import assert from 'node:assert/strict';
import {filterActivity} from '../src/core/report.js';

const snapshot = {
  payments: [{status: 'paid', seller: 'a.eth'}, {status: 'pending', seller: 'b.eth'}, {status: 'dispatching', seller: 'a.eth'}],
  events: [{type: 'Submitted'}],
};

test('follow-up includes unknown wallet outcomes and intersects with search', () => {
  assert.equal(filterActivity(snapshot, {kind: 'pending'}).payments.length, 2);
  assert.deepEqual(filterActivity(snapshot, {kind: 'pending', query: ' A.ETH '}),
    {payments: [snapshot.payments[2]], events: []});
  assert.deepEqual(filterActivity(snapshot, {kind: 'events'}).payments, []);
});
