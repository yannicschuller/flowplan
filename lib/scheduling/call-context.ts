// The call of a scheduled meeting (#953): the call context "meeting"
// (lib/calls/rights.ts). Its organiser, the members invited (who did not
// decline) and its moderators speak; nobody else of the workspace hears of
// it. Guests come through the guest link (lib/scheduling/guest-call.ts).
// The feature switches "scheduling" and "calls" both have to be on.
import { HttpError } from "../auth";
import { registerCallContext } from "../calls/rights";
import { registerCallReaders } from "../workspace-live";
import { requireModuleIn } from "../workspace-modules";
import type { Identity } from "../types";
import { meetingAccess, meetingRow, TEXTS } from "./meetings";

export async function meetingCallAccess(user: Identity, id: string) {
  const m = await meetingRow(id);
  const access = m ? await meetingAccess(user, m) : null;
  if (!m || !access || (!access.moderator && access.attendee?.response === "declined")) throw new HttpError(403, "Keine Berechtigung für dieses Meeting.");
  // Whole days have no call (#1901).
  if (m.all_day) throw new HttpError(403, TEXTS.allDayCall);
  await requireModuleIn("scheduling", m.workspace_id);
  // Its moderators moderate the call too (#954: mute all, breakout rooms, webinar).
  return { right: "speak" as const, workspaceId: m.workspace_id, title: m.title, moderate: access.moderator };
}
registerCallContext("meeting", meetingCallAccess);
registerCallReaders("meeting", async (user, ids) => {
  const out: string[] = [];
  for (const id of ids.slice(0, 100)) {
    const m = await meetingRow(id);
    if (m && (await meetingAccess(user, m))) out.push(id);
  }
  return out;
});
