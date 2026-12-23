// What the meeting rooms ask of the calls (modules/rooms/meeting-calls.ts):
// whether a booked meeting's call runs, and whether through the media server,
// which a display needs to join. Loaded by modules/api/data-steps.ts and
// modules/api/api.ts.
import { one } from "@/modules/platform/db";
import { registerMeetingCalls } from "@/modules/rooms/meeting-calls";
import { routeOfRow, usesMediaServer } from "./route";
import { runningCall } from "./store";

registerMeetingCalls(async (meetingId) => {
  const call = await runningCall({ kind: "meeting", id: meetingId });
  if (!call) return null;
  const row = await one<{ media_route: string | null }>("SELECT media_route FROM calls WHERE id=?", call.id);
  return { mediaServer: usesMediaServer(routeOfRow(row ?? {})) };
});
