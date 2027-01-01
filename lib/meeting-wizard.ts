import type { Recurrence } from "./recurrence";

// "Meeting planen" as steps (components/scheduling/meeting-wizard.tsx): what
// the wizard holds before anything is made, its defaults, what is still
// missing and the one command that creates it all – scheduling.create
// (lib/scheduling/meetings.ts) makes the meeting, its agenda and minutes
// page, the record in a calendar view and the guest link in one
// transaction; the invitations go out after the commit. Pure, no server
// imports: the tests check it, the wizard uses it.

export type MeetingKind = "time" | "poll";
export type MeetingInvitee = { email: string; name?: string };
export type MeetingDraft = {
  kind: MeetingKind;
  title: string;
  // Local time in `zone` ("2026-12-10T10:00"): the start of a fixed
  // meeting; for a poll only where its proposals start.
  start: string;
  duration: number;
  // The whole day of `start` (#1901; fixed meetings only): start and duration
  // keep the time for when it is switched off again.
  allDay: boolean;
  zone: string;
  // Repeat (fixed meetings only): no frequency means once.
  freq: Recurrence["freq"] | "";
  interval: number;
  until: string;
  count: number | "";
  // A poll's proposed times (local, in `zone`).
  slots: string[];
  members: string[];
  emails: MeetingInvitee[];
  guestLink: boolean;
  // Where the agenda and minutes page goes; "": none.
  spaceId: string;
  agenda: string;
  // Minutes before; 0: no reminder. A whole day has its own (ALL_DAY_REMIND),
  // so that switching "All day" on and off loses neither.
  remind: number;
  dayRemind: number;
  // A meeting room for its times (#1472); `partly`: only where it is free.
  room: { id: string; name: string; show: boolean; notes: boolean; partly: boolean } | null;
};

// The server's limits (lib/scheduling/meetings.ts LIMITS, tests compare).
export const MEETING_LIMITS = { members: 100, emails: 50, slots: 20, title: 200, agenda: 5000 } as const;
export const DEFAULT_DURATION = 30;
export const DEFAULT_REMIND = 10;
export const REMIND_CHOICES = [0, 5, 10, 15, 30, 60] as const;
// The reminder of a whole day (#1994), as minutes before its midnight like the
// others: the morning of the day at 9:00 or the evening before at 18:00. Always
// that time of day where the person is, also when the clocks change
// (lib/scheduling/reminders.ts).
export const ALL_DAY_REMIND = { morning: -9 * 60, evening: 6 * 60 } as const;
export const ALL_DAY_REMIND_CHOICES = [0, ALL_DAY_REMIND.morning, ALL_DAY_REMIND.evening] as const;
// A new poll proposes this many times.
export const DEFAULT_PROPOSALS = 3;
const DAY_MIN = 24 * 60;

const two = (n: number) => String(n).padStart(2, "0");
export const minutesOf = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};
export const clock = (minutes: number) => `${two(Math.floor(minutes / 60) % 24)}:${two(minutes % 60)}`;

