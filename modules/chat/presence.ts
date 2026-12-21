// "Im Meeting" in the chat's presence (#953, modules/chat/chat-presence.ts): the
// members of a workspace in a running occurrence of a meeting of that
// workspace they organise or accepted (meetingStatusFor's rule). Only that
// a person is in a meeting reaches others – never which one. With it the
// automatic state from calendars (modules/scheduling/calendar-status.ts): in a
// meeting or busy until, out of office until – for who shares busy times.
// Scheduling sits beside the chat and imports it, so it registers its
// calendar statuses here (registerCalendarStatuses, at the end of
// modules/scheduling/calendar-status.ts, which modules/api/api.ts and
// modules/api/data-steps.ts load: every entry point does before the
// database is opened). Asking with nothing registered throws, never shows
// nobody as away in silence. On globalThis because bundles may hold this
// module more than once.
import { all } from "@/modules/platform/db";
import { timeOf, type MeetingRow } from "@/modules/calls/meeting-read";
import { occurrenceStarts } from "@/modules/shared/time";

// What the calendar knows of a person (presenceStates): in a meeting of
// this workspace (`meeting`), and the automatic state from their
// calendars (`auto`).
export type AutoState = { kind: "meeting" | "out"; until: number };
export type SourceState = { meeting?: boolean; auto?: AutoState };

export type CalendarStatuses = (workspaceId: string, userIds: string[], now: number) => Promise<Map<string, AutoState>>;
const holder: typeof globalThis & { flowplanCalendarStatuses?: { statuses: CalendarStatuses } } = globalThis;
export function registerCalendarStatuses(statuses: CalendarStatuses): void {
  holder.flowplanCalendarStatuses = { statuses };
}
// The error of a missing registration, recognised by its code (not by
// `instanceof`: a bundle may hold another copy of this class).
export const CALENDAR_STATUSES_NOT_REGISTERED = "CALENDAR_STATUSES_NOT_REGISTERED";
export class CalendarStatusesNotRegisteredError extends Error {
  readonly code = CALENDAR_STATUSES_NOT_REGISTERED;
  constructor() {
    super('The calendar statuses of the chat\'s presence are not registered: import "@/modules/scheduling/calendar-status" (or "@/modules/api/data-steps") before presence is read (modules/chat/presence.ts).');
    this.name = "CalendarStatusesNotRegisteredError";
  }
}
function calendarStatuses(): CalendarStatuses {
  const registered = holder.flowplanCalendarStatuses;
  if (!registered) throw new CalendarStatusesNotRegisteredError();
  return registered.statuses;
}

export async function inMeetingNow(workspaceId: string, userIds: string[], now = Date.now()) {
  const wanted = new Set(userIds);
  const out = new Set<string>();
  if (!wanted.size) return out;
  const rows = await all<MeetingRow>(
    "SELECT * FROM sched_meetings WHERE workspace_id=? AND status='scheduled' AND starts_at<=? AND (ends_at IS NULL OR ends_at>?) LIMIT 1000",
    workspaceId,
    now,
    now,
  );
  for (const m of rows) {
    if (!occurrenceStarts(timeOf(m), now, now + 1, 1).length) continue;
    if (m.organizer_id && wanted.has(m.organizer_id)) out.add(m.organizer_id);
    for (const a of await all<{ user_id: string }>("SELECT user_id FROM sched_attendees WHERE meeting_id=? AND user_id IS NOT NULL AND response IN ('accepted','tentative')", m.id))
      if (wanted.has(a.user_id)) out.add(a.user_id);
  }
  return out;
}

export async function presenceStates(workspaceId: string, userIds: string[], now = Date.now()) {
  const statuses = calendarStatuses();
  const out = new Map<string, SourceState>();
  for (const id of await inMeetingNow(workspaceId, userIds, now)) out.set(id, { meeting: true });
  for (const [id, auto] of await statuses(workspaceId, userIds, now)) out.set(id, { ...out.get(id), auto });
  return out;
}
