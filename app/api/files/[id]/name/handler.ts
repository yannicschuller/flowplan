// The stored name of an uploaded file and whether this person may rename
// it (#1138, modules/databases/file-rename-server.ts) – the viewers ask before they offer
// "Umbenennen". Renaming itself is the command file.rename.
//   GET  {id, name, mime, canRename, blocked?, canVersion, version?, annotated?}
// canVersion: whether a new version may be uploaded (#1659, modules/file-versions/file-versions.ts).
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { fileNameState } from "@/modules/databases/file-rename-server";

type Context = { params: Promise<{ id: string }> };

export const GET = withRequestLocale(async (_req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const fileId = z.uuid().parse((await params).id);
    return Response.json(await fileNameState(user, fileId), { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
