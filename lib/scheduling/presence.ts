// "Im Meeting" in the chat's presence (#953, lib/chat-presence.ts): the
// members of a workspace in a running occurrence of a meeting of that
// workspace they organise or accepted (meetingStatusFor's rule); a whole-day
// one says nothing about now. Only that
// a person is in a meeting reaches others – never which one. With it the
// automatic state from calendars (lib/scheduling/calendar-status.ts): in a
// meeting or busy until, out of office until – for who shares busy times.
import { all } from "../db";
import { registerStatusSource, type SourceState } from "../chat-presence";
import { calendarStatuses } from "./calendar-status";
import { timeOf, type MeetingRow } from "./meetings";
import { occurrenceStarts } from "./time";

export async function inMeetingNow(workspaceId: string, userIds: string[], now = Date.now()) {
  const wanted = new Set(userIds);
  const out = new Set<string>();
  if (!wanted.size) return out;
  const rows = await all<MeetingRow>(
    "SELECT * FROM sched_meetings WHERE workspace_id=? AND status='scheduled' AND all_day=0 AND starts_at<=? AND (ends_at IS NULL OR ends_at>?) LIMIT 1000",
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
  const out = new Map<string, SourceState>();
  for (const id of await inMeetingNow(workspaceId, userIds, now)) out.set(id, { meeting: true });
  for (const [id, auto] of await calendarStatuses(workspaceId, userIds, now)) out.set(id, { ...out.get(id), auto });
  return out;
}
registerStatusSource((workspaceId, userIds, now) => presenceStates(workspaceId, userIds, now));
