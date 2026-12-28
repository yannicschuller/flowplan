// The apps that ask to be connected (#1862, lib/oauth.ts): who they are and
// where they may send people back to. Two ways, as the MCP specification
// (2026-07-28, basic/authorization/client-registration) has them:
//
// - Client ID Metadata Documents: the client_id is an https address with a
//   JSON document about the app. It is fetched when a signed-in person opens
//   the consent page, never stored, and kept in memory for an hour at most.
// - Dynamic registration (RFC 7591) for older apps: anyone may register, so
//   it is limited and what nobody uses goes again.
//
// Every app is a public client: no secret, PKCE instead. An app names itself
// as it likes; the only thing Flowplan can vouch for is the host it sends
// people to, so that is what the consent page shows (redirectHost).
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { allow } from "./action-limits";
import { one, run } from "./db";
import { safeSend } from "./safe-fetch";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
export const MAX_REDIRECTS = 10;
const MAX_URI = 1000;
// All addresses of one registration together: what strangers may store.
const MAX_URIS = 3000;
const MAX_NAME = 80;
// Registrations: per address and for the whole instance, per hour.
export const REGISTRATIONS_PER_ADDRESS = 20;
export const REGISTRATIONS_PER_HOUR = 300;
// A registration nobody ever used goes after a day, one without a
// connection 90 days after its last use.
const UNUSED = DAY;
const FORGOTTEN = 90 * DAY;
// Documents: size, time, and how long one is kept in memory.
const DOCUMENT_BYTES = 16 * 1024;
const DOCUMENT_TIMEOUT = 5000;
const DOCUMENT_TTL = 5 * 60_000;
const DOCUMENT_MAX_TTL = HOUR;
const DOCUMENTS_PER_MINUTE = 30;

// An answer of the token, registration and revocation endpoints (RFC 6749
// §5.2, RFC 7591 §3.2.2): English, for the app's developers.
export class OAuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export type OAuthClient = { id: string; name: string; redirectUris: string[]; registered: boolean };

const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);
export const isLoopback = (url: URL) => LOOPBACK.has(url.hostname);
// https, or http on the person's own device ("All redirect URIs MUST be
// either localhost or use HTTPS"): no app schemes, credentials or fragments.
function redirectUrl(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > MAX_URI || /[\s\\\u0000-\u001f\u007f]/.test(value) || value.includes("#")) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.username || url.password || !url.hostname) return null;
  return url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url)) ? url : null;
}
export const validRedirect = (value: unknown): value is string => !!redirectUrl(value);
// Where a redirect address leads, for people: its host, or null for a
// program on their own device.
export function redirectHost(uri: string): string | null {
  const url = new URL(uri);
  return isLoopback(url) ? null : url.host;
}
// The address an app asks for is one it named, character for character. Only
// a program on the person's device may take another port, which it gets from
// the system each time (RFC 8252 §7.3).
export function redirectAllowed(asked: unknown, named: readonly string[]): asked is string {
  const url = redirectUrl(asked);
  if (!url) return false;
  if (named.includes(asked as string)) return true;
  if (url.protocol !== "http:") return false;
  const withoutPort = (value: string) => {
    const u = redirectUrl(value);
    if (!u || u.protocol !== "http:") return null;
    u.port = "";
    return u.href;
  };
  const wanted = withoutPort(asked as string);
  return named.some((uri) => withoutPort(uri) === wanted);
}
// A name for people: one line without invisible or direction-changing
// characters; the host when nothing is left.
export function cleanName(value: unknown, fallback: string) {
  const name = typeof value === "string" ? [...value.replace(/[\p{C}\p{Z}]+/gu, " ").trim()].slice(0, MAX_NAME).join("").trim() : "";
  return name || fallback;
}
const nameFor = (value: unknown, redirectUris: string[]) => cleanName(value, redirectHost(redirectUris[0]) ?? "MCP");

// ---- Registration (RFC 7591) ----

