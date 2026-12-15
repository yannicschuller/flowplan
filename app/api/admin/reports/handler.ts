// Administration → Meldungen (modules/publishing/content-reports.ts): a page of the reports
// (`?status=open|closed|all&reason=&q=&offset=&limit=`), one report
// (`?report=<id>`) and the decision (POST { id, decision, note }).
// Administrators in the browser only; API tokens never.
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { decideReport, reportDetail, reportList, requireReportAdmin } from "@/modules/publishing/content-reports";
import { readJsonLimited } from "@/modules/platform/request-body";

const noStore = { headers: { "Cache-Control": "no-store" } };
function failure(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe.", details: cause.issues.map((i) => i.message) }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Aktion fehlgeschlagen." }, { status: cause instanceof HttpError ? cause.status : serverError(cause) });
}

export const GET = withRequestLocale(async (req: Request) => {
  try {
    const user = requireReportAdmin(await requireUser());
    const params = new URL(req.url).searchParams;
    const report = params.get("report");
    if (report) return Response.json(await reportDetail(user, report), noStore);
    return Response.json(await reportList(user, Object.fromEntries(params)), noStore);
  } catch (e) {
    return failure(e);
  }
});

export const POST = withRequestLocale(async (req: Request) => {
  try {
    await checkOrigin(req);
    const user = requireReportAdmin(await requireUser());
    return Response.json(await decideReport(user, await readJsonLimited(req, 20_000), req.headers), noStore);
  } catch (e) {
    return failure(e);
  }
});
