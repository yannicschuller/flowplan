// A face uploaded for the look of the workspace a publication or share link
// belongs to (#196, modules/appearance/workspace-fonts.ts): only that workspace's faces,
// with the link's end date and password like everything served through it.
import { serverError } from "@/modules/platform/request-context";
import { publicTree } from "@/modules/publishing/publication";
import { recordScope } from "@/modules/publishing/record-share";
import { HttpError } from "@/modules/platform/http-error";
import { withShareRequest } from "@/modules/publishing/share-access";
import { fontResponse, workspaceFontFile } from "@/modules/appearance/workspace-fonts";
export async function GET(req: Request, { params }: { params: Promise<{ token: string; fontId: string }> }) {
  try {
    const { token, fontId } = await params;
    const file = await withShareRequest(req, async () => {
      // A shared record (modules/publishing/record-share.ts) shows its workspace's look too.
      const record = await recordScope(token);
      const workspaceId = record ? record.page.workspace_id : (await publicTree(token)).root.workspace_id;
      return await workspaceFontFile(fontId, { workspaceOf: workspaceId });
    });
    return fontResponse(file, true);
  } catch (e) {
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Schrift nicht verfügbar." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
}
export const HEAD = GET;
