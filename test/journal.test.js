import assert from 'node:assert/strict';
import test from 'node:test';
import { appendEvent, verifyJournal } from '../src/core/journal.js';
test('event order, content and parent hashes are verifiable after serialization', () => {
  const state = {events:[]};
  appendEvent(state,'ASK','Unknown seller',0);
  appendEvent(state,'BLOCK','Address mismatch',1);
  const events = JSON.parse(JSON.stringify(state.events));
  assert.equal(verifyJournal(events),true);
  assert.equal(verifyJournal(events.toReversed()),false);
  events[0].detail = 'Changed';
  assert.equal(verifyJournal(events),false);
});
test('missing or non-array journals fail integrity checks instead of throwing', () => {
  for (const value of [undefined, null, {}, 'events', 42]) assert.equal(verifyJournal(value), false);
  assert.equal(verifyJournal([]), true);
});
