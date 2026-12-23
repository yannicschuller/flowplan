// Meeting rooms (#1472, modules/rooms/).
//
//   GET  /api/rooms?workspace=            the rooms a workspace may book
//   POST /api/rooms/available             free or taken for an event's times
//                                         (reads only; a series' rule is an object)
//   GET  /api/rooms/day?workspace=&from=&to=   when each room is taken
//   GET  /api/rooms/booking?page=&row=    the room of a calendar's record
//   POST /api/rooms/booking               book, change or give back that room
//   POST /api/rooms/checkin               check in without a display
//   GET, POST /api/rooms/admin            Settings → Instance → Rooms
//   POST /api/rooms/calendar              a room's external calendar (administrators)
//
// A meeting's room is part of scheduling.create and scheduling.update
// (/api/command). Answers never say who has a room or what for.
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { adminRooms, changeRooms } from "@/modules/rooms/admin";
import { availability, listRooms, recordRoom, roomDay, setRecordRoom } from "@/modules/rooms/book";
import { checkIn } from "@/modules/calls/check-in";
import { changeRoomCalendar } from "@/modules/rooms/external";
import { RoomError } from "@/modules/rooms/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { headers: { "Cache-Control": "no-store" } };
type Context = { params: Promise<{ path?: string[] }> };
const ms = z.coerce.number().int();

function failure(e: unknown) {
  if (e instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400, ...noStore });
  if (!(e instanceof HttpError)) console.error(e);
  return Response.json(
    { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden.", ...(e instanceof RoomError ? { code: e.code } : {}) },
    { status: e instanceof HttpError ? e.status : serverError(e), ...noStore },
  );
}

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const q = new URL(req.url).searchParams;
    switch (((await params).path ?? []).join("/")) {
      case "":
        return Response.json(await listRooms(user, q.get("workspace")), noStore);
      case "day":
        return Response.json(await roomDay(user, { workspaceId: q.get("workspace"), from: ms.parse(q.get("from")), to: ms.parse(q.get("to")) }), noStore);
      case "booking":
        return Response.json(await recordRoom(user, { pageId: q.get("page"), rowId: q.get("row") }), noStore);
      case "admin":
        return Response.json(await adminRooms(user), noStore);
      default:
        throw new HttpError(404, "Nicht gefunden.");
    }
  } catch (e) {
    return failure(e);
  }
});

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    const path = ((await params).path ?? []).join("/");
    const body = await req.json().catch(() => ({}));
    if (path === "available") return Response.json(await availability(user, body), noStore);
    if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
    switch (path) {
      case "booking":
        return Response.json(await setRecordRoom(user, body), noStore);
      case "checkin":
        return Response.json(await checkIn(user, body), noStore);
      case "admin":
        return Response.json(await changeRooms(user, body), noStore);
      case "calendar":
        return Response.json(await changeRoomCalendar(user, body), noStore);
      default:
        throw new HttpError(404, "Nicht gefunden.");
    }
  } catch (e) {
    return failure(e);
  }
});
