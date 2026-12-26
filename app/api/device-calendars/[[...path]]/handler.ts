// Device calendars (modules/calendar/device-calendars.ts): the apps for iPhone, iPad and
// Android and the Mac desktop app bring the calendars on the device into
// Flowplan, read-only.
// POST   /api/device-calendars/sync    { workspaceId, source, range, events, restart? }
// GET    /api/device-calendars         the person's links
// DELETE /api/device-calendars         { deviceId, calendarId }: disconnect (the database stays)
// POST   /api/device-calendars/unlink  the same, for the browser's settings
// POST   /api/device-calendars/color   { deviceId, calendarId, color: "#rrggbb" | null }
// POST   /api/device-calendars/merge   { deviceId, calendarId, into: { deviceId, calendarId } }
// Signed in with the app's device token (Bearer fpd_…), a personal API
// token with write access (Bearer fp_…) or the browser session (the
// desktop app's web view).
import { serverError } from "@/modules/platform/request-context";
import { errorMessage } from "@/modules/platform/error-message";
import { ZodError } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { localeOfRequest, withRequestLocale } from "@/modules/platform/content-locale";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { withDevice } from "@/modules/mobile/mobile-device-route";
import { writerOf } from "@/modules/mobile/mobile-widgets";
import { readTextLimited } from "@/modules/platform/request-body";
import { DEVICE_CALENDAR_MAX_BODY, colorInput, deviceCalendarLinks, limitDeviceCalendars, mergeDeviceCalendars, mergeInput, setDeviceCalendarColor, syncDeviceCalendar, syncInput, unlinkDeviceCalendar, unlinkInput } from "@/modules/calendar/device-calendars";
import type { Identity } from "@/modules/shared/types";

const headers = { "Cache-Control": "no-store" };

const deviceToken = (req: Request) => /^Bearer\s+fpd_/.test(req.headers.get("authorization") || "");
async function json(req: Request, limit = 4_000) {
  const text = await readTextLimited(req, limit);
  const value: unknown = JSON.parse(text || "{}");
  return value;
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
      const message = status === 500 ? "Fehler" : e instanceof ZodError || e instanceof SyntaxError ? "Ungültige Anfrage." : (errorMessage(e) ?? "Fehler");
      return Response.json({ error: localizedMessage(message, localeOfRequest(request)) }, { status, headers });
    }
  })(req);
}
const pathOf = async (params: Promise<{ path?: string[] }>) => ((await params).path || []).join("/");

export async function GET(req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const path = await pathOf(params);
  return withPerson(req, async (user) => {
    if (path !== "") throw new HttpError(404, "Nicht gefunden.");
    return Response.json(await deviceCalendarLinks(user), { headers });
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const path = await pathOf(params);
  return withPerson(req, async (user) => {
    if (path === "sync") {
      limitDeviceCalendars(user);
      return Response.json(await syncDeviceCalendar(user, syncInput.parse(await json(req, DEVICE_CALENDAR_MAX_BODY))), { headers });
    }
    if (path === "color") {
      limitDeviceCalendars(user);
      return Response.json(await setDeviceCalendarColor(user, colorInput.parse(await json(req))), { headers });
    }
    if (path === "merge") {
      limitDeviceCalendars(user);
      return Response.json(await mergeDeviceCalendars(user, mergeInput.parse(await json(req))), { headers });
    }
    if (path === "unlink") return Response.json(await unlinkDeviceCalendar(user, unlinkInput.parse(await json(req))), { headers });
    throw new HttpError(404, "Nicht gefunden.");
  });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const path = await pathOf(params);
  return withPerson(req, async (user) => {
    if (path !== "") throw new HttpError(404, "Nicht gefunden.");
    return Response.json(await unlinkDeviceCalendar(user, unlinkInput.parse(await json(req))), { headers });
  });
}
