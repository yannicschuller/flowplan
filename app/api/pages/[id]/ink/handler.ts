// Ink of a page's surfaces: notebook sheets and drawing blocks
// (modules/notebooks/page-ink-store.ts, modules/notebooks/ink/README.md).
//   GET                              { versions: { surface: version } } (following others' changes)
//   GET ?surface=S[&from=P/S2]       the ink, its version, whether this person may change it
//   GET ?surface=S&versions=1        the saved versions (newest first)
//   GET ?surface=S&version=N         the ink of one version
//   PUT or POST ?surface=S {base, doc, recognized?}  saves (merged with saves in between)
//   PUT or POST ?surface=S {version, recognized}     text recognised on the device for that version
// `&row=R` on each: a drawing block of record R's document (a database
// page; #812, through the record's permissions).
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { pageInkHistory, pageInkVersion, pageInkVersions, readPageInk, savePageInk, savePageRecognized } from "@/modules/notebooks/page-ink-store";
import { ACCOUNT_CHANGED, otherAccount } from "@/modules/shared/account-header";
import { INK_LIMITS } from "@/modules/shared/ink/model";
import { storedObject } from "@/modules/shared/stored-object";

const noStore = { headers: { "Cache-Control": "private, no-store" } };
type Context = { params: Promise<{ id: string }> };

function failure(cause: unknown) {
  if (cause instanceof z.ZodError || cause instanceof SyntaxError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(cause instanceof HttpError)) console.error(cause);
  return Response.json(
    { error: cause instanceof HttpError ? cause.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: cause instanceof HttpError ? cause.status : serverError(cause) },
  );
}
const surfaceOf = (url: URL) => z.string().regex(/^[\w-]{1,40}$/).parse(url.searchParams.get("surface"));
const rowOf = (url: URL) => (url.searchParams.get("row") ? z.uuid().parse(url.searchParams.get("row")) : "");

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const pageId = z.uuid().parse((await params).id);
    const url = new URL(req.url);
    const row = rowOf(url);
    if (!url.searchParams.has("surface")) return Response.json({ versions: await pageInkVersions(user, pageId, row) }, noStore);
    const surface = surfaceOf(url);
    if (url.searchParams.has("versions")) return Response.json({ versions: await pageInkHistory(user, pageId, surface, row) }, noStore);
    const version = url.searchParams.get("version");
    if (version !== null) return Response.json(await pageInkVersion(user, pageId, surface, z.coerce.number().int().min(1).parse(version), row), noStore);
    const from = url.searchParams.get("from");
    return Response.json(await readPageInk(user, pageId, surface, from && /^[0-9a-f-]{36}\/[\w-]{1,40}$/i.test(from) ? from : null, row), noStore);
  } catch (e) {
    return failure(e);
  }
});

async function save(req: Request, { params }: Context) {
  try {
    await checkOrigin(req);
    if (Number(req.headers.get("content-length") || 0) > INK_LIMITS.bytes * 2) throw new HttpError(413, "Anfrage zu groß.");
    const user = await requireUser();
    // Kept on a device by another account (#1561).
    if (otherAccount(req.headers, user.id))
      return Response.json({ error: "Du bist inzwischen mit einem anderen Konto angemeldet.", code: ACCOUNT_CHANGED }, { status: 409, ...noStore });
    if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
    const pageId = z.uuid().parse((await params).id);
    const url = new URL(req.url);
    const surface = surfaceOf(url);
    const row = rowOf(url);
    const text = await readTextLimited(req, INK_LIMITS.bytes * 2);
    const body = JSON.parse(text);
    const inkBody = storedObject.safeParse(body);
    if (inkBody.success && inkBody.data.doc === undefined && inkBody.data.recognized !== undefined)
      return Response.json(await savePageRecognized(user, pageId, surface, body, row), noStore);
    return Response.json(await savePageInk(user, pageId, surface, body, Date.now(), row), noStore);
  } catch (e) {
    return failure(e);
  }
}
export const PUT = withRequestLocale(save);
export const POST = withRequestLocale(save);
