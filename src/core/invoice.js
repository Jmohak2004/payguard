import { address, asset, decimal, sellerName, supportedChain } from './inputs.js';

const fields = ['seller', 'number', 'address', 'chainId', 'token', 'amount', 'due'];

export function validateInvoice(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Expected an invoice object.');
  const { number, due } = raw;
  if (typeof number !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9./_-]{0,63}$/.test(number)) {
    throw new Error('Use a 1–64 character invoice number without spaces.');
  }
  if (typeof due !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(due) ||
      !Number.isFinite(Date.parse(due)) || new Date(due).toISOString().slice(0, 10) !== due) {
    throw new Error('Enter a calendar date in YYYY-MM-DD format.');
  }
  return { seller: sellerName(raw.seller), number, address: address(raw.address),
    chainId: supportedChain(raw.chainId), token: asset(raw.token), amount: decimal(raw.amount), due };
}

export function extractInvoice(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > 16384 || !text.trim()) throw new Error('Enter an invoice up to 16 KiB long.');
  const source = text.trim();
  if (source.startsWith('{')) {
    try { return validateInvoice(JSON.parse(source)); }
    catch (err) { if (err instanceof SyntaxError) throw new Error('Invoice JSON is invalid.'); throw err; }
  }
  const data = {};
  for (const line of source.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    const field = fields.find(key => key.toLowerCase() === line.slice(0, colon).trim().toLowerCase());
    if (colon < 1 || !field) continue;
    if (Object.hasOwn(data, field)) throw new Error('Ambiguous invoice field: ' + field);
    data[field] = line.slice(colon + 1).trim();
  }
  return validateInvoice(data);
}

export function sampleInvoice(contact) {
  const due = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  return JSON.stringify({ seller: contact.name, number: 'INV-' + crypto.randomUUID().slice(0, 8),
    address: contact.address, chainId: contact.chainId, token: contact.token, amount: contact.limit, due }, null, 2);
}
