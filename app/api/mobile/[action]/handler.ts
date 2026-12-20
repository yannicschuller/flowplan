import { readPair } from "@/modules/platform/read-pair";
import { errorMessage } from "@/modules/platform/error-message";
import { cookies } from "@/modules/platform/http-context";
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { ZodError } from "zod";
import { activeUser, checkOrigin, cookieName, hash, refuseWhileReadOnly } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import {
  identityFromDeviceToken,
  mobilePushEnabled,
  mobileSummary,
  pushRelayInfo,
  registerMobileDevice,
  setDevicePush,
  setLiveActivityToken,
  setWidgetPushToken,
  unregisterByDeviceToken,
  unregisterMobileDevice,
} from "@/modules/mobile/mobile-devices";
import { isInstanceAdmin, mobileAdminSummary, widgetUpdate } from "@/modules/mobile/mobile-admin";
import { widgetThemes } from "@/modules/mobile/mobile-widget-theme";

// The apps for iPhone, iPad and Android (modules/mobile/mobile-devices.ts):
// POST /api/mobile/register    from the app's web view, with the session cookie
// POST /api/mobile/unregister  likewise, or with the device token (Bearer fpd_…)
//                              when the app leaves the instance
// POST /api/mobile/live-activity  with the device token: the relay token of a
//                              Live Activity that started or ended on the phone
//                              { kind: "focus" | "timer", relayToken | null,
//                                relayUrl?, labels? (the views' texts) }
// POST /api/mobile/widget-push  with the device token: the relay token of the
//                              app's widget push registration (iOS 26,
//                              "ios-widgets" at the relay) { relayToken | null,
//                              relayUrl? }; DELETE removes it
// POST /api/mobile/device      with the device token: { push: boolean } – false
//                              while the app shows another profile (summary and
//                              widgets only, no notifications)
// GET  /api/mobile/summary     in the background, with the device token
// GET  /api/mobile/admin-summary  likewise, for the administrators' widgets
//                              (modules/mobile/mobile-admin.ts): 403 for everyone else
// Both carry `theme` (#1147, modules/mobile/mobile-widget-theme.ts): the person's
// workspace accent and the instance branding's (`theme.instance`).
function failure(cause: unknown) {
  const status = cause instanceof HttpError ? cause.status : cause instanceof ZodError || cause instanceof SyntaxError ? 400 : serverError(cause);
  return Response.json(
    { error: status === 500 ? "Fehler" : cause instanceof ZodError ? "Ungültige Anfrage." : errorMessage(cause) },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export const GET = withRequestLocale(handleGET);
async function handleGET(req: Request, { params }: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await params;
    if (action !== "summary" && action !== "admin-summary") throw new HttpError(404, "Nicht gefunden");
    const user = await identityFromDeviceToken(req.headers.get("authorization"));
    if (!user) throw new HttpError(401, "Bitte melde dich an.");
    const theme = async () => await (await widgetThemes(user, req.headers.get("host")))(null);
    if (action === "admin-summary") {
      // Checked on every call: the admin group of the device's session now.
      if (!isInstanceAdmin(user)) throw new HttpError(403, "Administrator-Gruppe erforderlich.");
      // The stored result of the update check: GitHub is asked in the background (#1055).
      const [summary, colors] = await readPair(async () => mobileAdminSummary(Date.now(), await widgetUpdate()), theme);
      return Response.json({ ...summary, theme: colors }, { headers: { "Cache-Control": "no-store" } });
    }
    const query = new URL(req.url).searchParams;
    const [summary, colors] = await readPair(() => mobileSummary(user, query.get("today"), query.get("zone")), theme);
    return Response.json({ ...summary, theme: colors }, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return failure(e);
  }
}

export const POST = withRequestLocale(handlePOST);
async function handlePOST(req: Request, { params }: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await params;
    // Every action here changes something; the device-token branches below
    // skip checkOrigin, so the read-only check of a move comes first.
    await refuseWhileReadOnly(req);
    // Browsers never send this header by themselves: no origin check needed.
    const authorization = req.headers.get("authorization");
    if (action === "unregister" && authorization?.startsWith("Bearer fpd_"))
      return Response.json({ ok: await unregisterByDeviceToken(authorization) });
    if (action === "live-activity" || action === "widget-push" || action === "device") {
      const text = await readTextLimited(req, 4_000);
      const body = JSON.parse(text || "{}");
      const answer =
        action === "live-activity" ? await setLiveActivityToken(authorization, body) : action === "widget-push" ? await setWidgetPushToken(authorization, body) : await setDevicePush(authorization, body);
      return Response.json(answer, { headers: { "Cache-Control": "no-store" } });
    }
    await checkOrigin(req);
    const user = await activeUser();
    if (!user) throw new HttpError(401, "Bitte melde dich an.");
    const text = await readTextLimited(req, 10_000);
    const body = JSON.parse(text || "{}");
    if (action === "register") {
      const sessionToken = hash((await cookies()).get(cookieName)?.value || "");
      return Response.json(
        { ...(await registerMobileDevice(user, sessionToken, body)), pushAvailable: mobilePushEnabled(), pushRelay: pushRelayInfo() },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
    if (action === "unregister") return Response.json(await unregisterMobileDevice(user, body.installationId));
    throw new HttpError(404, "Nicht gefunden");
  } catch (e) {
    return failure(e);
  }
}

// DELETE /api/mobile/widget-push: the app's widget push registration goes.
export const DELETE = withRequestLocale(handleDELETE);
async function handleDELETE(req: Request, { params }: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await params;
    if (action !== "widget-push") throw new HttpError(404, "Nicht gefunden");
    await refuseWhileReadOnly(req);
    return Response.json(await setWidgetPushToken(req.headers.get("authorization"), { relayToken: null }), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return failure(e);
  }
}
