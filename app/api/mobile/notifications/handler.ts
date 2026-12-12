import { readTextLimited } from "@/modules/platform/request-body";
import { HttpError } from "@/modules/platform/http-error";
import { withContentLocale } from "@/modules/platform/content-locale";
import { pickLocale } from "@/modules/i18n/i18n";
import { deviceFromToken } from "@/modules/mobile/mobile-devices";
import { notificationAction } from "@/modules/notifications/notification-actions";
import { widgetLocale } from "@/modules/mobile/mobile-widgets";
import { withIdempotency } from "@/modules/platform/idempotency";
import { deviceFailure, refuseDeviceWrite } from "@/modules/mobile/mobile-device-route";

// The buttons on the apps' push notifications (modules/notifications/notification-actions.ts),
// only with the device token (Bearer fpd_…):
// POST /api/mobile/notifications  { action: "done" | "tomorrow" | "reply" | "read", notificationId, text?, today? }
//                                 { action: "approve", notificationId, approvalId, confirmation }
//                                 { action: "reject", notificationId, approvalId? }
// (workflow approvals, docs/specs/workflows.md §11.8)
const headers = { "Cache-Control": "no-store" };

// A notification button tapped twice (or retried) acts once per Idempotency-Key.
export const POST = withIdempotency(handlePOST);
async function handlePOST(req: Request) {
  const query = new URL(req.url).searchParams;
  const fallback = pickLocale(null, req.headers.get("accept-language"));
  // Browsers never send this header by themselves: no origin check needed.
  const found = await deviceFromToken(req.headers.get("authorization"));
  if (!found) return deviceFailure(new HttpError(401, "Bitte melde dich an."), fallback);
  const { user, device } = found;
  const locale = await widgetLocale(user, query.get("lang"), req.headers.get("accept-language"));
  return withContentLocale(locale, async () => {
    try {
      await refuseDeviceWrite(req);
      const text = await readTextLimited(req, 10_000);
      return Response.json(await notificationAction(user, JSON.parse(text || "{}"), device), { headers });
    } catch (e) {
      return deviceFailure(e, locale);
    }
  });
}
