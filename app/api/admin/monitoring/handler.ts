// Administration → Überwachung (modules/admin-console/admin-monitoring.ts): the dashboard,
// polled while the page is open. `?view=live` answers only the live panels
// of the settings' start page (modules/admin-console/admin-monitoring.ts monitoringStart), `?view=ai`
// the AI statistics (`&days=7|30|90`, per person too), `?view=errors` the
// error details (modules/platform/error-details.ts, with `range` for the counts and
// trend), `?view=upstream` the failures of third-party services counted
// apart from the server errors (#514, same `range`), `?view=restarts` the restart history (`&offset=&limit=&only=unexpected`, 20 a page) and `?view=restart&id=…`
// one restart with its saved log lines (modules/admin/restarts/history.ts, loaded
// when the section opens and when a row is opened); `?view=comms&range=day|week|month`
// the statistics of chat and calls (modules/admin/comms-stats.ts – live numbers,
// health of media server, TURN and Whisper, history per day, week or
// month; numbers only); `?view=overview|usage|security|operations` one tab
// of the dashboard with only what it shows (modules/admin-console/admin-monitoring.ts
// monitoringViewFor; without `view` the whole dashboard, which
// flowplan-admin reads); `?range=1h|24h|7d` picks the request chart's span. POST switches the usage statistics on or
// off (`metrics.save`), deletes them (`metrics.clear`) or the error
// details (`errors.clear`, answers the empty list), marks an error
// signature as reported (`errors.reported`, with the issue's address the
// administrator pasted) or mutes it for some weeks (`errors.mute`), switches
// the weekly error digest (`errors.digest`; modules/admin/error-digest.ts – these
// three answer the error details), checks the AI
// provider again (`ai.ping`) or changes the recommendations
// (`recommendation.hide|snooze|restore`, `recommendations.settings`), or
// rebuilds a stuck Litestream replica on the next start
// (`litestream.rebuild`, `litestream.cancel`, then `litestream.restart`;
// modules/admin/litestream-health.ts).
// `warnings.save` changes the proactive warnings (which triggers are off,
// their thresholds; modules/admin-console/ops-warnings-server.ts) and answers them.
// Administrators in the browser only; API tokens never.
import { inBackground } from "@/modules/platform/in-background";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { audit } from "@/modules/platform/db";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { requireOpsAdmin } from "@/modules/admin/admin-ops";
import { forgetMonitoringGlance, monitoringLive, monitoringOverview, monitoringStart, monitoringViewFor, MONITORING_VIEWS } from "@/modules/admin-console/admin-monitoring";
import { aiStatistics } from "@/modules/ai/ai-statistics";
import { applyRecommendationAction, recommendationAction, recommendations } from "@/modules/admin-console/recommendations-data";
import { clearMetrics, metricsSetting, resetAiPing, saveMetricsSetting, REQUEST_RANGES, type RequestRange } from "@/modules/platform/metrics";
import { knownUpdate, updateStatus } from "@/modules/admin/update-check";
import { warmPushChecks } from "@/modules/notifications/push-status";
import { contentTag, jsonTextWithTag } from "@/modules/platform/etag";
import { clearErrorDetails, upstreamFailures } from "@/modules/platform/error-details";
import { applyErrorMark, errorDetailsView, errorMarkActions } from "@/modules/admin/error-digest";
import { litestreamActions, litestreamAdminAction } from "@/modules/admin/litestream-health";
import { saveWarningSettings, warningsForAdmin } from "@/modules/admin-console/ops-warnings-server";
import { restartsForAdmin } from "@/modules/admin/restarts/history";
import { commsStatsFor, COMMS_RANGES } from "@/modules/admin/comms-stats";

const noStore = { headers: { "Cache-Control": "no-store" } };
// The answers the dashboard and the settings' start page poll (every 15 s,
// modules/settings/ui/admin/use-live.ts): with a weak ETag of their content
// without the moment of the answer (`at`), so an unchanged answer is a 304
// without a body (the live strip's is about 84 KB).
type PolledView = Awaited<ReturnType<typeof monitoringStart>> | Awaited<ReturnType<typeof monitoringViewFor>>;
function polled(req: Request, value: PolledView) {
  return jsonTextWithTag(req, JSON.stringify(value), noStore, contentTag(JSON.stringify({ ...value, at: 0 })));
}
function failure(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe.", details: cause.issues.map((i) => i.message) }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Aktion fehlgeschlagen." }, { status: cause instanceof HttpError ? cause.status : serverError(cause) });
}
const admin = async () => requireOpsAdmin(await requireUser());
const rangeOf = (raw: string | null): RequestRange => REQUEST_RANGES.find((range) => range === raw) ?? "24h";

async function optionalUpdateStatus() {
  try {
    return await updateStatus();
  } catch {
    return null;
  }
}

