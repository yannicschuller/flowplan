// A shared notebook edited by guests of an edit link (#280, modules/publishing/share-canvas.ts).
//   GET ?pageId=P                 paper, sheets, their ink and versions
//   GET ?pageId=P&versions=1      { versions: { sheet: version } } (following others)
//   GET ?pageId=P&surface=S       the ink of one sheet
//   POST ?pageId=P&surface=S {base, doc}            saves a sheet's ink (merged)
//   POST {pageId, op, ...}        sheet.add | sheet.duplicate | sheet.delete | sheet.move
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withShareRequest } from "@/modules/publishing/share-access";
import { INK_LIMITS } from "@/modules/shared/ink/model";
import { saveSharedInk, sharedInk, sharedInkVersions, sharedNotebook, sharedNotebookCommand } from "@/modules/publishing/share-canvas";
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
type Context = { params: Promise<{ token: string }> };
const surfaceOf = (url: URL) => z.string().regex(/^[\w-]{1,40}$/).parse(url.searchParams.get("surface"));

function failure(cause: unknown) {
  const status = cause instanceof HttpError ? cause.status : cause instanceof z.ZodError || cause instanceof SyntaxError ? 400 : serverError(cause);
  if (status === 500) console.error(cause);
  return Response.json({ error: cause instanceof HttpError ? cause.message : "Anfrage konnte nicht verarbeitet werden." }, { status, headers });
}

export async function GET(req: Request, { params }: Context) {
  try {
    const { token } = await params,
      url = new URL(req.url);
    const pageId = z.uuid().parse(url.searchParams.get("pageId"));
    const data = await withShareRequest(req, async () => {
      if (url.searchParams.has("versions")) return { versions: await sharedInkVersions(token, pageId) };
      if (url.searchParams.has("surface")) return await sharedInk(token, pageId, surfaceOf(url));
      return await sharedNotebook(token, pageId);
    });
    return Response.json(data, { headers });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request, { params }: Context) {
  try {
    await checkOrigin(req);
    const { token } = await params,
      url = new URL(req.url);
    const text = await readTextLimited(req, INK_LIMITS.bytes * 2);
    const body = JSON.parse(text);
    const data = await withShareRequest(req, async () => {
      if (url.searchParams.has("surface")) return await saveSharedInk(token, z.uuid().parse(url.searchParams.get("pageId")), surfaceOf(url), body);
      return await sharedNotebookCommand(token, body);
    });
    return Response.json(data, { headers });
  } catch (e) {
    return failure(e);
  }
}
