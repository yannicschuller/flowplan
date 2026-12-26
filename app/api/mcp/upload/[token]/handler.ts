// PUT /api/mcp/upload/{token}: one file through a link of the MCP tool
// create_upload_link (#1751, modules/mcp/mcp-upload-links.ts), the raw file as the
// body. The link is the key: no session and no API token is read, and the
// refusals are in English, for the assistant that sends the file.
import { refuseWhileReadOnly } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { englishMessage } from "@/modules/i18n/i18n-errors";
import { receiveUploadLink } from "@/modules/mcp/mcp-upload-links";
import { serverError } from "@/modules/platform/request-context";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export const PUT = withRequestLocale(async (req: Request, { params }: { params: Promise<{ token: string }> }) => {
  try {
    await refuseWhileReadOnly(req);
    return Response.json(await receiveUploadLink(req, (await params).token), { headers });
  } catch (e) {
    if (e instanceof HttpError) return Response.json({ error: englishMessage(e.message) }, { status: e.status, headers });
    console.error(e);
    return Response.json({ error: englishMessage("Die Anfrage konnte nicht verarbeitet werden.") }, { status: serverError(e), headers });
  }
});
