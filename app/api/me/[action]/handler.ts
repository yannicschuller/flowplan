import { NextResponse } from "next/server";
import { validZone } from "@/lib/date-values";
import { z, ZodError } from "zod";
import { activeUserFromRequest, checkOrigin, HttpError, refuseReadToken } from "@/lib/auth";
import { allow } from "@/lib/action-limits";
import { localeOfRequest, withRequestLocale } from "@/lib/content-locale";
import { localizedMessage } from "@/lib/i18n-errors";
import { LOCALE_COOKIE } from "@/lib/i18n";
import { identityFromDeviceToken } from "@/lib/mobile-devices";
import { refuseDeviceWrite } from "@/lib/mobile-device-route";
import { serverError } from "@/lib/request-context";
import { readJsonLimited } from "@/lib/request-body";
import { fixedLanguage, userLocale } from "@/lib/user-locale";
import { resolvedClock, setDeviceClock, setDeviceZone } from "@/lib/user-clock";
import type { Identity } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The person's clock (#1276, lib/user-clock.ts) for the web app, the
// desktop app and the iPhone, iPad and Android app – with the session
// cookie, a personal API token (Bearer fp_…) or the app's device token
// (Bearer fpd_…):
// GET /api/me/clock          → { clock: "auto" | "12" | "24", hours24: boolean | null }
//                              the setting and the clock the server resolves
//                              for the person now (the setting, else the
//                              device clock reported last, else the regional
//                              format of the request or the language's; null:
//                              not known)
// PUT /api/me/device-clock   { hours24?: boolean, timeZone?: string } → 204:
//                              the device's clock and time zone (one or both),
//                              kept per person (the last one reported) for
//                              texts without a request on "automatic" (push,
//                              e-mail, messengers).
const headers = { "Cache-Control": "no-store" };
const deviceClockSchema = z
  .object({ hours24: z.boolean().optional(), timeZone: z.string().max(100).refine(validZone).optional() })
  .strict()
  .refine((b) => b.hours24 !== undefined || b.timeZone !== undefined);
// Apps report on start and when they return to the foreground.
const DEVICE_CLOCK_LIMIT = [30, 60_000] as const;

function failure(e: unknown, req: Request) {
  const status = e instanceof HttpError ? e.status : e instanceof ZodError || e instanceof SyntaxError ? 400 : serverError(e);
  if (status === 500) console.error(e);
  const message = status === 500 ? "Fehler" : e instanceof ZodError || e instanceof SyntaxError ? "Ungültige Anfrage." : (e as Error).message;
  return NextResponse.json({ error: localizedMessage(message, localeOfRequest(req)) }, { status, headers });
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
    return NextResponse.json({ clock, hours24: hours === null ? null : hours === 24 }, { headers });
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
    const { hours24, timeZone } = deviceClockSchema.parse(await readJsonLimited(req, 1_000));
    if (!allow(`device-clock:${user.id}`, ...DEVICE_CLOCK_LIMIT))
      throw new HttpError(429, "Zu viele Anfragen in kurzer Zeit. Bitte später erneut versuchen.");
    if (hours24 !== undefined) await setDeviceClock(user.id, hours24);
    if (timeZone !== undefined) await setDeviceZone(user.id, timeZone);
    return new NextResponse(null, { status: 204, headers });
  } catch (e) {
    return failure(e, req);
  }
}
