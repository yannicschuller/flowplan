import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { withIdempotency } from "@/modules/platform/idempotency";
import { runIssueSync } from "@/modules/issues/issue-sync";
import { createIssueSyncFields, issueLinkOf, issueSyncDatabase, issueSyncLabels, issueSyncOverview, testIssueConnection } from "@/modules/issues/issue-connections";

function failure(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json(
    { error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: cause instanceof HttpError ? cause.status : serverError(cause) },
  );
}
const noStore = { headers: { "Cache-Control": "no-store" } };

// GitHub/GitLab/Forgejo issue sync (modules/issues/issue-sync.ts, issue-connections.ts):
//   ?workspace=<id>         connections (owners and administrators)
//   ?page=<id>              mapping and sync status of a database
//   ?page=<id>&row=<id>     the issue linked to a record
export const GET = withRequestLocale(async (req: Request) => {
  try {
    const user = await requireUser();
    const url = new URL(req.url);
    const workspace = url.searchParams.get("workspace");
    if (workspace) return Response.json(await issueSyncOverview(user, z.uuid().parse(workspace)), noStore);
    const page = z.uuid().parse(url.searchParams.get("page"));
    const row = url.searchParams.get("row");
    if (row) return Response.json(await issueLinkOf(user, page, z.uuid().parse(row)), noStore);
    return Response.json(await issueSyncDatabase(user, page), noStore);
  } catch (e) {
    return failure(e);
  }
});

// { op: "test", workspaceId, provider, baseUrl, repo, token?, id? } checks
// a connection with one API call; { op: "run", pageId } syncs a database now;
// { op: "labels", pageId, connectionId, repo? | repos? } lists their labels
// and { op: "createFields", pageId, connectionId?, repo? | repos?, fields, names?,
// states? } creates properties for unmapped issue fields (#1184).
export const POST = withRequestLocale(
  withIdempotency(async (req: Request) => {
    try {
      await checkOrigin(req);
      const user = await requireUser();
      if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
      const text = await readTextLimited(req, 20_000);
      const body = z.object({ op: z.enum(["test", "run", "labels", "createFields"]) }).passthrough().parse(JSON.parse(text || "{}"));
      if (body.op === "test") return Response.json(await testIssueConnection(user, body));
      if (body.op === "labels") return Response.json(await issueSyncLabels(user, body));
      if (body.op === "createFields") return Response.json(await createIssueSyncFields(user, body));
      return Response.json(await runIssueSync(user, z.uuid().parse(body.pageId)));
    } catch (e) {
      return failure(e);
    }
  }, { check: checkOrigin }),
);
