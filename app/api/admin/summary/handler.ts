// Administration → landing page: the facts behind each tile
// (modules/admin/admin-summary.ts). Administrators in the browser only; API tokens
// never, as for the operations overview.
import { inBackground } from "@/modules/platform/in-background";
import { serverError } from "@/modules/platform/request-context";
import { requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { requireOpsAdmin } from "@/modules/admin/admin-ops";
import { adminSummaryFor } from "@/modules/admin/admin-summary";
import { knownUpdate, updateStatus } from "@/modules/admin/update-check";
import { warmPushChecks } from "@/modules/notifications/push-status";

export const GET = withRequestLocale(async () => {
  try {
    const user = requireOpsAdmin(await requireUser());
    // The push relay's live check (cached a minute) and the daily question
    // to GitHub run in the background: the answer says what is known now
    // and never waits for either (up to 1.5 s and 5 s before). The next
    // load shows what they found.
    inBackground(warmPushChecks());
    inBackground(updateStatus());
    const [known] = await Promise.allSettled([knownUpdate()]);
    const update = known.status === "fulfilled" ? known.value : null;
    return Response.json(await adminSummaryFor(user, Date.now(), update), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Aktion fehlgeschlagen." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
