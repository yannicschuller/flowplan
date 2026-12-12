// The preview of an HTML file on a published page or shared record (#398,
// modules/viewers/html-preview.ts), with the same checks as the file's download there
// (../handler.ts, modules/publishing/publication.ts publicFile).
import { serverError } from "@/modules/platform/request-context";
import { publicFile } from "@/modules/publishing/publication";
import { htmlPreviewResponse } from "@/modules/viewers/html-preview";
import { HttpError } from "@/modules/platform/http-error";
import { withShareRequest } from "@/modules/publishing/share-access";
export async function GET(
  req: Request,
  { params }: { params: Promise<{ token: string; fileId: string }> },
) {
  try {
    const { token, fileId } = await params;
    return await htmlPreviewResponse(req, await withShareRequest(req, async () => await publicFile(token, fileId)));
  } catch (e) {
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Datei nicht verfügbar." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
}
export const HEAD = GET;
