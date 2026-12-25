// PUT /api/mcp/upload/{token}: one file through a link of the MCP tool
// create_upload_link (#1751, lib/mcp-upload-links.ts), the raw file as the
// body. The link is the key: no session and no API token is read, and the
// refusals are in English, for the assistant that sends the file.
import { NextResponse } from "next/server";
import { HttpError, refuseWhileReadOnly } from "@/lib/auth";
import { withRequestLocale } from "@/lib/content-locale";
import { englishMessage } from "@/lib/i18n-errors";
import { receiveUploadLink } from "@/lib/mcp-upload-links";
import { serverError } from "@/lib/request-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export const PUT = withRequestLocale(async (req: Request, { params }: { params: Promise<{ token: string }> }) => {
  try {
    await refuseWhileReadOnly(req);
    return NextResponse.json(await receiveUploadLink(req, (await params).token), { headers });
  } catch (e) {
    if (e instanceof HttpError) return NextResponse.json({ error: englishMessage(e.message) }, { status: e.status, headers });
    console.error(e);
    return NextResponse.json({ error: englishMessage("Die Anfrage konnte nicht verarbeitet werden.") }, { status: serverError(e), headers });
  }
});
