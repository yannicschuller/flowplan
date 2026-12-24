// The spreadsheet preview of an uploaded .csv/.xlsx/.numbers file (#402,
// modules/viewers/sheet-preview.ts): its sheets and the cells of one as JSON for the
// read-only viewer. The same checks as its download (GET /api/files/<id>,
// modules/files/file-access.ts).
//   GET ?sheet=<n>         the sheet's cells (413 above the preview limit,
//                          415 for an .xls or a file that is no spreadsheet)
//                          and whether the person may make a database of
//                          it (`asDatabase`)
//   POST {sheet, header}   "As database" (#779, modules/import-export/sheet-database.ts): the
//                          sheet as a new database next to the file's page
//        + parentId        "Convert to table" (#790): below that document
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { requestedFile } from "@/modules/file-versions/file-versions";
import { sheetPreviewResponse } from "@/modules/viewers/sheet-preview";
import { canMakeDatabase, sheetToDatabase } from "@/modules/import-export/sheet-database";

type Context = { params: Promise<{ id: string }> };

function failure(cause: unknown) {
  if (cause instanceof z.ZodError) return Response.json({ error: "Datei fehlt." }, { status: 404 });
  if (cause instanceof SyntaxError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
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
    const file = await requestedFile(req, user, fileId);
    return await sheetPreviewResponse(req, file, async () => ({ asDatabase: await canMakeDatabase(user, file) }));
  } catch (e) {
    return failure(e);
  }
});

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    if (user.apiScope) throw new HttpError(403, "Hier nicht verfügbar.");
    const fileId = z.uuid().parse((await params).id);
    const text = await readTextLimited(req, 10_000);
    const created = await sheetToDatabase(user, fileId, JSON.parse(text || "{}"));
    return Response.json(created, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return failure(e);
  }
});
