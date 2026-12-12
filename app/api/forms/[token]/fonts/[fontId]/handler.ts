// A face uploaded for the look of the workspace a form belongs to (#196,
// modules/appearance/workspace-fonts.ts): only that workspace's faces, and only to whoever
// may open the form (internal forms: members of the workspace).
import { serverError } from "@/modules/platform/request-context";
import { activeUserFromRequest } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { getForm } from "@/modules/forms/forms";
import { fontResponse, workspaceFontFile } from "@/modules/appearance/workspace-fonts";
export async function GET(req: Request, { params }: { params: Promise<{ token: string; fontId: string }> }) {
  try {
    const { token, fontId } = await params;
    const form = await getForm(token, await activeUserFromRequest(req));
    return fontResponse(await workspaceFontFile(fontId, { workspaceOf: form.workspace_id }), !form.internal);
  } catch (e) {
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Schrift nicht verfügbar." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
}
export const HEAD = GET;
