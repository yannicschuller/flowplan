// Ink on a PDF file (lib/ink-store.ts, lib/ink/README.md).
//   GET               the ink, its version and whether this person may change it
//   GET ?versions=1   the saved versions (newest first)
//   GET ?version=N    the ink of one version
//   PUT or POST {base, doc, recognized?}  saves; `base` is the version the ink was opened at
//   PUT or POST {version, recognized}     text recognised on the device for that
//                                         version (page → text), lib/ink/recognition.ts
import { readTextLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, checkOrigin, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { fileInkVersion, fileInkVersions, readFileInk, readVersionInk, saveFileInk, saveFileRecognized } from "@/lib/ink-store";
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

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const fileId = z.uuid().parse((await params).id);
    const url = new URL(req.url);
    // The annotations of an earlier version of the file (#1659), read-only.
    const fileVersion = url.searchParams.get("fileVersion");
    if (fileVersion !== null) return NextResponse.json(await readVersionInk(user, fileId, z.uuid().parse(fileVersion)), noStore);
    if (url.searchParams.has("versions")) return NextResponse.json({ versions: await fileInkVersions(user, fileId) }, noStore);
    const version = url.searchParams.get("version");
    if (version !== null) return NextResponse.json(await fileInkVersion(user, fileId, z.coerce.number().int().min(1).parse(version)), noStore);
    return NextResponse.json(await readFileInk(user, fileId), noStore);
  } catch (e) {
    return failure(e);
  }
});

async function save(req: Request, { params }: Context) {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
    const fileId = z.uuid().parse((await params).id);
    const text = await readTextLimited(req, INK_LIMITS.bytes * 2);
    const body = JSON.parse(text);
    if (body && typeof body === "object" && body.doc === undefined && body.recognized !== undefined)
      return NextResponse.json(await saveFileRecognized(user, fileId, body), noStore);
    return NextResponse.json(await saveFileInk(user, fileId, body), noStore);
  } catch (e) {
    return failure(e);
  }
}
export const PUT = withRequestLocale(save);
export const POST = withRequestLocale(save);
