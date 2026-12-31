export const needsFollowUp = payment => ['pending', 'dispatching'].includes(payment.status);

function paymentMatches(row, kind) {
  if (kind === 'pending') return needsFollowUp(row);
  if (kind === 'paid' || kind === 'simulated') return row.status === kind;
  return kind === 'all' || kind === 'payments';
}

function calendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value ? value : undefined;
}

export function filterActivity(snapshot, {query = '', kind = 'all', from, to} = {}) {
  const needle = query.trim().toLowerCase();
  const start = calendarDay(from);
  const end = calendarDay(to);
  const matches = record => {
    const day = (record.createdAt ?? record.at)?.slice(0, 10);
    if ((start && day < start) || (end && day > end)) return false;
    return !needle || JSON.stringify(record).toLowerCase().includes(needle);
  };
  return {
    payments: kind === 'events' ? [] : snapshot.payments.filter(row =>
      paymentMatches(row, kind) && matches(row)),
    events: ['events', 'all'].includes(kind) ? snapshot.events.filter(matches) : [],
  };
}

export function paymentTotals(payments) {
  const groups = new Map();
  for (const {status, action, token, chainId, symbol, amount} of payments) {
    if (action === 'fund' || !['paid', 'simulated'].includes(status)) continue;
    if (typeof amount !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(amount)) continue;
    const key = [status, chainId, token].join('/');
    const group = groups.get(key) ?? {status, chainId, token, symbol, sum: 0n, scale: 0};
    const [whole, fraction = ''] = amount.split('.');
    const scale = Math.max(group.scale, fraction.length);
    group.sum = group.sum * 10n ** BigInt(scale - group.scale)
      + BigInt(whole + fraction.padEnd(scale, '0'));
    group.scale = scale;
    groups.set(key, group);
  }
  return Array.from(groups.values(), ({sum, scale, ...identity}) => {
    const digits = sum.toString().padStart(scale + 1, '0');
    const amount = scale ? digits.slice(0, -scale) + '.' + digits.slice(-scale) : digits;
    return {...identity, amount};
  });
}

function csvCell(value) {
  const text = String(value ?? '');
  const escaped = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + escaped.replaceAll('"', '""') + '"';
}

export function paymentsCsv(payments, environment) {
  const columns = ['environment', 'createdAt', 'seller', 'number', 'action', 'status',
    'chainId', 'token', 'symbol', 'amount', 'baseUnits', 'due', 'address', 'hash'];
  const rows = payments.map(payment => columns.map(key =>
    csvCell(key === 'environment' ? environment : payment[key])).join(','));
  return [columns.join(','), ...rows].join('\r\n') + '\r\n';
}
