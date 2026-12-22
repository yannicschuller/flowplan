// Administration → landing page: the facts behind each tile
// (lib/admin-summary.ts). Administrators in the browser only; API tokens
// never, as for the operations overview.
import { serverError } from "@/lib/request-context";
import { HttpError, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { requireOpsAdmin } from "@/lib/admin-ops";
import { adminSummaryFor } from "@/lib/admin-summary";
import { knownUpdate, updateStatus } from "@/lib/update-check";
import { warmPushChecks } from "@/lib/push-status";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withRequestLocale(async () => {
  try {
    const user = requireOpsAdmin(await requireUser());
    // The push relay's live check (cached a minute) and the daily question
    // to GitHub run in the background: the answer says what is known now
    // and never waits for either (up to 1.5 s and 5 s before). The next
    // load shows what they found.
    void warmPushChecks().catch(() => {});
    void updateStatus().catch(() => null);
    const update = await knownUpdate().catch(() => null);
    return Response.json(await adminSummaryFor(user, Date.now(), update), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Aktion fehlgeschlagen." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
