import { units } from './inputs.js';

export const sameContact = (contact, invoice) => contact.name === invoice.seller &&
  contact.chainId === invoice.chainId && contact.token === invoice.token;

export function invoiceKey(invoice) {
  // Invoice numbers identify a seller's bill across every supported payment route.
  return invoice.seller + '/' + invoice.number.toLowerCase();
}

export const preventsRetry = payment => !['failed', 'funded', 'cancelled'].includes(payment.status);

export function assess(invoice, contact, current, payments) {
  const ask = [];
  const block = [];
  const prior = payments.find(p => p.key === invoiceKey(invoice) && preventsRetry(p));
  if (prior) {
    block.push('This seller and invoice number already have a ' + prior.status + ' payment.');
  }
  if (!contact) ask.push('Save and independently confirm this seller, chain and asset.');
  if (contact && !current) ask.push('Current seller records could not be verified. Review again after resolution succeeds.');
  let vaultEligible = false;
  if (contact && current) {
    if (current.address.toLowerCase() !== invoice.address.toLowerCase()) block.push('Invoice payee differs from the current seller address.');
    if (contact.address.toLowerCase() !== current.address.toLowerCase() || contact.rawPreference !== current.rawPreference) {
      ask.push('Payment records changed. Independently reconfirm and save the seller again.');
    }
    if (!current.preferences.some(entry => entry.chainId === invoice.chainId && entry.token === invoice.token)) {
      ask.push('The seller has no published preference for this payment route.');
    }
    vaultEligible = block.length === 0 && ask.length === 0;
    try {
      if (units(invoice.amount, contact.decimals) > units(contact.limit, contact.decimals)) {
        ask.push('Invoice exceeds the independently saved per-invoice spending limit.');
      }
    } catch {
      vaultEligible = false;
      ask.push('Invoice amount exceeds the precision or range supported by this asset.');
    }
  }
  const decision = block.length ? 'BLOCK' : ask.length ? 'ASK' : 'PAY';
  return { decision, vaultEligible, reasons: [...block, ...ask, ...(decision === 'PAY' ? ['Saved seller, current payee, asset and spending limit match.'] : [])] };
}
