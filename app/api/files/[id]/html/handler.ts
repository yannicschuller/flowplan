// The preview of an uploaded HTML file (#398, modules/viewers/html-preview.ts): the
// file's bytes as a sandboxed page for the viewer's <iframe sandbox="">.
// The same checks as its download (GET /api/files/<id>, modules/files/file-access.ts).
//   GET    the page (413 above 5 MB, 415 for a file that is no HTML)
//   HEAD   the same without the body (the viewer asks first), and whether
//          the person lets this file's scripts run whenever they open it
//          (#425, X-Flowplan-Preview-Remembered, modules/viewers/html-scripts-trust.ts)
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { requireUser } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { requestedFile } from "@/modules/file-versions/file-versions";
import { htmlPreviewResponse } from "@/modules/viewers/html-preview";
import { htmlScriptsRemembered } from "@/modules/viewers/html-scripts-trust";

type Context = { params: Promise<{ id: string }> };

export const GET = withRequestLocale(async (req: Request, { params }: Context) => {
  try {
    const user = await requireUser();
    const fileId = z.uuid().parse((await params).id);
    // Scripts are remembered for the current content, never for an earlier version (#1659).
    const earlier = new URL(req.url).searchParams.has("fileVersion");
    return await htmlPreviewResponse(req, await requestedFile(req, user, fileId), async () => !earlier && (await htmlScriptsRemembered(user, fileId)));
  } catch (e) {
    if (e instanceof z.ZodError) return Response.json({ error: "Datei fehlt." }, { status: 404 });
    if (!(e instanceof HttpError)) console.error(e);
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Die Anfrage konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
