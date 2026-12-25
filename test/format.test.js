import test from 'node:test';
import assert from 'node:assert/strict';
import {dueText} from '../src/ui/format.js';

test('due dates follow UTC through leap days and midnight', () => {
  const now = Date.parse('2028-02-29T23:59:59Z');
  assert.match(dueText('2028-02-29', now, 'en-US'), /February 29, 2028 .*today/);
  assert.match(dueText('2028-03-01', now, 'en-US'), /tomorrow/);
  assert.match(dueText('2028-02-28', now, 'en-US'), /yesterday/);
});
