// The user's day and time zone for journal commands, on their own so the
// workspace sends them without the journal's views (modules/journal/ui/journal-view.tsx,
// loaded when a journal opens).
// The user's local calendar day; a new journal day starts at local midnight.
export function localDay(date = new Date()) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
// The user's time zone, sent with journal.roll: which day "An diesem Tag
// erledigt" covers when the day before is judged empty (modules/journal/journal.ts).
export function localZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}
