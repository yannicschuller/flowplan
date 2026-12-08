// "3h 20m" for time tracking: hours and minutes both as one letter, like
// most time trackers (#1004; it was "3 h 20 min"). Client-safe.
export function formatDuration(seconds: number) {
  const minutes = Math.round(seconds / 60);
  const h = Math.floor(minutes / 60),
    m = minutes % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}
// "90", "1:30", "1,5h", "45m", "45 min" or "1h 30m" → minutes.
export function parseMinutes(text: string) {
  const s = text.trim().toLowerCase().replace(",", ".");
  const clock = /^(\d+):(\d{1,2})$/.exec(s);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  const inHours = /^(\d+(?:\.\d+)?)\s*h$/.exec(s);
  if (inHours) return Math.round(Number(inHours[1]) * 60);
  const both = /^(\d+(?:\.\d+)?)\s*h\s*(\d+)\s*(?:m|min)$/.exec(s);
  if (both) return Math.round(Number(both[1]) * 60) + Number(both[2]);
  const plain = Number(s.replace(/\s*(?:min|m)$/, ""));
  return Number.isFinite(plain) ? Math.round(plain) : 0;
}
// Decimal hours, e.g. 3.25 (reports, CSV).
export const hours = (seconds: number) => Math.round((seconds / 3600) * 100) / 100;

// The day a time entry added by hand is logged on (#720): the one chosen,
// else today where the person is – their local day, not the UTC day
// (toISOString), and today when they add it, not when the record opened.
export function timeEntryDay(chosen: string, now: Date = new Date()) {
  if (chosen) return chosen;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// "1:05:09" – a running timer's elapsed time (record and view buttons, #963).
export function clockText(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
