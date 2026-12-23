// The spreadsheet preview of an uploaded .csv/.xlsx/.numbers file (#402,
// lib/sheet-preview.ts): its sheets and the cells of one as JSON for the
// read-only viewer. The same checks as its download (GET /api/files/<id>,
// lib/file-access.ts).
//   GET ?sheet=<n>         the sheet's cells (413 above the preview limit,
//                          415 for an .xls or a file that is no spreadsheet)
//                          and whether the person may make a database of
//                          it (`asDatabase`)
//   POST {sheet, header}   "As database" (#779, lib/sheet-database.ts): the
//                          sheet as a new database next to the file's page
//        + parentId        "Convert to table" (#790): below that document
import { readTextLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HttpError, checkOrigin, requireUser } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { requestedFile } from "@/lib/file-versions";
import { sheetPreviewResponse } from "@/lib/sheet-preview";
import { canMakeDatabase, sheetToDatabase } from "@/lib/sheet-database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

function failure(e: unknown) {
  if (e instanceof z.ZodError) return NextResponse.json({ error: "Datei fehlt." }, { status: 404 });
  if (e instanceof SyntaxError) return NextResponse.json({ error: "Ungültige Eingabe." }, { status: 400 });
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
    return NextResponse.json(created, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return failure(e);
  }
});
