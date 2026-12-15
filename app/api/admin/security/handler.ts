// Administration → Sicherheit (modules/auth/security-admin.ts): the summary, more
// events (`?events=1&severity=&kind=&before=`), a page of the incidents
// (`?incidents=1&q=&status=&severity=&offset=&limit=`), one incident with its
// events (`?incident=<id>`), the export (`?export=csv|json`)
// and the actions (POST). Administrators in the browser only; API tokens
// never.
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { requireOpsAdmin } from "@/modules/admin/admin-ops";
import { securityAction, securityEvents, securityExport, securityIncident, securityIncidents, securityOverview } from "@/modules/auth/security-admin";
import { securityEvent } from "@/modules/auth/security-events";

const noStore = { headers: { "Cache-Control": "no-store" } };
function failure(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe.", details: cause.issues.map((i) => i.message) }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Aktion fehlgeschlagen." }, { status: cause instanceof HttpError ? cause.status : serverError(cause) });
}
const admin = async () => requireOpsAdmin(await requireUser());

export const GET = withRequestLocale(async (req: Request) => {
  try {
    const user = await admin();
    const params = new URL(req.url).searchParams;
    const format = params.get("export");
    if (format === "csv" || format === "json") {
      const file = await securityExport(format);
      securityEvent("data.export", { actorId: user.id, headers: req.headers, detail: `security events ${format}` });
      return new Response(file.body, {
        headers: {
          "Content-Type": file.type,
          "Content-Disposition": `attachment; filename="${file.name}"`,
          "Cache-Control": "no-store",
        },
      });
    }
    const incident = params.get("incident");
    if (incident) return Response.json(await securityIncident(incident), noStore);
    if (params.get("incidents")) return Response.json(await securityIncidents(Object.fromEntries(params)), noStore);
    if (params.get("events")) return Response.json(await securityEvents(Object.fromEntries(params)), noStore);
    return Response.json(await securityOverview(Date.now(), user), noStore);
  } catch (e) {
    return failure(e);
  }
});

export const POST = withRequestLocale(async (req: Request) => {
  try {
    await checkOrigin(req);
    const user = await admin();
    return Response.json(await securityAction(user, await req.json().catch(() => ({})), req.headers), noStore);
  } catch (e) {
    return failure(e);
  }
});
