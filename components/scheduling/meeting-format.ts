// Small helpers of the meetings' interface (#953): times in a zone, the
// zones to choose from, the address of a meeting. No server imports.
import type { Recurrence } from "@/lib/recurrence";
import type { CalendarQuestion, PlaceKind } from "@/lib/appointments/shared";
import type { BookingTeam } from "@/lib/scheduling/meetings";
import { clockOptions } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import { ALL_DAY_REMIND, type MeetingProblem } from "@/lib/meeting-wizard";
import type { EventRoom } from "@/lib/rooms/types";

export type MeetingResponse = "needs" | "accepted" | "declined" | "tentative";
export type MeetingListItem = { id: string; title: string; start: number; end: number; timeZone: string; status: "scheduled" | "poll"; series: boolean; response: MeetingResponse | null; organizer: boolean; people: number; call: boolean; callRunning: boolean; allDay?: true; day?: string; calendar?: { pageId: string; rowId: string } };
export type MeetingDetail = {
  id: string;
  workspaceId: string;
  spaceId: string | null;
  title: string;
  agenda: string;
  start: string;
  timeZone: string;
  duration: number;
  // A whole day (#1901): no call.
  allDay?: boolean;
  rule: Recurrence | null;
  startsAt: number;
  endsAt: number | null;
  status: "scheduled" | "poll";
  organizer: { id: string; name: string } | null;
  attendees: { id: string; userId: string | null; name: string; email?: string; response: MeetingResponse; external: boolean }[];
  me: { organizer: boolean; moderator: boolean; attendee: string | null; response: MeetingResponse | null };
  pageId: string | null;
  calendar: { pageId: string; rowId: string } | null;
  next: number | null;
  running: boolean;
  // Its call runs now (#1126), also past the planned end.
  callRunning?: boolean;
  remindMin: number;
  link: string;
  calls: boolean;
  guestLinks: boolean;
  guest: { url: string; share: string | null } | null;
  poll: { id: string; start: string; startsAt: number; yes: number; maybe: number; no: number; mine: string | null }[] | null;
  waiting: { id: string; name: string; since: number; state: string }[];
  // Its meeting room (#1472).
  room?: EventRoom | null;
  // Booked on a booking page (#1655): for the member it was booked with.
  booking?: { type: string; place: { kind: PlaceKind; value: string }; name: string; email: string; timeZone: string; answers: { label: string; value: string }[]; reason: string; id: string; question: CalendarQuestion | null; team?: BookingTeam } | null;
};

export const MEETING_HASH = /^#?meetings?(?:\/([0-9a-f-]{36}))?$/i;
export const parseMeetingHash = (hash: string) => {
  const m = MEETING_HASH.exec(hash);
  return m ? { id: m[1] ?? null } : null;
};
export const meetingHash = (id?: string | null) => (id ? `#meeting/${id}` : "#meetings");
// "#meeting/<id>?join=1" (the desktop app 1.5.0's notifications and its
// meeting links): the meeting, and its call joined as with "Beitreten".
// The id in lower case, or null.
const MEETING_JOIN_HASH = /^#?meetings?\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\?join=1$/i;
export const parseMeetingJoinHash = (hash: string) => MEETING_JOIN_HASH.exec(hash)?.[1]?.toLowerCase() ?? null;

export function browserZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}
export function timeZones(): string[] {
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone");
    if (list?.length) return list.includes("UTC") ? list : ["UTC", ...list];
  } catch {}
  return ["UTC", "Europe/Berlin", "Europe/London", "Europe/Paris", "America/New_York", "America/Los_Angeles", "Asia/Shanghai", "Asia/Tokyo"];
}
// "2026-12-10T10:00" of an instant in a zone (for <input type=datetime-local>).
export function localOf(ms: number, zone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(ms)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
// The instant of "2026-12-10T10:00" in a zone (NaN when it is no time):
// the zone's offset at that moment, corrected once for a change between.
export function zonedMs(local: string, zone: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m) return NaN;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const asUtc = (ms: number) => {
    const [y, mo, d, h, mi] = localOf(ms, zone).split(/[-T:]/).map(Number);
    return Date.UTC(y, mo - 1, d, h, mi);
  };
  try {
    const first = wall - (asUtc(wall) - wall);
    return wall - (asUtc(first) - first);
  } catch {
    return NaN;
  }
}
// The next full or half hour, at least 30 minutes ahead.
export function nextHalfHour(now = Date.now()) {
  const d = new Date(now + 30 * 60_000);
  d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  return d.getTime();
}
export function formatWhen(ms: number, minutes: number, zone: string, tag: string) {
  const day = new Intl.DateTimeFormat(tag, clockOptions({ dateStyle: "medium", timeStyle: "short", timeZone: zone })).format(ms);
  const end = new Intl.DateTimeFormat(tag, clockOptions({ timeStyle: "short", timeZone: zone })).format(ms + minutes * 60_000);
  return `${day} – ${end}`;
}
// A whole-day meeting: its day in its own zone, the same for everyone.
export const formatWholeDay = (ms: number, zone: string, tag: string) => new Intl.DateTimeFormat(tag, { weekday: "short", day: "numeric", month: "long", year: "numeric", timeZone: zone }).format(ms);
// One moment: "22. Dez. 2026, 14:05".
export const formatMoment = (ms: number, tag: string, zone?: string) => new Intl.DateTimeFormat(tag, clockOptions({ dateStyle: "medium", timeStyle: "short", ...(zone ? { timeZone: zone } : {}) })).format(ms);
export const formatDay = (ms: number, tag: string) => new Intl.DateTimeFormat(tag, { weekday: "long", day: "numeric", month: "long" }).format(ms);
export const formatTime = (ms: number, tag: string) => new Intl.DateTimeFormat(tag, clockOptions({ timeStyle: "short" })).format(ms);
// What still keeps a meeting from being planned or saved, in words.
export function meetingProblemText(t: (de: string, en: string) => string, p: MeetingProblem) {
  return {
    title: t("Gib dem Meeting einen Titel.", "Give the meeting a title."),
    start: t("Wähle Tag und Uhrzeit.", "Choose the day and time."),
    duration: t("Ein Meeting dauert 5 Minuten bis 24 Stunden.", "A meeting lasts 5 minutes to 24 hours."),
    slots: t("Schlag mindestens zwei Zeiten vor.", "Propose at least two times."),
    until: t("Das Ende der Wiederholung liegt vor dem ersten Termin.", "The repeat ends before the first meeting."),
  }[p];
}
// The reminder's choices in words; those of a whole day (#1994) name the time
// of day, in the person's clock.
export function remindText(t: (de: string, en: string) => string, n: number, allDay = false) {
  if (!n) return t("Keine", "None");
  if (!allDay) return t(`${n} Minuten vorher`, `${n} minutes before`);
  const time = formatTime(new Date(2026, 0, 1, n === ALL_DAY_REMIND.morning ? 9 : 18).getTime(), LOCALE_TAG);
  return n === ALL_DAY_REMIND.morning ? t(`Am Morgen des Tages, ${time}`, `On the morning of the day, ${time}`) : t(`Am Abend davor, ${time}`, `The evening before, ${time}`);
}
