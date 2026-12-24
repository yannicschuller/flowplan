// DELETE /api/files/<id>/versions/<version id>: one earlier version of a
// file, for good (#1659, modules/file-versions/file-versions.ts); never the current content.
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { deleteFileVersion } from "@/modules/file-versions/file-versions";

type Context = { params: Promise<{ id: string; versionId: string }> };

export const DELETE = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    const { id, versionId } = await params;
    return Response.json(await deleteFileVersion(user, z.uuid().parse(id), z.uuid().parse(versionId)), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
