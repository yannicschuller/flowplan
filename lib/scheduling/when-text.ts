import { languageHours, withClock, type ClockHours } from "../clock-pref";

// When a scheduled meeting takes place (#953), in a language and a clock
// (#1276): "Thursday, December 17, 2026 at 9:00 AM – 9:30 AM
// (Europe/Berlin)". Pure – the server's e-mails and notifications write it
// per reader, the inbox anew in the page's language and clock from the
// notification's params (start, minutes, zone).
// Hours and minutes rather than timeStyle: with 12 hours, timeStyle reads
// "08:00 pm" in British English; withClock makes 2-digit hours numeric
// there (`hours` null: the language's clock).
export function meetingWhen(at: number, minutes: number, zone: string, tag: string, hours: ClockHours) {
  const clock = hours ?? languageHours(tag);
  const fmt = (ms: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(tag, withClock({ ...o, hour: "2-digit", minute: "2-digit", timeZone: zone }, clock)).format(ms);
  return `${fmt(at, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} – ${fmt(at + minutes * 60_000, {})} (${zone})`;
}
// The params a meeting notification keeps for that (strings, like all params).
export function meetingWhenParams(at: number, minutes: number, zone: string) {
  return { start: String(at), minutes: String(minutes), zone };
}
// The same back from the params; null for notifications from before.
export function meetingWhenOf(p: Record<string, string>): { at: number; minutes: number; zone: string } | null {
  const at = Number(p.start), minutes = Number(p.minutes);
  if (!p.start || !p.zone || !Number.isFinite(at) || !Number.isFinite(minutes)) return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: p.zone });
  } catch {
    return null;
  }
  return { at, minutes, zone: p.zone };
}
