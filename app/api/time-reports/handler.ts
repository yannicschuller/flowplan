// Time reports (modules/timetracking/time-reports.ts): GET the report of a database (`page`)
// or a workspace (`workspace`) as JSON or CSV; POST changes the billing
// status of entries and the hourly rates of a workspace.
import { readJsonLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { requireModule } from "@/modules/feature-modules/instance-modules";
import { withIdempotency } from "@/modules/platform/idempotency";
import { setBilling, setCurrency, setRate, timeReportCsv, timeReportData } from "@/modules/timetracking/time-reports";
import type { JsonValue } from "@/modules/shared/json-value";

function failure(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe.", details: cause.issues.map((i) => i.message) }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json(
    { error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: cause instanceof HttpError ? cause.status : serverError(cause) },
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
      })) as Record<string, JsonValue | undefined>;
      if (body.action === "billing") return Response.json(await setBilling(user, body));
      if (body.action === "rate") return Response.json({ rates: await setRate(user, body) });
      if (body.action === "currency") return Response.json(await setCurrency(user, body));
      throw new HttpError(400, "Unbekannte Aktion.");
    } catch (e) {
      return failure(e);
    }
  }, { check: checkOrigin }),
);
