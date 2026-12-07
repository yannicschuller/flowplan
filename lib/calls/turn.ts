// How the browsers of a call find each other (#952): ICE servers for
// RTCPeerConnection, from the environment only.
//
//   STUN_URLS    comma-separated stun: addresses. Unset: the TURN server's
//                own address when TURN is configured (coturn answers STUN
//                too), else stun:stun.l.google.com:19302. "none": no STUN
//                (peers in one network only). Google's STUN server sees
//                the IP addresses of the people calling: the browsers
//                and the administration say so (`googleStun`, the
//                recommendation "calls-stun").
//   TURN_URLS    comma-separated turn:/turns: addresses of a TURN server
//                (coturn of the Compose profile `calls`), e.g.
//                "turn:turn.example.org:3478?transport=udp,turns:turn.example.org:5349".
//   TURN_SECRET  coturn's static-auth-secret (use-auth-secret): Flowplan
//                hands out time-limited credentials in coturn's REST style
//                – username "<expiry>:<random>", password
//                base64(HMAC-SHA1(secret, username)) – never the secret.
//   TURN_TTL     how long those credentials hold, in seconds (default
//                43200, 12 hours; 600 to 172800).
// The username carries no account: coturn's log learns nothing about who
// called. Without TURN_SECRET the TURN addresses are left out (and a
// warning names it once): there is no static password to hand out.
import { createHmac, randomBytes } from "node:crypto";

export type IceServer = { urls: string[]; username?: string; credential?: string };
// `googleStun`: Google's STUN server is among them – it learns the IP
// addresses of the people calling (the call's settings say so).
export type IceConfig = { iceServers: IceServer[]; turn: boolean; expiresAt: number | null; googleStun: boolean };

export const DEFAULT_STUN = "stun:stun.l.google.com:19302";
export const DEFAULT_TURN_TTL = 43_200;
const MIN_TTL = 600;
const MAX_TTL = 172_800;
// Google's public STUN servers (stun.l.google.com, stun1 … stun4.l.google.com).
export const isGoogleStun = (url: string) => /^stuns?:stun\d?\.l\.google\.com(:\d{1,5})?(\?.*)?$/i.test(url.trim());

type Env = Record<string, string | undefined>;

// The addresses of one variable: trimmed, of the allowed schemes, without
// spaces, credentials or anything that is not an ICE address.
export function iceUrls(value: string | undefined, schemes: readonly string[]): string[] {
  if (!value) return [];
  const out: string[] = [];
  for (const raw of value.split(",")) {
    const url = raw.trim();
    if (!url || url.length > 300 || /[\s@]/.test(url)) continue;
    const scheme = url.slice(0, url.indexOf(":"));
    if (!schemes.includes(scheme)) continue;
    // host[:port][?transport=udp|tcp]
    if (!/^[a-z]+:(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]+)(:\d{1,5})?(\?transport=(udp|tcp))?$/.test(url)) continue;
    if (!out.includes(url)) out.push(url);
  }
  return out;
}
// coturn's REST credentials for `secret`, valid until `expiry` (seconds).
export function turnCredentials(secret: string, expiry: number, nonce = randomBytes(8).toString("hex")) {
  const username = `${expiry}:${nonce}`;
  return { username, credential: createHmac("sha1", secret).update(username).digest("base64") };
}
export function turnTtl(env: Env = process.env) {
  const value = Number(env.TURN_TTL);
  if (!env.TURN_TTL || !Number.isFinite(value)) return DEFAULT_TURN_TTL;
  return Math.round(Math.min(MAX_TTL, Math.max(MIN_TTL, value)));
}

let warned = false;
// What the browser of one participant gets when joining.
export function iceConfig(env: Env = process.env, now = Date.now()): IceConfig {
  const turnUrls = iceUrls(env.TURN_URLS, ["turn", "turns"]);
  const secret = env.TURN_SECRET || "";
  const turn = turnUrls.length > 0 && secret.length > 0;
  if (turnUrls.length && !secret && !warned) {
    warned = true;
    console.warn("TURN_URLS is set without TURN_SECRET: calls use STUN only.");
  }
  const servers: IceServer[] = [];
  const stunSetting = (env.STUN_URLS || "").trim();
  const stun =
    stunSetting.toLowerCase() === "none"
      ? []
      : stunSetting
        ? iceUrls(stunSetting, ["stun", "stuns"])
        : turn
          ? [...new Set(turnUrls.filter((u) => u.startsWith("turn:")).map((u) => `stun:${u.slice(5).replace(/\?.*$/, "")}`))]
          : [DEFAULT_STUN];
  if (stun.length) servers.push({ urls: stun });
  let expiresAt: number | null = null;
  if (turn) {
    const expiry = Math.floor(now / 1000) + turnTtl(env);
    expiresAt = expiry * 1000;
    servers.push({ urls: turnUrls, ...turnCredentials(secret, expiry) });
  }
  return { iceServers: servers, turn, expiresAt, googleStun: stun.some(isGoogleStun) };
}
// Whether calls of this instance reach Google's STUN server: with the media
// server (LiveKit) the browsers use its ICE servers instead of these.
export function googleStunUsed(mediaServer: boolean, env: Env = process.env) {
  return !mediaServer && iceConfig(env).googleStun;
}
