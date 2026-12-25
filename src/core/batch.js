import {extractInvoice} from './invoice.js';
import {units} from './inputs.js';
import {invoiceKey, preventsRetry, sameContact} from './policy.js';

export async function readInvoiceFile(file) {
  if (!/\.(txt|json)$/i.test(file.name) || file.size > 16384) {
    throw new Error('Choose a TXT or JSON file of 16 KiB or less.');
  }
  try {
    return new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer());
  } catch {
    throw new Error('The invoice must be a readable UTF-8 text file.');
  }
}

export async function readBatch(files) {
  if (!files.length || files.length > 50) throw new Error('Choose between 1 and 50 invoice files.');
  return Promise.all(files.map(async file => {
    try {
      const text = await readInvoiceFile(file);
      return {name: file.name, text, invoice: extractInvoice(text)};
    } catch (error) {
      return {name: file.name, error: error.message};
    }
  }));
}

export function checkBatch(entries, {contacts, payments}) {
  const counts = new Map();
  const reserved = new Set(payments.filter(preventsRetry).map(payment => payment.key));
  for (const {invoice} of entries) {
    if (!invoice) continue;
    const key = invoiceKey(invoice);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return entries.map(entry => {
    const {invoice, error} = entry;
    if (!invoice) return {...entry, issues: [error]};
    const issues = [];
    const key = invoiceKey(invoice);
    if (counts.get(key) > 1) issues.push('Duplicate in this batch.');
    if (reserved.has(key)) issues.push('Already recorded or pending.');
    const contact = contacts.find(saved => sameContact(saved, invoice));
    if (!contact) issues.push('No saved seller for this network and asset.');
    else {
      if (contact.address.toLowerCase() !== invoice.address.toLowerCase()) {
        issues.push('Recipient differs from saved address.');
      }
      try {
        if (units(invoice.amount, contact.decimals) > units(contact.limit, contact.decimals)) {
          issues.push('Above saved limit.');
        }
      } catch {
        issues.push('Amount exceeds asset precision or range.');
      }
    }
    return {...entry, issues};
  });
}
