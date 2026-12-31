export function dueText(due, now = Date.now(), locale) {
  const today = new Date(now).toISOString().slice(0, 10);
  const days = (Date.parse(due) - Date.parse(today)) / 86400000;
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: 'long', timeZone: 'UTC', calendar: 'gregory',
  }).format(new Date(due));
  const relative = new Intl.RelativeTimeFormat(locale, {numeric: 'auto'}).format(days, 'day');
  return due + ' · ' + date + ' (' + relative + ', UTC)';
}

const EXPLORERS = {
  296: 'https://hashscan.io/testnet/transaction/',
  11155111: 'https://sepolia.etherscan.io/tx/',
};

export function explorerUrl(chainId, hash) {
  const base = EXPLORERS[chainId];
  if (!base || typeof hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hash)) return undefined;
  return base + hash.toLowerCase();
}

export function localAmount(amount, locale) {
  const [whole, fraction] = amount.split('.');
  const format = new Intl.NumberFormat(locale);
  const grouped = format.format(BigInt(whole));
  if (!fraction) return grouped;
  const separator = format.formatToParts(1.1).find(part => part.type === 'decimal').value;
  return grouped + separator + Array.from(fraction, digit => format.format(Number(digit))).join('');
}
