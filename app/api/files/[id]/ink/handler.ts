// Ink on a PDF file (modules/pdf/ink-store.ts, modules/notebooks/ink/README.md).
//   GET               the ink, its version and whether this person may change it
//   GET ?versions=1   the saved versions (newest first)
//   GET ?version=N    the ink of one version
//   PUT or POST {base, doc, recognized?}  saves; `base` is the version the ink was opened at
//   PUT or POST {version, recognized}     text recognised on the device for that
//                                         version (page → text), modules/notebooks/ink/recognition.ts
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { fileInkVersion, fileInkVersions, readFileInk, readVersionInk, saveFileInk, saveFileRecognized } from "@/modules/pdf/ink-store";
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

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const fileId = z.uuid().parse((await params).id);
    const url = new URL(req.url);
    // The annotations of an earlier version of the file (#1659), read-only.
    const fileVersion = url.searchParams.get("fileVersion");
    if (fileVersion !== null) return Response.json(await readVersionInk(user, fileId, z.uuid().parse(fileVersion)), noStore);
    if (url.searchParams.has("versions")) return Response.json({ versions: await fileInkVersions(user, fileId) }, noStore);
    const version = url.searchParams.get("version");
    if (version !== null) return Response.json(await fileInkVersion(user, fileId, z.coerce.number().int().min(1).parse(version)), noStore);
    return Response.json(await readFileInk(user, fileId), noStore);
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
    const inkBody = storedObject.safeParse(body);
    if (inkBody.success && inkBody.data.doc === undefined && inkBody.data.recognized !== undefined)
      return Response.json(await saveFileRecognized(user, fileId, body), noStore);
    return Response.json(await saveFileInk(user, fileId, body), noStore);
  } catch (e) {
    return failure(e);
  }
}
export const PUT = withRequestLocale(save);
export const POST = withRequestLocale(save);
