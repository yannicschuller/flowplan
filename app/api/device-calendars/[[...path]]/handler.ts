// Device calendars (lib/device-calendars.ts): the apps for iPhone, iPad and
// Android and the Mac desktop app bring the calendars on the device into
// Flowplan, read-only.
// POST   /api/device-calendars/sync    { workspaceId, source, range, events, restart?, spaceId? }
// GET    /api/device-calendars         the person's links
// GET    /api/device-calendars/spaces  ?workspaceId=…: where a new database can go
// DELETE /api/device-calendars         { deviceId, calendarId }: disconnect (the database stays)
// POST   /api/device-calendars/unlink  the same, for the browser's settings
// POST   /api/device-calendars/color   { deviceId, calendarId, color: "#rrggbb" | null }
// Signed in with the app's device token (Bearer fpd_…), a personal API
// token with write access (Bearer fp_…) or the browser session (the
// desktop app's web view).
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { ZodError, z } from "zod";
import { HttpError, checkOrigin, requireUser } from "@/lib/auth";
import { localeOfRequest, withRequestLocale } from "@/lib/content-locale";
import { localizedMessage } from "@/lib/i18n-errors";
import { withDevice } from "@/lib/mobile-device-route";
import { writerOf } from "@/lib/mobile-widgets";
import { readTextLimited } from "@/lib/request-body";
import { DEVICE_CALENDAR_MAX_BODY, deviceCalendarLinks, deviceCalendarSpaces, limitDeviceCalendars, mergeDeviceCalendars, setDeviceCalendarColor, syncDeviceCalendar, unlinkDeviceCalendar } from "@/lib/device-calendars";
import type { Identity } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

const deviceToken = (req: Request) => /^Bearer\s+fpd_/.test(req.headers.get("authorization") || "");
async function json(req: Request, limit = 4_000) {
  const text = await readTextLimited(req, limit);
  return JSON.parse(text || "{}") as unknown;
}

// The person: the device token's (as a writer: it reads only elsewhere),
// else the session's or the API token's.
async function withPerson(req: Request, handle: (user: Identity) => Promise<Response>) {
  if (deviceToken(req)) return withDevice(req, async (user) => await handle(writerOf(user)));
  return await withRequestLocale(async (request: Request) => {
    try {
      const user = await requireUser();
      if (request.method !== "GET") await checkOrigin(request);
      return await handle(user);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : e instanceof ZodError || e instanceof SyntaxError ? 400 : serverError(e);
      if (status === 500) console.error("Device calendars", e);
      const message = status === 500 ? "Fehler" : e instanceof ZodError || e instanceof SyntaxError ? "Ungültige Anfrage." : (e as Error).message;
      return NextResponse.json({ error: localizedMessage(message, localeOfRequest(request)) }, { status, headers });
    }
  })(req);
}
const pathOf = async (params: Promise<{ path?: string[] }>) => ((await params).path || []).join("/");

export async function GET(req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const path = await pathOf(params);
  return withPerson(req, async (user) => {
    if (path === "spaces") {
      const workspaceId = z.uuid().parse(new URL(req.url).searchParams.get("workspaceId"));
      return NextResponse.json({ spaces: await deviceCalendarSpaces(user, workspaceId) }, { headers });
    }
    if (path !== "") throw new HttpError(404, "Nicht gefunden.");
    return NextResponse.json(await deviceCalendarLinks(user), { headers });
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const path = await pathOf(params);
  return withPerson(req, async (user) => {
    if (path === "sync") {
      limitDeviceCalendars(user);
      return NextResponse.json(await syncDeviceCalendar(user, await json(req, DEVICE_CALENDAR_MAX_BODY)), { headers });
    }
    if (path === "color") {
      limitDeviceCalendars(user);
      return NextResponse.json(await setDeviceCalendarColor(user, await json(req)), { headers });
    }
    if (path === "merge") {
      limitDeviceCalendars(user);
      return NextResponse.json(await mergeDeviceCalendars(user, await json(req)), { headers });
    }
    if (path === "unlink") return NextResponse.json(await unlinkDeviceCalendar(user, await json(req)), { headers });
    throw new HttpError(404, "Nicht gefunden.");
  });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const path = await pathOf(params);
  return withPerson(req, async (user) => {
    if (path !== "") throw new HttpError(404, "Nicht gefunden.");
    return NextResponse.json(await unlinkDeviceCalendar(user, await json(req)), { headers });
  });
}
