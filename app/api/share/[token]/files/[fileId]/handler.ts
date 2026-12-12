import { serverError } from "@/modules/platform/request-context";
import { publicFile } from "@/modules/publishing/publication";
import { fileResponse } from "@/modules/files/file-response";
import { HttpError } from "@/modules/platform/http-error";
import { withShareRequest } from "@/modules/publishing/share-access";
export async function GET(
  req: Request,
  { params }: { params: Promise<{ token: string; fileId: string }> },
) {
  try {
    const { token, fileId } = await params;
    return await fileResponse(req, await withShareRequest(req, async () => await publicFile(token, fileId)));
  } catch (e) {
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Datei nicht verfügbar." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
}
export const HEAD = GET;
