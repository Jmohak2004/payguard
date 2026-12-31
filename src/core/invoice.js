import { address, asset, decimal, sellerName, supportedChain } from './inputs.js';

const fields = ['seller', 'number', 'address', 'chainId', 'token', 'amount', 'due'];

export function validateInvoice(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Expected an invoice object.');
  const missing = fields.filter(key => !Object.hasOwn(raw, key) || raw[key] === '');
  if (missing.length) throw new Error('Missing invoice fields: ' + missing.join(', '));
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

const labels = new Map(fields.map(key => [key.toLowerCase(), key]));
for (const translation of [
  ['vendedor', 'número', 'dirección', 'red', 'activo', 'importe', 'vencimiento'],
  ['vendeur', 'numéro', 'adresse', 'réseau', 'actif', 'montant', 'échéance'],
]) {
  translation.forEach((label, index) => labels.set(label, fields[index]));
}

function parseInvoiceObject(source) {
  const data = JSON.parse(source);
  // JSON.parse keeps only the last occurrence. Scan validated tokens at root depth.
  const seen = new Set();
  let depth = 0;
  for (const [token] of source.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}[\]]/g)) {
    if (token === '{' || token === '[') depth++;
    else if (token === '}' || token === ']') depth--;
    else if (depth === 1 && token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1));
      if (seen.has(key)) throw new Error('Ambiguous invoice field: ' + key);
      seen.add(key);
    }
  }
  return data;
}

export function extractInvoice(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > 16384 || !text.trim()) throw new Error('Enter an invoice up to 16 KiB long.');
  const source = text.trim();
  if (source.startsWith('{')) {
    try { return validateInvoice(parseInvoiceObject(source)); }
    catch (err) { if (err instanceof SyntaxError) throw new Error('Invoice JSON is invalid.'); throw err; }
  }
  const data = {};
  for (const line of source.split(/\r\n|\r|\n/)) {
    const colon = line.indexOf(':');
    const field = labels.get(line.slice(0, colon).trim().normalize('NFC').toLowerCase());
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

export const invoiceTemplate = fields.map(key => key + ': ').join('\n');
