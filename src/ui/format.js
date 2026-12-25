export function dueText(due, now = Date.now(), locale) {
  const today = new Date(now).toISOString().slice(0, 10);
  const days = (Date.parse(due) - Date.parse(today)) / 86400000;
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: 'long', timeZone: 'UTC', calendar: 'gregory',
  }).format(new Date(due));
  const relative = new Intl.RelativeTimeFormat(locale, {numeric: 'auto'}).format(days, 'day');
  return due + ' · ' + date + ' (' + relative + ', UTC)';
}
