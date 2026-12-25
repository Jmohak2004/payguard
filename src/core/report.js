export const needsFollowUp = payment => ['pending', 'dispatching'].includes(payment.status);

export function filterActivity(snapshot, {query = '', kind = 'all', from, to} = {}) {
  const needle = query.trim().toLowerCase();
  const matches = record => {
    const day = (record.createdAt ?? record.at)?.slice(0, 10);
    if ((from && day < from) || (to && day > to)) return false;
    return !needle || JSON.stringify(record).toLowerCase().includes(needle);
  };
  return {
    payments: kind === 'events' ? [] : snapshot.payments.filter(row =>
      (kind !== 'pending' || needsFollowUp(row)) && matches(row)),
    events: ['events', 'all'].includes(kind) ? snapshot.events.filter(matches) : [],
  };
}
