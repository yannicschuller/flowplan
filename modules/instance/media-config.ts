// The optional media server of calls (#954): LiveKit. Without it calls stay
// a WebRTC mesh between the browsers (#952, at most 12 people, video only up
// to 6); with it every browser sends once to the media server, which passes
// the media on (an SFU), and the larger features light up: calls of up to
// CALLS_MAX_PARTICIPANTS people (default 100), recordings (LiveKit Egress),
// transcripts with an AI summary, webinars. Pure: environment only, no
// network (the proxy's content security policy reads it as well).
//
//   LIVEKIT_URL          the address browsers connect to (wss://…, ws:// only
//                        on localhost), e.g. wss://livekit.example.org
//   LIVEKIT_API_KEY      the key and secret of LiveKit's `keys:` – Flowplan
//   LIVEKIT_API_SECRET   signs the access tokens with them and checks the
//                        signature of LiveKit's webhooks. Environment only,
//                        never stored.
//   LIVEKIT_API_URL      where the server reaches LiveKit's API (optional;
//                        default: LIVEKIT_URL with http(s)://), e.g.
//                        http://livekit:7880 inside the Compose network
//   LIVEKIT_ROOM_PREFIX  (optional) for instances that share a LiveKit, e.g.
//                        "beta": its webhook reaches only one of them, which
//                        would put the other's people out as strangers
//   LIVEKIT_EGRESS=on    recordings with LiveKit Egress (it writes into a
//                        folder both containers share):
//   LIVEKIT_EGRESS_DIR     that folder as Flowplan sees it (required)
//   LIVEKIT_EGRESS_PATH    the same folder as the egress container sees it
//                          (default /out)
//   CALLS_MAX_PARTICIPANTS  people in one call with the media server
//                        (default 100, 2–5000); without it the mesh's 12.
//
// All three LIVEKIT_ variables or nothing: a half configuration is ignored
// (with one warning) and calls stay peer to peer.
import { CALL_MAX_PEOPLE } from "@/modules/shared/limits";

type Env = Record<string, string | undefined>;
export type MediaServerConfig = {
  // For the browsers (wss://…, without a trailing slash).
  url: string;
  // For the server's API calls (http(s)://…).
  apiUrl: string;
  apiKey: string;
  apiSecret: string;
  egress: { dir: string; path: string } | null;
  // Before every room's name on LiveKit ("" for none).
  roomPrefix?: string;
};

export const DEFAULT_MAX_PARTICIPANTS = 100;
export const MAX_PARTICIPANTS_CEILING = 5000;

let warned = false,
  warnedPrefix = false;
const trimmed = (v: string | undefined) => (v || "").trim().replace(/\/+$/, "");
const on = (v: string | undefined) => /^(1|on|true|yes)$/i.test((v || "").trim());

// A browser address of LiveKit: wss://host[:port][/path], or ws:// for a
// local test setup (localhost, 127.0.0.1).
export function mediaServerUrl(value: string | undefined): string | null {
  const raw = trimmed(value);
  if (!raw || raw.length > 300 || /\s/.test(raw)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "wss:" && !(url.protocol === "ws:" && local)) return null;
  return raw;
}

// Instances that share a LiveKit keep apart by it. Never like a call's id or
// the rooms of shared screens ("share.<id>").
export function mediaRoomPrefix(env: Env = process.env): string {
  const raw = (env.LIVEKIT_ROOM_PREFIX || "").trim();
  if (!raw) return "";
  if (/^[a-z][a-z0-9-]{0,29}$/.test(raw) && raw !== "share") return `${raw}.`;
  if (!warnedPrefix && env === process.env) {
    warnedPrefix = true;
    console.warn("LIVEKIT_ROOM_PREFIX is ignored: lower-case letters, digits and hyphens, starting with a letter, at most 30 characters, not \"share\".");
  }
  return "";
}

export function mediaServerConfig(env: Env = process.env): MediaServerConfig | null {
  const url = mediaServerUrl(env.LIVEKIT_URL);
  const apiKey = (env.LIVEKIT_API_KEY || "").trim();
  const apiSecret = (env.LIVEKIT_API_SECRET || "").trim();
  const any = !!(env.LIVEKIT_URL || apiKey || apiSecret);
  if (!url || !apiKey || !apiSecret) {
    if (any && !warned && env === process.env) {
      warned = true;
      console.warn("LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET must all be set (LIVEKIT_URL as wss://…): calls stay peer to peer.");
    }
    return null;
  }
  let apiUrl = trimmed(env.LIVEKIT_API_URL);
  if (!/^https?:\/\/[^\s/]+/.test(apiUrl)) apiUrl = url.replace(/^ws/, "http");
  const dir = trimmed(env.LIVEKIT_EGRESS_DIR);
  const egress = on(env.LIVEKIT_EGRESS) && dir.startsWith("/") ? { dir, path: trimmed(env.LIVEKIT_EGRESS_PATH) || "/out" } : null;
  return { url, apiUrl, apiKey, apiSecret, egress, roomPrefix: mediaRoomPrefix(env) };
}
export const mediaServerConfigured = (env: Env = process.env) => mediaServerConfig(env) !== null;

// How many people one call takes.
export function callMaxPeople(env: Env = process.env): number {
  if (!mediaServerConfigured(env)) return CALL_MAX_PEOPLE;
  const n = Number(env.CALLS_MAX_PARTICIPANTS);
  if (!env.CALLS_MAX_PARTICIPANTS || !Number.isFinite(n)) return DEFAULT_MAX_PARTICIPANTS;
  return Math.round(Math.min(MAX_PARTICIPANTS_CEILING, Math.max(2, n)));
}

// What browsers must be allowed to connect to (connect-src): LiveKit's
// signalling (wss) and its HTTP fallback for the connection check.
export function mediaServerOrigins(env: Env = process.env): string[] {
  const config = mediaServerConfig(env);
  if (!config) return [];
  const u = new URL(config.url);
  const http = u.protocol === "wss:" ? "https:" : "http:";
  return [`${u.protocol}//${u.host}`, `${http}//${u.host}`];
}

// The features of calls this instance offers. Without the media server
// they are shown greyed out, with a hint for the administrators.
export type CallFeatures = {
  mediaServer: boolean;
  maxPeople: number;
  recording: boolean;
  // Breakout rooms also work peer to peer (each room a small mesh).
  breakouts: true;
  webinar: boolean;
  // The instance has a media server, but this call runs peer to peer: who
  // started it has no plan with it (modules/calls/route.ts). `url`: the
  // instance's plans page (moreLimitsUrl), if it has one.
  plan?: { url: string | null };
};
export function callFeatures(env: Env = process.env): CallFeatures {
  const config = mediaServerConfig(env);
  return { mediaServer: !!config, maxPeople: callMaxPeople(env), recording: !!config?.egress, breakouts: true, webinar: !!config };
}
