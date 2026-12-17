// Checking the links of a bookmarks database (#1176, modules/capture/link-check.ts).
// POST { pageId, rowIds } (at most 25 records) answers { results, skipped,
// changed, rateLimited? }. Not a command: commands run in one transaction,
// which must not stay open while the links are probed. Signed-in people in
// the browser only – API tokens never (no prober for scripts).
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, identityFromRequest, refuseWhileReadOnly } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { BATCH, checkBookmarkLinks } from "@/modules/capture/link-check";

const noStore = { headers: { "Cache-Control": "no-store" } };
function failure(cause: unknown) {
  if (cause instanceof z.ZodError || cause instanceof SyntaxError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400, ...noStore });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json(
    { error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: cause instanceof HttpError ? cause.status : serverError(cause), ...noStore },
  );
}
const input = z.object({ pageId: z.uuid(), rowIds: z.array(z.uuid()).min(1).max(BATCH) });

export const POST = withRequestLocale(async (req: Request) => {
  try {
    await checkOrigin(req);
    const user = await identityFromRequest(req);
    if (!user) throw new HttpError(401, "Bitte melde dich an.");
    if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
    if (user.twoFactorSetup) throw new HttpError(403, "Bitte richte zuerst die Zwei-Faktor-Anmeldung ein.");
    await refuseWhileReadOnly(req);
    const { pageId, rowIds } = input.parse(JSON.parse((await readTextLimited(req, 50_000)) || "{}"));
    return Response.json(await checkBookmarkLinks(user, pageId, rowIds), noStore);
  } catch (e) {
    return failure(e);
  }
});
