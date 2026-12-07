// "Im Meeting" in the chat's presence (#953, lib/chat-presence.ts): the
// members of a workspace in a running occurrence of a meeting of that
// workspace they organise or accepted (meetingStatusFor's rule). Only that
// a person is in a meeting reaches others – never which one.
import { all } from "../db";
import { registerStatusSource } from "../chat-presence";
import { timeOf, type MeetingRow } from "./meetings";
import { occurrenceStarts } from "./time";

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
registerStatusSource((workspaceId, userIds, now) => inMeetingNow(workspaceId, userIds, now));
