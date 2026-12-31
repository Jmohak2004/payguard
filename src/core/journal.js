import { sha256, toBytes } from 'viem';

export function appendEvent(state, type, detail, now = Date.now()) {
  const previous = state.events.at(-1)?.digest ?? null;
  const at = new Date(now).toISOString();
  const event = { at, type, detail, previous };
  event.digest = sha256(toBytes(JSON.stringify([previous, at, type, detail])));
  state.events.push(event);
  return event;
}

export function verifyJournal(events) {
  if (!Array.isArray(events)) return false;
  let previous = null;
  for (const event of events) {
    const digest = sha256(toBytes(JSON.stringify([previous, event.at, event.type, event.detail])));
    if (event.previous !== previous || event.digest !== digest) return false;
    previous = digest;
  }
  return true;
}
