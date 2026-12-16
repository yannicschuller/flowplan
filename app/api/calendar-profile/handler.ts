import { errorMessage } from "@/modules/platform/error-message";
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { ZodError } from "zod";
import { activeUser, checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { createProfileLink, profileCalendars, redeemProfileLink } from "@/modules/calendar/caldav-profile";

// CalDAV for Apple devices as configuration profile (modules/calendar/caldav-profile.ts):
// GET  /api/calendar-profile           the person's calendar views (session)
// POST /api/calendar-profile           { calendars: [{ pageId, viewId }] } → a link (session)
// GET  /api/calendar-profile?token=…   the profile, once (Safari has no session)
const headers = { "Cache-Control": "no-store" };

function failure(cause: unknown) {
  const status = cause instanceof HttpError ? cause.status : cause instanceof ZodError || cause instanceof SyntaxError ? 400 : serverError(cause);
  if (status === 500) console.error(cause);
  return Response.json(
    { error: status === 500 ? "Fehler" : cause instanceof ZodError || cause instanceof SyntaxError ? "Ungültige Anfrage." : errorMessage(cause) },
    { status, headers },
  );
}

export const GET = withRequestLocale(handleGET);
async function handleGET(req: Request) {
  try {
    const token = new URL(req.url).searchParams.get("token");
    if (token !== null) {
      const profile = await redeemProfileLink(token);
      if (!profile)
        return new Response("Dieser Link ist abgelaufen oder wurde schon benutzt. / This link has expired or was already used.", {
          status: 410,
          headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" },
        });
      return new Response(profile, {
        headers: {
          ...headers,
          "Content-Type": "application/x-apple-aspen-config; charset=utf-8",
          "Content-Disposition": 'attachment; filename="flowplan-calendars.mobileconfig"',
        },
      });
    }
    const user = await activeUser();
    if (!user) throw new HttpError(401, "Bitte melde dich an.");
    return Response.json({ calendars: await profileCalendars(user) }, { headers });
  } catch (e) {
    return failure(e);
  }
}

export const POST = withRequestLocale(handlePOST);
async function handlePOST(req: Request) {
  try {
    await checkOrigin(req);
    const user = await activeUser();
    if (!user) throw new HttpError(401, "Bitte melde dich an.");
    const text = await readTextLimited(req, 10_000);
    return Response.json(await createProfileLink(user, JSON.parse(text || "{}")), { headers });
  } catch (e) {
    return failure(e);
  }
}
