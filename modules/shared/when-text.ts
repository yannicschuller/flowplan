import type { ClockHours } from "./clock-pref";
import { displayDateTime, displayTime } from "./display-date";

// When a scheduled meeting takes place (#953, #1276): "2026-12-17 09:00 –
// 09:30 (Europe/Berlin)", in the meeting's zone. Pure – the server's
// e-mails and notifications write it per reader, the inbox anew from the
// notification's params (start, minutes, zone). This fork shows dates as
// YYYY-MM-DD and times in 24 hours in every language, so `tag` and `hours`
// (upstream's reader language and clock) do not change the text.
export function meetingWhen(at: number, minutes: number, zone: string, _tag: string, _hours: ClockHours) {
  return `${displayDateTime(at, zone)} – ${displayTime(at + minutes * 60_000, zone)} (${zone})`;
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
