// Incoming chat webhooks (#1234, modules/chat/chat-webhooks.ts): POST
// /api/chat/webhooks/<token>, Slack-compatible – the token in the address is
// the only authorization (no session, no API token, no cookies read).
// Answers plain text: "ok", or Slack's error words. Only on the app's own
// address: the address for public pages (also refused in
// app/api/[...path]/route.ts) and custom domains answer 404. The token is
// never logged.
import { refuseWhileReadOnly } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { readBodyLimited } from "@/modules/platform/request-body";
import { onPublicHost, PUBLIC_HOST_HEADER, requestHost } from "@/modules/publishing/public-pages";
import { CUSTOM_HOST_HEADER } from "@/modules/publishing/custom-domain-routing";
import { receiveWebhook, WEBHOOK_BODY_BYTES } from "@/modules/chat/chat-webhooks";

export const dynamic = "force-dynamic";

const plain = (status: number, body: string, retryAfter?: number) =>
  new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", ...(retryAfter ? { "Retry-After": String(retryAfter) } : {}) },
  });

// The app's own address: not the public pages' address, not a custom domain.
async function appHostOnly(req: Request) {
  const host = req.headers.get("host");
  if (onPublicHost(host)) return false;
  if (req.headers.get(CUSTOM_HOST_HEADER) || req.headers.get(PUBLIC_HOST_HEADER)) return false;
  const name = requestHost(host);
  if (!name) return true;
  const { hostState } = await import("@/modules/publishing/custom-domains");
  return (await hostState(name)).status === "none";
}

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    if (!(await appHostOnly(req))) return plain(404, "no_service");
    await refuseWhileReadOnly(req);
    const { token } = await params;
    const body = await readBodyLimited(req, WEBHOOK_BODY_BYTES);
    const result = await receiveWebhook(token, req.headers.get("content-type"), body);
    return plain(result.status, result.body, result.retryAfter);
  } catch (e) {
    if (e instanceof HttpError) return plain(e.status, e.status === 413 ? "payload_too_large" : e.status === 423 ? "service_unavailable" : "invalid_payload");
    // The error only: the request (with its token) stays out of the log.
    console.error("Chat webhook delivery failed:", e instanceof Error ? e.message : "unknown error");
    return plain(500, "internal_error");
  }
}
