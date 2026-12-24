// Reading scheduled meetings (#953, modules/scheduling/) – changes go through
// /api/command (scheduling.* actions). As the signed-in person (or API
// token); only full members of the workspace, and only meetings they
// organise, are invited to or moderate.
//
//   GET /api/scheduling/meetings?workspace=&from=&to=   the occurrences in
//                                    [from, to) (ms) and running polls
//   GET /api/scheduling/meeting?id=                      one meeting
//   GET /api/scheduling/waiting?id=                      its waiting room
//                                    (moderators)
//   GET /api/scheduling/freebusy?workspace=&users=a,b&from=&to=[&duration=&zone=&except=]
//                                    busy blocks per person (never titles)
//                                    and free times for everyone
//   GET /api/scheduling/status?user=                     whether that member
//                                    is in a running meeting now (presence)
//   GET /api/scheduling/appointments?workspace=          one's own booking page,
//                                    its types and upcoming bookings (#1655)
//   GET /api/scheduling/appointments?team=               a team's page, for who
//                                    manages it (#1656)
//   GET /api/scheduling/bookings?workspace=&from=&to=    bookings one has or
//                                    manages, with who booked (#1657)
//   GET /api/scheduling/settings                         one's own switch
//                                    "in finding a time"
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { listBookings } from "@/modules/appointments/bookings";
import { ownAppointments } from "@/modules/appointments/manage";
import { teamAppointments } from "@/modules/appointments/team";
import { withReadMemo } from "@/modules/platform/read-memo";
import { one } from "@/modules/platform/db";
import { fullMember, listMeetings, meetingStatusFor, meetingView, requireMeeting } from "@/modules/calls/meetings";
import { freeBusy } from "@/modules/scheduling/freebusy";
import { waitingGuests } from "@/modules/calls/guests";
import "@/modules/calls/call-context";
// A first workspace copies the starter content, workflow pages included (modules/platform/workflow-page-hooks.ts).
import "@/modules/workflows/store";

const noStore = { headers: { "Cache-Control": "no-store" } };
const uuid = z.uuid();
const ms = z.coerce.number().int();
type Context = { params: Promise<{ path: string[] }> };

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const { path } = await params;
    const url = new URL(req.url);
    const q = (name: string) => url.searchParams.get(name);
    const answer = await withReadMemo(async () => {
      switch (path.join("/")) {
        case "meetings":
          return await listMeetings(user, { workspaceId: q("workspace"), from: ms.parse(q("from")), to: ms.parse(q("to")) });
        case "meeting": {
          const { m } = await requireMeeting(user, q("id"));
          return await meetingView(user, m);
        }
        // The waiting room for moderators (the call screen's banner).
        case "waiting": {
          const { m } = await requireMeeting(user, q("id"), true);
          return { guests: await waitingGuests(m.id) };
        }
        case "freebusy":
          return await freeBusy(user, {
            workspaceId: q("workspace"),
            users: (q("users") ?? "").split(",").filter(Boolean),
            from: ms.parse(q("from")),
            to: ms.parse(q("to")),
            ...(!!q("duration") && { duration: ms.parse(q("duration")) }),
            ...(!!q("zone") && { timeZone: q("zone") }),
            ...(!!q("except") && { except: q("except") }),
          });
        case "status": {
          // Only about someone sharing a workspace with the asker.
          const target = uuid.parse(q("user"));
          const shared = await one<{ workspace_id: string }>("SELECT a.workspace_id FROM members a JOIN members b ON b.workspace_id=a.workspace_id WHERE a.user_id=? AND b.user_id=? LIMIT 1", user.id, target);
          if (!shared || !(await fullMember(user, shared.workspace_id))) throw new HttpError(404, "Nicht gefunden.");
          const status = await meetingStatusFor(target);
          return { status: status ? "meeting" : null, until: status?.until ?? null };
        }
        // One's own booking page, its types and upcoming bookings (#1655).
        case "appointments":
          // A team's, for who manages it (#1656).
          return q("team") ? await teamAppointments(user, q("team")) : await ownAppointments(user, q("workspace"));
        // Bookings of a time span, for the API (#1657).
        case "bookings":
          return await listBookings(user, { workspaceId: q("workspace"), from: q("from") ?? undefined, to: q("to") ?? undefined });
        case "settings":
          return { freebusyOff: !!(await one<{ freebusy_off: number }>("SELECT freebusy_off FROM users WHERE id=?", user.id))?.freebusy_off };
        default:
          throw new HttpError(404, "Nicht gefunden.");
      }
    });
    return Response.json(answer, noStore);
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
