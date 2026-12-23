// Ink of a page's surfaces: notebook sheets and drawing blocks
// (lib/page-ink-store.ts, lib/ink/README.md).
//   GET                              { versions: { surface: version } } (following others' changes)
//   GET ?surface=S[&from=P/S2]       the ink, its version, whether this person may change it
//   GET ?surface=S&versions=1        the saved versions (newest first)
//   GET ?surface=S&version=N         the ink of one version
//   PUT or POST ?surface=S {base, doc, recognized?}  saves (merged with saves in between)
//   PUT or POST ?surface=S {version, recognized}     text recognised on the device for that version
// `&row=R` on each: a drawing block of record R's document (a database
// page; #812, through the record's permissions).
import { readTextLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, checkOrigin, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { pageInkHistory, pageInkVersion, pageInkVersions, readPageInk, savePageInk, savePageRecognized } from "@/lib/page-ink-store";
import { ACCOUNT_CHANGED, otherAccount } from "@/lib/account-header";
import { INK_LIMITS } from "@/lib/ink/model";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const noStore = { headers: { "Cache-Control": "private, no-store" } };
type Context = { params: Promise<{ id: string }> };

function failure(e: unknown) {
  if (e instanceof z.ZodError || e instanceof SyntaxError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
  if (!(e instanceof HttpError)) console.error(e);
  return NextResponse.json(
    { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
    { status: e instanceof HttpError ? e.status : serverError(e) },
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
    if (!url.searchParams.has("surface")) return NextResponse.json({ versions: await pageInkVersions(user, pageId, row) }, noStore);
    const surface = surfaceOf(url);
    if (url.searchParams.has("versions")) return NextResponse.json({ versions: await pageInkHistory(user, pageId, surface, row) }, noStore);
    const version = url.searchParams.get("version");
    if (version !== null) return NextResponse.json(await pageInkVersion(user, pageId, surface, z.coerce.number().int().min(1).parse(version), row), noStore);
    const from = url.searchParams.get("from");
    return NextResponse.json(await readPageInk(user, pageId, surface, from && /^[0-9a-f-]{36}\/[\w-]{1,40}$/i.test(from) ? from : null, row), noStore);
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
      return NextResponse.json({ error: "Du bist inzwischen mit einem anderen Konto angemeldet.", code: ACCOUNT_CHANGED }, { status: 409, ...noStore });
    if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
    const pageId = z.uuid().parse((await params).id);
    const url = new URL(req.url);
    const surface = surfaceOf(url);
    const row = rowOf(url);
    const text = await readTextLimited(req, INK_LIMITS.bytes * 2);
    const body = JSON.parse(text);
    if (body && typeof body === "object" && body.doc === undefined && body.recognized !== undefined)
      return NextResponse.json(await savePageRecognized(user, pageId, surface, body, row), noStore);
    return NextResponse.json(await savePageInk(user, pageId, surface, body, Date.now(), row), noStore);
  } catch (e) {
    return failure(e);
  }
}
export const PUT = withRequestLocale(save);
export const POST = withRequestLocale(save);
