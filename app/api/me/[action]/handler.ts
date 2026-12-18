import { z, ZodError } from "zod";
import { activeUserFromRequest, checkOrigin, refuseReadToken } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { allow } from "@/modules/platform/action-limits";
import { localeOfRequest, withRequestLocale } from "@/modules/platform/content-locale";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { LOCALE_COOKIE } from "@/modules/i18n/i18n";
import { identityFromDeviceToken } from "@/modules/mobile/device-session";
import { refuseDeviceWrite } from "@/modules/mobile/mobile-device-route";
import { serverError } from "@/modules/platform/request-context";
import { errorMessage } from "@/modules/platform/error-message";
import { readJsonLimited } from "@/modules/platform/request-body";
import { fixedLanguage, userLocale } from "@/modules/platform/user-locale";
import { resolvedClock, setDeviceClock } from "@/modules/notifications/user-clock";
import type { Identity } from "@/modules/shared/types";

// The person's clock (#1276, modules/notifications/user-clock.ts) for the web app, the
// desktop app and the iPhone, iPad and Android app – with the session
// cookie, a personal API token (Bearer fp_…) or the app's device token
// (Bearer fpd_…):
// GET /api/me/clock          → { clock: "auto" | "12" | "24", hours24: boolean | null }
//                              the setting and the clock the server resolves
//                              for the person now (the setting, else the
//                              device clock reported last, else the regional
//                              format of the request or the language's; null:
//                              not known)
// PUT /api/me/device-clock   { hours24: boolean } → 204: the device's clock,
//                              kept per person (the last one reported) for
//                              texts without a request on "automatic" (push,
//                              e-mail, messengers).
const headers = { "Cache-Control": "no-store" };
const deviceClockSchema = z.object({ hours24: z.boolean() }).strict();
// Apps report on start and when they return to the foreground.
const DEVICE_CLOCK_LIMIT = [30, 60_000] as const;

function failure(cause: unknown, req: Request) {
  const status = cause instanceof HttpError ? cause.status : cause instanceof ZodError || cause instanceof SyntaxError ? 400 : serverError(cause);
  if (status === 500) console.error(cause);
  const message = status === 500 ? "Fehler" : cause instanceof ZodError || cause instanceof SyntaxError ? "Ungültige Anfrage." : (errorMessage(cause) ?? "Fehler");
  return Response.json({ error: localizedMessage(message, localeOfRequest(req)) }, { status, headers });
}

// The person: the device token of an app (never checked for an origin –
// browsers do not send it by themselves), else the session or an API token.
async function caller(req: Request): Promise<{ user: Identity; device: boolean }> {
  const authorization = req.headers.get("authorization");
  if (authorization?.startsWith("Bearer fpd_")) {
    const user = await identityFromDeviceToken(authorization);
    if (!user) throw new HttpError(401, "Bitte melde dich an.");
    return { user, device: true };
  }
  const user = await activeUserFromRequest(req);
  if (!user) throw new HttpError(401, "Bitte melde dich an.");
  return { user, device: false };
}

export const GET = withRequestLocale(handleGET);
async function handleGET(req: Request, { params }: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await params;
    if (action !== "clock") throw new HttpError(404, "Nicht gefunden");
    const { user } = await caller(req);
    // The profile's language; else the request's where it names one, else
    // the language remembered from the person's last visit.
    const named = !!req.headers.get("accept-language") || (req.headers.get("cookie") || "").split(";").some((part) => part.trim().startsWith(`${LOCALE_COOKIE}=`));
    const locale = (await fixedLanguage(user.id)) ?? (named ? localeOfRequest(req) : await userLocale(user.id));
    const { clock, hours } = await resolvedClock(user.id, locale, req.headers.get("accept-language"));
    return Response.json({ clock, hours24: hours === null ? null : hours === 24 }, { headers });
  } catch (e) {
    return failure(e, req);
  }
}

export const PUT = withRequestLocale(handlePUT);
async function handlePUT(req: Request, { params }: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await params;
    if (action !== "device-clock") throw new HttpError(404, "Nicht gefunden");
    const { user, device } = await caller(req);
    // The device token only reads elsewhere; reporting its clock is what it
    // is for here. API tokens need write access, sessions the origin check.
    if (device) await refuseDeviceWrite(req);
    else {
      await checkOrigin(req);
      refuseReadToken(user);
    }
    const { hours24 } = deviceClockSchema.parse(await readJsonLimited(req, 1_000));
    if (!allow(`device-clock:${user.id}`, ...DEVICE_CLOCK_LIMIT))
      throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
    await setDeviceClock(user.id, hours24);
    return new Response(null, { status: 204, headers });
  } catch (e) {
    return failure(e, req);
  }
}
