import test from 'node:test';
import assert from 'node:assert/strict';
import {filterActivity, paymentTotals, paymentsCsv} from '../src/core/report.js';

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

test('date boundaries include the whole last UTC day for both record types', () => {
  const records = {payments: [{createdAt: '2028-02-29T23:59:59.999Z'}], events: [{at: '2028-03-01T00:00:00Z'}]};
  assert.deepEqual(filterActivity(records, {from: '2028-02-29', to: '2028-02-29'}),
    {payments: records.payments, events: []});
});

test('totals exclude swaps and pending rows and never combine distinct assets or environments', () => {
  const row = {chainId: 296, token: 'native', amount: '1.2', status: 'paid'};
  const totals = paymentTotals([row, {...row, amount: '9007199254740993.0001'}, row,
    {...row, action: 'fund'}, {...row, status: 'pending'}, {...row, status: 'simulated'},
    {...row, chainId: 11155111}, {...row, token: 'other'}]);
  assert.deepEqual(totals.map(group => group.amount), ['9007199254740995.4001', '1.2', '1.2', '1.2']);
});

test('totals ignore records with missing or malformed amounts', () => {
  const row = {chainId: 296, token: 'native', symbol: 'HBAR', amount: '1.5', status: 'paid'};
  const totals = paymentTotals([row, {...row, amount: 'bad'}, {...row, amount: undefined}, {...row, amount: '1e3'},
    {...row, amount: '2', status: 'simulated'}]);
  assert.deepEqual(totals, [
    {status: 'paid', chainId: 296, token: 'native', symbol: 'HBAR', amount: '1.5'},
    {status: 'simulated', chainId: 296, token: 'native', symbol: 'HBAR', amount: '2'},
  ]);
});

test('malformed date bounds are ignored instead of hiding every record', () => {
  const records = {payments: [{createdAt: '2028-02-29T23:59:59.999Z'}], events: [{at: '2028-03-01T00:00:00Z'}]};
  for (const filter of [{from: 'not-a-date'}, {to: '2028-02-30'}, {from: '2028-2-1'}, {from: 20280229}]) {
    assert.equal(filterActivity(records, filter).payments.length, 1, JSON.stringify(filter));
    assert.equal(filterActivity(records, filter).events.length, 1, JSON.stringify(filter));
  }
  assert.deepEqual(filterActivity(records, {from: '2028-02-29', to: '2028-03-01'}), records);
});

test('status filters select completed or simulated payments and exclude audit events', () => {
  const rows = [{status: 'paid'}, {status: 'simulated'}, {status: 'failed'}, {status: 'pending'}];
  const events = [{type: 'PAY'}];
  assert.deepEqual(filterActivity({payments: rows, events}, {kind: 'paid'}), {payments: [rows[0]], events: []});
  assert.deepEqual(filterActivity({payments: rows, events}, {kind: 'simulated'}), {payments: [rows[1]], events: []});
  assert.deepEqual(filterActivity({payments: rows, events}, {kind: 'payments'}).payments, rows);
});

test('spreadsheet export quotes delimiters, neutralizes formulas and preserves decimal text', () => {
  const csv = paymentsCsv([{symbol: ' =SUM("a,b")', amount: '0.000000000000000001'}], 'practice');
  assert.ok(csv.includes(`"' =SUM(""a,b"")"`));
  assert.ok(csv.includes('"0.000000000000000001"'));
  assert.equal(csv.split('\r\n')[1].split(',')[0], '"practice"');
});
