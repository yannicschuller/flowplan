// LiveKit, the optional media server of calls (#954, modules/instance/
// media-config.ts): the access tokens Flowplan issues and the few calls of
// LiveKit's server API it makes. Rights stay in Flowplan: a token lets one
// person into one room, for a short while, with exactly the grants their
// right in the call gives (livekitGrant). Nobody gets room administration,
// recording or data channels – the call's chat, hands, Q&A and moderation
// go through Flowplan (modules/calls/store.ts), never peer to peer.
//
//   room       the call's id; a breakout room "<call id>.<n>"
//   identity   per device: the Flowplan account's id for the person's main
//              device, "<account id>:<device id>" for a device they added
//              beside it (modules/calls/store.ts "Devices"; the device id is a
//              random id, never the tab's) – deviceIdentity / identityOwner
//   name       the account's display name, as the others see it anyway
//   metadata   { person, device } – which person a device belongs to (no
//              e-mail, nothing else)
//   TTL        TOKEN_TTL_SECONDS (5 minutes): only needed to connect –
//              LiveKit renews a connected participant's token itself. A
//              browser that reconnects later asks Flowplan again
//              (POST /api/calls/token), with the rights checked again.
//
// The server API (RoomServiceClient, EgressClient) sits behind MediaServerApi
// so tests use a local stand-in (setMediaServerApi) and never the network.
import { errorMessage } from "@/modules/platform/error-message";
import { AccessToken, WebhookReceiver, type VideoGrant } from "livekit-server-sdk";
import { mediaServerConfig, type MediaServerConfig } from "@/modules/instance/media-config";
import { inside, mediaServerApi, outside, SOURCES, type MediaRole, type MediaServerApi } from "@/modules/instance/media-server-api";
export { mediaServerApi, setMediaServerApi, type EgressStarted, type MediaRole, type MediaServerApi } from "@/modules/instance/media-server-api";

export const TOKEN_TTL_SECONDS = 300;

// The room of a call, or of one of its breakout rooms (1 … n).
export const roomName = (callId: string, breakout = 0) => (breakout > 0 ? `${callId}.${breakout}` : callId);
export function parseRoomName(room: string): { callId: string; breakout: number } | null {
  const m = /^([0-9a-f-]{36})(?:\.(\d{1,2}))?$/.exec(room);
  return m ? { callId: m[1], breakout: m[2] ? Number(m[2]) : 0 } : null;
}

// What a participant may do in a room. Pure (tests/calls-media.test.ts):
//   speaker   sends microphone, camera and screen (with its sound)
//   listener  receives only – subscribe-only, nothing to publish
//   room      a meeting room (#1475, modules/displays/call-rooms.ts): microphone
//             and camera, no screen
//   screen    a laptop shared to a room's display (#1477, modules/displays/
//             share.ts): its screen only, and it receives nothing
export function livekitGrant(input: { room: string; speaker: boolean; role?: MediaRole }): VideoGrant {
  const role = input.role ?? "speaker";
  return {
    room: input.room,
    roomJoin: true,
    roomCreate: false,
    roomList: false,
    roomAdmin: false,
    roomRecord: false,
    canSubscribe: role !== "screen",
    canPublish: input.speaker,
    canPublishSources: input.speaker ? SOURCES[role] : [],
    canPublishData: false,
    canUpdateOwnMetadata: false,
    hidden: false,
    recorder: false,
  };
}

// Identities per device (modules/calls/identity.ts).
export { deviceIdentity, identityMetadata, identityOwner } from "./identity";

export async function livekitToken(
  input: { room: string; speaker: boolean; identity: string; name: string; metadata?: string; role?: MediaRole; ttl?: number },
  config: MediaServerConfig | null = mediaServerConfig(),
): Promise<string> {
  if (!config) throw new Error("No media server configured");
  const token = new AccessToken(config.apiKey, config.apiSecret, {
    identity: input.identity,
    name: input.name.slice(0, 200),
    ttl: input.ttl ?? TOKEN_TTL_SECONDS,
    ...(!!input.metadata && { metadata: input.metadata }),
  });
  token.addGrant(livekitGrant({ ...input, room: outside(input.room, config) }));
  return await token.toJwt();
}

// A call to LiveKit that must not fail the action around it (the state in
// Flowplan is what counts; LiveKit follows at the next token).
export async function bestEffort<T>(what: string, fn: (api: MediaServerApi) => Promise<T>) {
  const api = mediaServerApi();
  if (!api) return;
  try {
    await fn(api);
  } catch (error) {
    console.warn(`Media server: ${what} failed`, errorMessage(error) || "Unknown error");
  }
}

// ---- Webhooks ----

// LiveKit's notifications (POST /api/webhooks/livekit): signed with the API
// secret (a JWT in the Authorization header carrying the body's SHA-256),
// checked by the SDK's WebhookReceiver. Throws when the signature or the
// body's hash does not match.
export type MediaEvent = {
  event: string;
  room: string | null;
  identity: string | null;
  egress: { id: string; room: string; status: number; files: string[]; error: string } | null;
  createdAt: number;
};
export async function receiveMediaWebhook(body: string, auth: string | null, config: MediaServerConfig | null = mediaServerConfig()): Promise<MediaEvent> {
  if (!config) throw new Error("No media server configured");
  if (!auth) throw new Error("Missing signature");
  const event = await new WebhookReceiver(config.apiKey, config.apiSecret).receive(body, auth);
  const info = event.egressInfo;
  return {
    event: event.event,
    room: inside(event.room?.name ?? info?.roomName, config),
    identity: event.participant?.identity ?? null,
    egress: info
      ? {
          id: info.egressId,
          room: info.roomName,
          status: info.status,
          files: (info.fileResults ?? []).map((f) => f.filename).filter(Boolean),
          error: info.error || "",
        }
      : null,
    createdAt: Number(event.createdAt || 0) * 1000,
  };
}