export const GET = withRequestLocale(async (req: Request) => {
  try {
    const user = await admin();
    const url = new URL(req.url);
    const view = url.searchParams.get("view");
    if (view === "restart") return Response.json(await restartsForAdmin(user, url.searchParams.get("id") || ""), noStore);
    if (view === "restarts") {
      const n = (key: string) => (url.searchParams.has(key) ? Number(url.searchParams.get(key)) : undefined);
      return Response.json(await restartsForAdmin(user, null, { offset: n("offset"), limit: n("limit"), only: url.searchParams.get("only") === "unexpected" ? "unexpected" : "all" }), noStore);
    }
    if (view === "comms") {
      const raw = url.searchParams.get("range");
      return Response.json(await commsStatsFor(user, COMMS_RANGES.find((range) => range === raw) ?? "day"), noStore);
    }
    const range = rangeOf(url.searchParams.get("range"));
    if (url.searchParams.get("view") === "live") return polled(req, await monitoringStart(Date.now(), range));
    if (url.searchParams.get("view") === "errors") return Response.json(await errorDetailsView(Date.now(), range), noStore);
    if (url.searchParams.get("view") === "upstream") return Response.json(await upstreamFailures(Date.now(), range), noStore);
    // Administration → KI → Statistik: per model, workspace and person.
    if (url.searchParams.get("view") === "ai") {
      const days = [7, 30, 90].includes(Number(url.searchParams.get("days"))) ? Number(url.searchParams.get("days")) : 30;
      return Response.json(await aiStatistics(Date.now(), days), noStore);
    }
    // One tab of the page: the update status only where its texts name it,
    // the push relay's check only for the health tiles of the overview.
    const tab = MONITORING_VIEWS.find((name) => name === view);
    if (tab) {
      // The push relay's check and the daily question to GitHub run in the
      // background: a poll answers with what is known and never waits for
      // them (up to 1 s and 5 s before); the next poll shows what they found.
      const asksUpdate = tab === "overview" || tab === "security";
      if (tab === "overview") inBackground(warmPushChecks());
      if (asksUpdate) inBackground(updateStatus());
      const [update] = asksUpdate ? await Promise.allSettled([knownUpdate()]) : [null];
      return polled(req, await monitoringViewFor(user, tab, Date.now(), range, update?.status === "fulfilled" ? update.value : null));
    }
    const [update] = await Promise.all([optionalUpdateStatus(), warmPushChecks(1000)]);
    return Response.json(await monitoringOverview(Date.now(), range, update), noStore);
  } catch (e) {
    return failure(e);
  }
});

const postSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("metrics.save"), enabled: z.boolean() }),
  z.object({ action: z.literal("metrics.clear") }),
  z.object({ action: z.literal("ai.ping") }),
  z.object({ action: z.literal("errors.clear") }),
  z.object({ action: z.enum(litestreamActions) }),
]);

export const POST = withRequestLocale(async (req: Request) => {
  try {
    await checkOrigin(req);
    const user = await admin();
    const raw = await req.json().catch(() => ({}));
    // Recommendations: hide, remind in 30 days, bring back, thresholds and
    // rules switched off (modules/admin-console/recommendations-data.ts).
    if (z.object({ action: z.string().startsWith("recommendation") }).safeParse(raw).success) {
      const input = recommendationAction.parse(raw);
      await applyRecommendationAction(input);
      if (input.action === "recommendations.settings") await audit(user.id, "admin.recommendations", "instance", JSON.stringify({ off: input.off?.length ?? null }));
      return Response.json(await recommendations(), noStore);
    }
    // Error signatures: reported, muted; the weekly digest on or off.
    if (raw?.action === "errors.reported" || raw?.action === "errors.mute" || raw?.action === "errors.digest") {
      await applyErrorMark(user, errorMarkActions.parse(raw));
      return Response.json(await errorDetailsView(), noStore);
    }
    // Proactive warnings (#1558): triggers switched off, thresholds.
    if (raw?.action === "warnings.save") {
      await saveWarningSettings(user, raw);
      return Response.json(await warningsForAdmin(), noStore);
    }
    const body = postSchema.parse(raw);
    if (body.action === "litestream.rebuild" || body.action === "litestream.cancel" || body.action === "litestream.restart")
      return Response.json(await litestreamAdminAction(user, body.action), noStore);
    if (body.action === "metrics.save") {
      if ((await metricsSetting()).locked) throw new HttpError(409, "Die Statistik ist mit FLOWPLAN_METRICS=off ausgeschaltet.");
      await saveMetricsSetting(body.enabled);
      await audit(user.id, "admin.metrics", "instance", body.enabled ? "on" : "off");
    } else if (body.action === "metrics.clear") {
      await clearMetrics();
      await audit(user.id, "admin.metrics.clear", "instance", "");
    } else if (body.action === "errors.clear") {
      await clearErrorDetails();
      await audit(user.id, "admin.errors.clear", "instance", "");
      return Response.json(await errorDetailsView(), noStore);
    } else resetAiPing();
    // The start page's cached facts follow the switch at once.
    forgetMonitoringGlance();
    return Response.json(await monitoringLive(), noStore);
  } catch (e) {
    return failure(e);
  }
});
