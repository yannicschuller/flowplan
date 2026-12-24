// Google Calendar, Microsoft 365 and CalDAV sync (modules/calendar/calendar-sync.ts),
// browser only: connecting an account (OAuth redirect and callback; CalDAV
// with server address, username and app password), the person's
// connections and mappings, the calendars of a connection, "Jetzt
// synchronisieren" and the test of a journal's iCal link
// (modules/journal/journal-extras.ts testIcsCalendar). Changing mappings goes through
// /api/command.
import { cookies } from "@/modules/platform/http-context";
import { httpRedirect } from "@/modules/platform/http-redirect";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { appUrl } from "@/modules/platform/app-url";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { requireModule } from "@/modules/feature-modules/instance-modules";
import { requestLocale } from "@/modules/auth/i18n-server";
import { translate } from "@/modules/i18n/i18n";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { desktopPage } from "@/modules/auth/desktop-sign-in";
import {
  calendarSyncStatus,
  connectCalDav,
  finishCalendarConnection,
  listExternalCalendars,
  providerSchema,
  startCalendarConnection,
  syncOwnMapping,
} from "@/modules/calendar/calendar-sync";
import { accountCalendars, calendarConnected } from "@/modules/appointments/calendars";
import { testIcsCalendar } from "@/modules/journal/journal-extras";

const FLOW_COOKIE = "flowplan_calendar_oauth";

// What the account is connected for: syncing, or a booking page's calendars
// (#1666) – then with the account that should allow more and the calendar
// bookings go to afterwards.
const intentInput = z
  .object({ for: z.enum(["sync", "busy", "enter"]).default("sync"), connection: z.uuid().optional(), calendar: z.string().max(2000).optional() })
  .transform(({ for: use, connection, calendar }) => ({ use, connection, calendar }));

async function browserUser() {
  const user = await requireUser();
  if (user.apiScope) throw new HttpError(403, "Kalender lassen sich nur im Browser verbinden.");
  return user;
}
function failure(cause: unknown) {
  // Missing or wrong fields, or a body that is not JSON: the sender's mistake.
  if (cause instanceof z.ZodError || cause instanceof SyntaxError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
  const status = cause instanceof HttpError ? cause.status : serverError(cause);
  if (status === 500) console.error("Calendar sync route", cause);
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Fehler" }, { status });
}

export const GET = withRequestLocale(async (req: Request, { params }: { params: Promise<{ path: string[] }> }) => {
  const { path } = await params;
  const url = new URL(req.url);
  // The OAuth steps answer with pages, not JSON.
  if ((path[0] === "connect" || path[0] === "callback") && path.length === 2) {
    const locale = await requestLocale(),
      say = translate(locale);
    try {
      const provider = providerSchema.parse(path[1]);
      const user = await browserUser();
      await requireModule("calendar");
      const jar = await cookies();
      if (path[0] === "connect") {
        const { url: target, flow } = await startCalendarConnection(user, provider, intentInput.parse(Object.fromEntries(url.searchParams)));
        jar.set(FLOW_COOKIE, flow, {
          httpOnly: true,
          secure: appUrl().startsWith("https:"),
          // The provider sends the person back with a top-level GET.
          sameSite: "lax",
          path: "/api/calendar-sync",
          maxAge: 600,
        });
        return httpRedirect(target);
      }
      const flow = jar.get(FLOW_COOKIE)?.value;
      jar.delete({ name: FLOW_COOKIE, path: "/api/calendar-sync" });
      let back = "/#settings";
      await finishCalendarConnection(user, provider, flow, url.searchParams, async (connectionId, intent) => {
        if (intent.use === "sync") return;
        back = "/#settings/appointments";
        await calendarConnected(user, connectionId, intent);
      });
      return httpRedirect(new URL(back, appUrl()));
    } catch (error) {
      if (!(error instanceof HttpError) && !(error instanceof z.ZodError)) console.error("Calendar connection", error);
      const text = error instanceof HttpError ? localizedMessage(error.message, locale) : say("Die Kalenderverbindung ist fehlgeschlagen.", "Connecting the calendar failed.");
      return desktopPage(locale, {
        title: say("Kalender nicht verbunden", "Calendar not connected"),
        text,
        body: `<a class="button" href="/#settings">${say("Zurück zu K-Note", "Back to K-Note")}</a>`,
      });
    }
  }
  try {
    const user = await browserUser();
    if (path.length === 1 && path[0] === "status") {
      const page = url.searchParams.get("page");
      return Response.json(await calendarSyncStatus(user, page ? z.uuid().parse(page) : null), { headers: { "Cache-Control": "no-store" } });
    }
    if (path.length === 1 && path[0] === "calendars")
      return Response.json({ calendars: await listExternalCalendars(user, url.searchParams.get("connection")) }, { headers: { "Cache-Control": "no-store" } });
    // For the booking page (#1666): every calendar of an account, also those only read.
    if (path.length === 1 && path[0] === "account")
      return Response.json({ calendars: await accountCalendars(user, url.searchParams.get("connection")) }, { headers: { "Cache-Control": "no-store" } });
    throw new HttpError(404, "Nicht gefunden.");
  } catch (error) {
    return failure(error);
  }
});

export const POST = withRequestLocale(async (req: Request, { params }: { params: Promise<{ path: string[] }> }) => {
  const { path } = await params;
  try {
    await checkOrigin(req);
    const user = await browserUser();
    // Calendar sync switched off for the instance (#836).
    await requireModule("calendar");
    if (path.length === 1 && path[0] === "run") return Response.json(await syncOwnMapping(user, await req.json()));
    // The password goes no further than the sealed connection (never into logs or answers).
    if (path.length === 1 && path[0] === "caldav") return Response.json(await connectCalDav(user, await req.json()));
    // "Verbindung testen" of an iCal link ("Kalender verbinden"): loads it once, stores nothing.
    if (path.length === 1 && path[0] === "ics-test") return Response.json(await testIcsCalendar(user, await req.json()));
    throw new HttpError(404, "Nicht gefunden.");
  } catch (error) {
    return failure(error);
  }
});
