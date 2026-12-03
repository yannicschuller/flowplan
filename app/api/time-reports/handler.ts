// Time reports (lib/time-reports.ts): GET the report of a database (`page`)
// or a workspace (`workspace`) as JSON or CSV; POST changes the billing
// status of entries and the hourly rates of a workspace.
import { readJsonLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";
import { z } from "zod";
import { checkOrigin, HttpError, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { requireModule } from "@/lib/instance-modules";
import { withIdempotency } from "@/lib/idempotency";
import { setBilling, setCurrency, setRate, timeReportCsv, timeReportData } from "@/lib/time-reports";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function failure(e: unknown) {
  if (e instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe.", details: e.issues.map((i) => i.message) }, { status: 400 });
  if (!(e instanceof HttpError)) console.error(e);
  return Response.json(
    { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: e instanceof HttpError ? e.status : serverError(e) },
  );
}

export const GET = withRequestLocale(async (req: Request) => {
  try {
    const user = await requireUser();
    // Time tracking switched off for the instance (#836).
    await requireModule("timetracking");
    const url = new URL(req.url);
    const query = Object.fromEntries([...url.searchParams].filter(([, v]) => v !== ""));
    const format = z.enum(["json", "csv", "excel"]).default("json").parse(query.format);
    delete query.format;
    if (format === "json") return Response.json(await timeReportData(user, query), { headers: { "Cache-Control": "no-store" } });
    const file = await timeReportCsv(user, query, format);
    return new Response(file.body, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="time-report.csv"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return failure(e);
  }
});

export const POST = withRequestLocale(
  withIdempotency(async (req: Request) => {
    try {
      await checkOrigin(req);
      const user = await requireUser();
      // Time tracking switched off for the instance (#836).
      await requireModule("timetracking");
      if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
      const body = (await readJsonLimited(req, 1_000_000).catch((e) => {
        if (e instanceof HttpError) throw e;
        return {};
      })) as Record<string, unknown>;
      if (body.action === "billing") return Response.json(await setBilling(user, body));
      if (body.action === "rate") return Response.json({ rates: await setRate(user, body) });
      if (body.action === "currency") return Response.json(await setCurrency(user, body));
      throw new HttpError(400, "Unbekannte Aktion.");
    } catch (e) {
      return failure(e);
    }
  }, { check: checkOrigin }),
);
