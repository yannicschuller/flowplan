// Google Calendar, Microsoft 365 and CalDAV sync (lib/calendar-sync.ts),
// browser only: connecting an account (OAuth redirect and callback; CalDAV
// with server address, username and app password), the person's
// connections and mappings, the calendars of a connection, "Jetzt
// synchronisieren" and the test of a journal's iCal link
// (lib/journal-extras.ts testIcsCalendar). Changing mappings goes through
// /api/command.
import { serverError } from "@/lib/request-context";
import { after, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { HttpError, appUrl, checkOrigin, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { requireModule } from "@/lib/instance-modules";
import { requestLocale } from "@/lib/i18n-server";
import { translate } from "@/lib/i18n";
import { localizedMessage } from "@/lib/i18n-errors";
import { desktopPage } from "@/lib/desktop-sign-in";
import {
  calendarSyncStatus,
  connectCalDav,
  finishCalendarConnection,
  listExternalCalendars,
  providerSchema,
  startCalendarConnection,
  startOwnSync,
} from "@/lib/calendar-sync";
import { accountCalendars, calendarConnected } from "@/lib/appointments/calendars";
import { icalSubscriptions, testIcalCalendar } from "@/lib/ical-calendars";
import { testIcsCalendar } from "@/lib/journal-extras";

export const dynamic = "force-dynamic";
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
function failure(error: unknown) {
  // Missing or wrong fields, or a body that is not JSON: the sender's mistake.
  if (error instanceof z.ZodError || error instanceof SyntaxError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
  const status = error instanceof HttpError ? error.status : serverError(error);
  if (status === 500) console.error("Calendar sync route", error);
  return NextResponse.json({ error: error instanceof HttpError ? error.message : "Fehler" }, { status });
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
        return NextResponse.redirect(target);
      }
      const flow = jar.get(FLOW_COOKIE)?.value;
      jar.delete(FLOW_COOKIE);
      let back = "/#settings";
      await finishCalendarConnection(user, provider, flow, url.searchParams, async (connectionId, intent) => {
        if (intent.use === "sync") return;
        back = "/#settings/appointments";
        await calendarConnected(user, connectionId, intent);
      });
      return NextResponse.redirect(new URL(back, appUrl()));
    } catch (error) {
      if (!(error instanceof HttpError) && !(error instanceof z.ZodError)) console.error("Calendar connection", error);
      const text = error instanceof HttpError ? localizedMessage(error.message, locale) : say("Die Kalenderverbindung ist fehlgeschlagen.", "Connecting the calendar failed.");
      return desktopPage(locale, {
        title: say("Kalender nicht verbunden", "Calendar not connected"),
        text,
        body: `<a class="button" href="/#settings">${say("Zurück zu Flowplan", "Back to Flowplan")}</a>`,
      });
    }
  }
  try {
    const user = await browserUser();
    if (path.length === 1 && path[0] === "status") {
      const page = url.searchParams.get("page");
      // The person's calendars by iCal link (#1924) only where all are listed.
      return NextResponse.json({ ...(await calendarSyncStatus(user, page ? z.uuid().parse(page) : null)), ...(page ? {} : { subscriptions: await icalSubscriptions(user) }) }, { headers: { "Cache-Control": "no-store" } });
    }
    if (path.length === 1 && path[0] === "calendars")
      return NextResponse.json({ calendars: await listExternalCalendars(user, url.searchParams.get("connection")) }, { headers: { "Cache-Control": "no-store" } });
    // For the booking page (#1666): every calendar of an account, also those only read.
    if (path.length === 1 && path[0] === "account")
      return NextResponse.json({ calendars: await accountCalendars(user, url.searchParams.get("connection")) }, { headers: { "Cache-Control": "no-store" } });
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
    if (path.length === 1 && path[0] === "run") return NextResponse.json(await startOwnSync(user, await req.json(), (task) => after(task)));
    // The password goes no further than the sealed connection (never into logs or answers).
    if (path.length === 1 && path[0] === "caldav") return NextResponse.json(await connectCalDav(user, await req.json()));
    // "Verbindung testen" of an iCal link ("Kalender verbinden"): loads it once, stores nothing.
    // The same for a link of one's own (#1924, lib/ical-calendars.ts).
    if (path.length === 1 && path[0] === "ical-test") return NextResponse.json(await testIcalCalendar(user, await req.json()));
    if (path.length === 1 && path[0] === "ics-test") return NextResponse.json(await testIcsCalendar(user, await req.json()));
    throw new HttpError(404, "Nicht gefunden.");
  } catch (error) {
    return failure(error);
  }
});
