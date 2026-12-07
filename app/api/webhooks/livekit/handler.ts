import { NextResponse } from "next/server";
import { HttpError, refuseWhileReadOnly } from "@/lib/auth";
import { readTextLimited } from "@/lib/request-body";
import { serverError } from "@/lib/request-context";
import { mediaServerConfig } from "@/lib/calls/media-config";
import { receiveMediaWebhook } from "@/lib/calls/livekit";
import { onMediaEvent } from "@/lib/calls/recording";

// LiveKit's webhooks (#954, lib/calls/livekit.ts): no session – the
// signature (a JWT signed with LIVEKIT_API_SECRET over the body's SHA-256,
// checked by the SDK's WebhookReceiver) proves the sender. Without a media
// server the address does not exist. Egresses (recordings) and people in
// rooms are followed in lib/calls/recording.ts onMediaEvent.
export async function POST(req: Request) {
  try {
    if (!mediaServerConfig()) throw new HttpError(404, "Nicht gefunden.");
    // Not during an instance move (lib/instance-read-only.ts): LiveKit retries.
    await refuseWhileReadOnly(req);
    const body = await readTextLimited(req, 1_000_000);
    let event;
    try {
      event = await receiveMediaWebhook(body, req.headers.get("authorization"));
    } catch {
      throw new HttpError(401, "Ungültige Signatur.");
    }
    return NextResponse.json(await onMediaEvent(event));
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof HttpError ? e.message : "Webhook konnte nicht verarbeitet werden." },
      { status: e instanceof HttpError ? e.status : serverError(e) },
    );
  }
}
