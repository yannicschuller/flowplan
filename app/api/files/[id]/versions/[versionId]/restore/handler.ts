// POST /api/files/<id>/versions/<version id>/restore {expectedVersion?}: an
// earlier version becomes the current content again, as a new version
// (#1659, modules/file-versions/file-versions.ts).
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { checkOrigin, requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { restoreFileVersion } from "@/modules/file-versions/file-versions";

type Context = { params: Promise<{ id: string; versionId: string }> };
// cipher: in an encrypted folder the file's name with the version's type (#1662).
const input = z.object({ expectedVersion: z.number().int().min(1).optional(), cipher: z.string().max(4000).optional() });

export const POST = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    await checkOrigin(req);
    const user = await requireUser();
    const { id, versionId } = await params;
    const { expectedVersion, cipher } = input.parse(JSON.parse((await readTextLimited(req, 10_000)) || "{}"));
    return Response.json(await restoreFileVersion(user, z.uuid().parse(id), z.uuid().parse(versionId), expectedVersion, cipher), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof z.ZodError || e instanceof SyntaxError) return Response.json({ error: "Ungültige Eingabe." }, { status: 400 });
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
