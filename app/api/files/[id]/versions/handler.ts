// The versions of a file (#1659, modules/file-versions/file-versions.ts), for whoever may
// change it. A new one is an upload: POST /api/upload with purpose
// "version" and fileId. An earlier content: /api/files/<id>?fileVersion=<id>.
//   GET  {id, name, versions: [{id, version, name, mime, size, createdAt,
//        createdBy, annotated, url}], linkedPages, limits: {max, days}}
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { listFileVersions } from "@/modules/file-versions/file-versions";

type Context = { params: Promise<{ id: string }> };

export const GET = withRequestLocale(async (_req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const fileId = z.uuid().parse((await params).id);
    return Response.json(await listFileVersions(user, fileId), { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
