// The content preview of a presentation or text document on a published
// page or shared record (#562, modules/viewers/office-preview.ts), with the same checks
// as the file's download there (../handler.ts, modules/publishing/publication.ts publicFile).
import { serverError } from "@/modules/platform/request-context";
import { publicFile } from "@/modules/publishing/publication";
import { officePreviewResponse } from "@/modules/viewers/office-preview";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { withShareRequest } from "@/modules/publishing/share-access";
export const GET = withRequestLocale(async (req: Request, { params }: { params: Promise<{ token: string; fileId: string }> }) => {
  try {
    const { token, fileId } = await params;
    return await officePreviewResponse(req, await withShareRequest(req, async () => await publicFile(token, fileId)));
  } catch (e) {
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Datei nicht verfügbar." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
});
