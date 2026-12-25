export const needsFollowUp = payment => ['pending', 'dispatching'].includes(payment.status);

export function filterActivity(snapshot, {query = '', kind = 'all'} = {}) {
  const needle = query.trim().toLowerCase();
  const matches = record => !needle || JSON.stringify(record).toLowerCase().includes(needle);
  return {
    payments: kind === 'events' ? [] : snapshot.payments.filter(row =>
      (kind !== 'pending' || needsFollowUp(row)) && matches(row)),
    events: ['events', 'all'].includes(kind) ? snapshot.events.filter(matches) : [],
  };
}