// The calendar day `n` days after the local time's day, same clock time.
export function addDays(local: string, n: number) {
  const [y, m, d] = local.slice(0, 10).split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d + n));
  return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}${local.slice(10)}`;
}
const weekend = (local: string) => {
  const [y, m, d] = local.slice(0, 10).split("-").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 || day === 6;
};
// The proposals of a new poll: the start's clock time on the next working
// days after its day.
export function defaultProposals(start: string, count = DEFAULT_PROPOSALS) {
  const out: string[] = [];
  for (let n = 1; out.length < count && n < 30; n++) {
    const next = addDays(start, n);
    if (!weekend(next)) out.push(next);
  }
  return out;
}

// What the wizard starts with: the next half hour (or the time it was
// opened for), half an hour long, the browser's zone, nobody invited yet,
// the agenda page in the first space one may add pages to, a reminder ten
// minutes before – exactly what the quick path creates.
export function defaultMeetingDraft(o: { start: string; zone: string; spaceId?: string; kind?: MeetingKind; title?: string; allDay?: boolean }): MeetingDraft {
  return {
    kind: o.kind ?? "time",
    title: o.title ?? "",
    start: o.start,
    duration: DEFAULT_DURATION,
    allDay: !!o.allDay,
    zone: o.zone,
    freq: "",
    interval: 1,
    until: "",
    count: "",
    slots: defaultProposals(o.start),
    members: [],
    emails: [],
    guestLink: false,
    // A whole day is mostly just that: no page unless one is chosen.
    spaceId: o.allDay ? "" : (o.spaceId ?? ""),
    agenda: "",
    remind: DEFAULT_REMIND,
    dayRemind: 0,
    room: null,
  };
}

// The end of a fixed meeting as a clock time, and whether it is on the
// next day; and the length from an end typed in (an end before the start
// is on the next day).
export function endOf(draft: Pick<MeetingDraft, "start" | "duration">) {
  const from = minutesOf(draft.start.slice(11, 16));
  return { end: clock((from + draft.duration) % DAY_MIN), nextDay: from + draft.duration >= DAY_MIN };
}
export function durationTo(start: string, end: string) {
  const length = (minutesOf(end) - minutesOf(start.slice(11, 16)) + DAY_MIN) % DAY_MIN;
  return length || DAY_MIN;
}

// Whether it is a whole-day meeting: a poll votes on times.
export const isAllDay = (draft: Pick<MeetingDraft, "kind" | "allDay">) => draft.kind === "time" && draft.allDay;
export const dayStart = (start: string) => `${start.slice(0, 10)}T00:00`;

export function meetingRule(draft: MeetingDraft): Recurrence | null {
  if (draft.kind !== "time" || !draft.freq) return null;
  return {
    freq: draft.freq,
    interval: Math.max(1, Math.min(99, Math.round(draft.interval) || 1)),
    ...(draft.until ? { until: draft.until } : {}),
    ...(draft.count && !draft.until ? { count: Math.max(2, Math.min(1000, Number(draft.count))) } : {}),
  };
}

const LOCAL = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/;
// Each proposal once, in order, only complete ones.
export const pollSlots = (slots: readonly string[]) => [...new Set(slots.filter((s) => LOCAL.test(s)))].sort();

export type MeetingProblem = "title" | "start" | "duration" | "slots" | "until";
// What still keeps the wizard from creating, with the step it belongs to
// (0 "Was", 1 "Wann"); editing a meeting checks the same.
export function meetingProblems(draft: Pick<MeetingDraft, "kind" | "title" | "start" | "duration" | "allDay" | "freq" | "until" | "slots">): { problem: MeetingProblem; step: number }[] {
  const out: { problem: MeetingProblem; step: number }[] = [];
  if (!draft.title.trim()) out.push({ problem: "title", step: 0 });
  if (isAllDay(draft)) {
    // Its length is the day.
  } else if (!Number.isInteger(draft.duration) || draft.duration < 5 || draft.duration > DAY_MIN) out.push({ problem: "duration", step: 1 });
  if (draft.kind === "poll") {
    if (pollSlots(draft.slots).length < 2) out.push({ problem: "slots", step: 1 });
  } else {
    if (!LOCAL.test(draft.start)) out.push({ problem: "start", step: 1 });
    if (draft.freq && draft.until && draft.until < draft.start.slice(0, 10)) out.push({ problem: "until", step: 1 });
  }
  return out;
}

// The body of scheduling.create.
export type MeetingCreate = {
  action: "scheduling.create";
  workspaceId: string;
  title: string;
  agenda: string;
  timeZone: string;
  duration: number;
  start: string;
  allDay?: true;
  poll?: string[];
  rule?: Recurrence;
  members: string[];
  emails: MeetingInvitee[];
  remindMin: number;
  spaceId: string | null;
  calendar?: { pageId: string; viewId: string };
  guestLink?: true;
  room?: { id: string; show: boolean; notes: boolean; skipTaken?: true };
};
export function meetingPayload(draft: MeetingDraft, o: { workspaceId: string; calendar?: { pageId: string; viewId: string } | null; guestLinks: boolean; mail: boolean }): MeetingCreate {
  const poll = draft.kind === "poll" ? pollSlots(draft.slots).slice(0, MEETING_LIMITS.slots) : null;
  const rule = meetingRule(draft);
  const allDay = isAllDay(draft);
  return {
    action: "scheduling.create" as const,
    workspaceId: o.workspaceId,
    title: draft.title.trim().slice(0, MEETING_LIMITS.title),
    agenda: draft.agenda.slice(0, MEETING_LIMITS.agenda),
    timeZone: draft.zone,
    duration: allDay ? DAY_MIN : draft.duration,
    start: poll ? poll[0] : allDay ? dayStart(draft.start) : draft.start,
    ...(allDay ? { allDay: true as const } : {}),
    ...(poll ? { poll } : rule ? { rule } : {}),
    members: [...new Set(draft.members)].slice(0, MEETING_LIMITS.members),
    // Addresses only where the instance sends mail.
    emails: o.mail ? draft.emails.slice(0, MEETING_LIMITS.emails) : [],
    remindMin: allDay ? draft.dayRemind : draft.remind,
    spaceId: draft.spaceId || null,
    ...(o.calendar ? { calendar: o.calendar } : {}),
    ...(draft.guestLink && o.guestLinks && !allDay ? { guestLink: true as const } : {}),
    ...(draft.room && !poll ? { room: { id: draft.room.id, show: draft.room.show, notes: draft.room.notes, ...(draft.room.partly ? { skipTaken: true as const } : {}) } } : {}),
  };
}
