import { verifyJournal } from './journal.js';

export const emptyState = () => ({ version: 1, contacts: [], payments: [], events: [] });

export async function openStore(mode) {
  if (!['practice','testnet'].includes(mode)) throw new Error('Unknown workspace.');
  const db = await new Promise((resolve, reject) => {
    const request = indexedDB.open('payguard-desk', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('desks');
    request.onblocked = () => reject(new Error('Local storage is blocked by another PayGuard tab. Close other tabs and reload.'));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Local storage is unavailable.'));
  });
  db.onversionchange = () => db.close();
  function run(access, operation) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction('desks', access);
      const desks = tx.objectStore('desks');
      const get = desks.get(mode);
      let result, failure;
      get.onsuccess = () => {
        try {
          const current = get.result ?? emptyState();
          const shape = current && typeof current === 'object' &&
            Array.isArray(current.contacts) && Array.isArray(current.payments) && Array.isArray(current.events);
          if (!shape || current.version !== 1 || !verifyJournal(current.events)) {
            throw new Error('Local records failed integrity checks.');
          }
          result = operation(current);
          if (access === 'readwrite') desks.put(current, mode);
        } catch (err) { failure = err; tx.abort(); }
      };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure ?? tx.error ?? new Error('Storage transaction could not complete.'));
      tx.onerror = () => reject(tx.error);
    });
  }
  return { read: () => run('readonly', state => state), update: op => run('readwrite', op) };
}
