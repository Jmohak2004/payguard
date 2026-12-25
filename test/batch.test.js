import test from 'node:test';
import assert from 'node:assert/strict';
import {readBatch, checkBatch} from '../src/core/batch.js';

const invoice = {number: 'ABC', seller: 'shop.eth', address: '0x' + '12'.repeat(20),
  amount: '1', chainId: 296, token: 'native', due: '2030-02-01'};
const contact = {...invoice, name: invoice.seller, limit: '1', decimals: 8};
const state = {contacts: [contact], payments: []};
const file = new File([JSON.stringify(invoice)], 'one.json');

test('batch limits apply before reading and bad files are isolated', async () => {
  await assert.rejects(readBatch(Array(51).fill(file)), /50/);
  const rows = await readBatch([file, new File(['{}'], 'bad.json'), new File([new Uint8Array([255])], 'bad.txt'),
    new File(['x'.repeat(16385)], 'large.txt'), new File(['{}'], 'bad.pdf')]);
  assert.deepEqual(rows[0].invoice, invoice);
  assert.match(rows[1].error, /Missing/);
  assert.match(rows[2].error, /UTF-8/);
  assert.match(rows[3].error, /16 KiB/);
  assert.match(rows[4].error, /TXT/);
});

test('all copies are flagged across networks and case variants using the payment reservation policy', () => {
  const rows = [{invoice}, {invoice: {...invoice, number: 'abc', chainId: 11155111}}];
  const key = 'shop.eth/abc';
  const result = checkBatch(rows, {...state, payments: [{key, status: 'dispatching'}]});
  for (const row of result) assert.match(row.issues.join(' '), /Duplicate.*pending/);
  assert.match(result[1].issues.join(' '), /No saved seller/);
  assert.deepEqual(checkBatch([{invoice}], {...state, payments: [{key, status: 'failed'}]})[0].issues, []);
});

test('saved address, precision and exact spending limits are checked independently', () => {
  const changes = [{}, {amount: '1.00000001', address: '0x' + '21'.repeat(20)}, {amount: '0.000000001'}];
  const rows = changes.map((change, i) => ({invoice: {...invoice, number: String(i), ...change}}));
  const result = checkBatch(rows, state);
  assert.deepEqual(result[0].issues, []);
  assert.match(result[1].issues.join(' '), /Recipient.*limit/);
  assert.match(result[2].issues[0], /precision/);
});