const registration = z.object({
  redirect_uris: z.array(z.unknown()).min(1).max(MAX_REDIRECTS),
  client_name: z.unknown().optional(),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
});
export async function registerClient(input: unknown, address: string, now = Date.now()) {
  if ((address && !allow(`oauth-register:${address}`, REGISTRATIONS_PER_ADDRESS, HOUR, now)) || !allow("oauth-register", REGISTRATIONS_PER_HOUR, HOUR, now))
    throw new OAuthError(429, "temporarily_unavailable", "Too many registrations. Please try again later.");
  const parsed = registration.safeParse(input);
  if (!parsed.success) throw new OAuthError(400, "invalid_client_metadata", `redirect_uris is required, with at most ${MAX_REDIRECTS} addresses.`);
  const { redirect_uris: uris, grant_types: grants, response_types: responses } = parsed.data;
  if (!uris.every(validRedirect)) throw new OAuthError(400, "invalid_redirect_uri", "Every redirect URI has to be https, or http on 127.0.0.1, [::1] or localhost, without a fragment.");
  if (uris.join("").length > MAX_URIS) throw new OAuthError(400, "invalid_client_metadata", `The redirect URIs together may have at most ${MAX_URIS} characters.`);
  if ((grants && !grants.includes("authorization_code")) || (responses && !responses.includes("code")))
    throw new OAuthError(400, "invalid_client_metadata", "Only the authorization code grant is supported.");
  await run(
    `DELETE FROM oauth_clients WHERE ((last_used_at IS NULL AND created_at<?) OR last_used_at<?)
       AND NOT EXISTS(SELECT 1 FROM oauth_connections c WHERE c.client_id=oauth_clients.id)`,
    now - UNUSED,
    now - FORGOTTEN,
  );
  const id = `app_${randomBytes(18).toString("base64url")}`;
  const redirectUris = [...new Set(uris as string[])];
  const name = nameFor(parsed.data.client_name, redirectUris);
  await run("INSERT INTO oauth_clients(id,name,redirect_uris,created_at) VALUES(?,?,?,?)", id, name, JSON.stringify(redirectUris), now);
  return {
    client_id: id,
    client_id_issued_at: Math.floor(now / 1000),
    client_name: name,
    redirect_uris: redirectUris,
    // What it gets, whatever it asked for: a public client.
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
  };
}

// ---- Client ID Metadata Documents ----

// Replaced in tests, which have no https server of their own.
export const documentRequest = {
  send: (url: string) =>
    safeSend(url, "", { accept: "application/json", "user-agent": "Flowplan" }, { method: "GET", timeout: DOCUMENT_TIMEOUT, totalTimeout: DOCUMENT_TIMEOUT, maxBytes: DOCUMENT_BYTES + 1 }),
};
const documents = new Map<string, { until: number; client: OAuthClient }>();
export const forgetDocuments = () => documents.clear();

// An https address with a path, without credentials, fragment or dot
// segments: exactly as the app wrote it.
export function documentAddress(clientId: string): boolean {
  if (!clientId.startsWith("https://") || clientId.length > MAX_URI || clientId.includes("#")) return false;
  try {
    const url = new URL(clientId);
    return url.href === clientId && url.pathname !== "/" && !url.username && !url.password;
  } catch {
    return false;
  }
}
function documentTtl(header: string | undefined) {
  if (!header) return DOCUMENT_TTL;
  if (/\bno-(store|cache)\b/i.test(header)) return 0;
  const age = /\bmax-age=(\d{1,9})\b/i.exec(header);
  return age ? Math.min(Number(age[1]) * 1000, DOCUMENT_MAX_TTL) : DOCUMENT_TTL;
}
export type ClientProblem = "unknown" | "unreachable" | "invalid" | "busy";
async function documentClient(clientId: string, userId: string, now: number): Promise<OAuthClient | ClientProblem> {
  const kept = documents.get(clientId);
  if (kept && kept.until > now) return kept.client;
  if (!allow(`oauth-document:${userId}`, DOCUMENTS_PER_MINUTE, 60_000, now)) return "busy";
  let answer: Awaited<ReturnType<typeof documentRequest.send>>;
  try {
    answer = await documentRequest.send(clientId);
  } catch {
    return "unreachable";
  }
  // Redirects are not followed: the address has to hold the document itself.
  if (answer.status !== 200) return "unreachable";
  if (Buffer.byteLength(answer.body) > DOCUMENT_BYTES) return "invalid";
  let document: Record<string, unknown>;
  try {
    document = JSON.parse(answer.body) as Record<string, unknown>;
  } catch {
    return "invalid";
  }
  if (!document || typeof document !== "object" || document.client_id !== clientId || typeof document.client_name !== "string") return "invalid";
  const uris = document.redirect_uris;
  if (!Array.isArray(uris) || !uris.length || uris.length > 100) return "invalid";
  // Addresses Flowplan does not send anybody to (an app's own scheme) are
  // left out; the others still work.
  const redirectUris = uris.filter(validRedirect);
  if (!redirectUris.length) return "invalid";
  const client = { id: clientId, name: nameFor(document.client_name, redirectUris), redirectUris, registered: false };
  const ttl = documentTtl(answer.headers["cache-control"]);
  if (ttl) {
    if (documents.size >= 500) documents.delete(documents.keys().next().value!);
    documents.set(clientId, { until: now + ttl, client });
  }
  return client;
}

// The app behind a client_id. userId: who is asking, signed in – nobody
// else makes this server fetch an address.
export async function clientOf(clientId: unknown, userId: string, now = Date.now()): Promise<OAuthClient | ClientProblem> {
  if (typeof clientId !== "string") return "unknown";
  if (clientId.includes(":")) return documentAddress(clientId) ? await documentClient(clientId, userId, now) : "unknown";
  if (!/^app_[A-Za-z0-9_-]{24}$/.test(clientId)) return "unknown";
  const row = await one<{ id: string; name: string; redirect_uris: string }>("SELECT id,name,redirect_uris FROM oauth_clients WHERE id=?", clientId);
  return row ? { id: row.id, name: row.name, redirectUris: JSON.parse(row.redirect_uris) as string[], registered: true } : "unknown";
}
