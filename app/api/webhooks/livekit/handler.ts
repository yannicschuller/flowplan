import { refuseWhileReadOnly } from "@/modules/auth/auth";
import { HttpError } from "@/modules/platform/http-error";
import { readTextLimited } from "@/modules/platform/request-body";
import { serverError } from "@/modules/platform/request-context";
import { mediaServerConfig } from "@/modules/instance/media-config";
import { receiveMediaWebhook } from "@/modules/calls/livekit";
import { onMediaEvent } from "@/modules/calls/recording";
// A first workspace copies the starter content, workflow pages included (modules/platform/workflow-page-hooks.ts).
import "@/modules/workflows/store";

// LiveKit's webhooks (#954, modules/calls/livekit.ts): no session – the
// signature (a JWT signed with LIVEKIT_API_SECRET over the body's SHA-256,
// checked by the SDK's WebhookReceiver) proves the sender. Without a media
// server the address does not exist. Egresses (recordings) and people in
// rooms are followed in modules/calls/recording.ts onMediaEvent.
export async function POST(req: Request) {
  try {
    if (!mediaServerConfig()) throw new HttpError(404, "Nicht gefunden.");
    // Not during an instance move (modules/instance/instance-read-only.ts): LiveKit retries.
    await refuseWhileReadOnly(req);
    const body = await readTextLimited(req, 1_000_000);
    let event;
    try {
      event = await receiveMediaWebhook(body, req.headers.get("authorization"));
    } catch {
      throw new HttpError(401, "Ungültige Signatur.");
    }
    return Response.json(await onMediaEvent(event));
  } catch (e) {
    return Response.json(
      { error: e instanceof HttpError ? e.message : "Webhook konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
}
