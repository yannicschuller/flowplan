// One picture of an uploaded presentation or text document (#562,
// modules/viewers/office-preview.ts), with the same checks as its download
// (GET /api/files/<id>, modules/files/file-access.ts).
//   GET ?name=<part>  the picture, only if a slide or the document shows it
//                     (404 otherwise; 415 for anything but PNG, JPEG, GIF, WebP)
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { requestedFile } from "@/modules/file-versions/file-versions";
import { officeImageResponse } from "@/modules/viewers/office-preview";

type Context = { params: Promise<{ id: string }> };

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const fileId = z.uuid().parse((await params).id);
    return await officeImageResponse(req, await requestedFile(req, user, fileId));
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: "Datei fehlt." }, { status: 404 });
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
