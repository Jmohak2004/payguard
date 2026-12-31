import test from 'node:test';
import assert from 'node:assert/strict';
import {dueText, explorerUrl, localAmount} from '../src/ui/format.js';

test('due dates follow UTC through leap days and midnight', () => {
  const now = Date.parse('2028-02-29T23:59:59Z');
  assert.match(dueText('2028-02-29', now, 'en-US'), /February 29, 2028 .*today/);
  assert.match(dueText('2028-03-01', now, 'en-US'), /tomorrow/);
  assert.match(dueText('2028-02-28', now, 'en-US'), /yesterday/);
});

test('transaction hashes link to the matching testnet explorer', () => {
  const hash = '0x' + 'AB'.repeat(32);
  assert.equal(explorerUrl(11155111, hash), 'https://sepolia.etherscan.io/tx/' + hash.toLowerCase());
  assert.equal(explorerUrl(296, hash), 'https://hashscan.io/testnet/transaction/' + hash.toLowerCase());
  for (const bad of ['', '0x1234', 'not-a-hash', undefined]) assert.equal(explorerUrl(11155111, bad), undefined);
  assert.equal(explorerUrl(1, hash), undefined);
});

test('local formatting preserves large values, trailing zeros and non-Latin digits', () => {
  assert.equal(localAmount('9007199254740993.000000010', 'de-DE'), '9.007.199.254.740.993,000000010');
  assert.equal(localAmount('1234567', 'en-IN'), '12,34,567');
  assert.equal(localAmount('1.20', 'ar-EG-u-nu-arab'), '١٫٢٠');
});
