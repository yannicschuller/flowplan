// Apps that connect by signing in (#1862): ChatGPT and other MCP clients get
// /api/mcp without a personal API token. Flowplan is both the protected
// resource and the authorization server, as the MCP specification
// (2026-07-28, basic/authorization) describes it: OAuth 2.1 with the
// authorization code grant and PKCE S256 for public clients, and nothing
// else. The apps themselves: lib/oauth-clients.ts.
//
// 1. /api/mcp answers 401 and names the metadata (protectedResource,
//    authorizationServer below).
// 2. The app opens /oauth/authorize in the browser. Signed in, the person
//    sees the consent page (checkRequest), chooses "Nur lesen" or "Lesen und
//    schreiben", and decide() makes a code – never a redirect before that,
//    not even for an error: anyone may register an app, so it would send
//    people wherever somebody likes.
// 3. The app redeems the code (redeem) for an access and a refresh token.
//
// A connection is a row in api_tokens – name, scope, person, last use, end –
// with its app in oauth_connections. So it has the rights and the one
// identity of a personal token (lib/api-tokens.ts, identityOf; what a scope
// means is decided in lib/mcp.ts, `may`), and whatever ends such a row ends
// the connection with everything below it: "Trennen", the administration's
// "Offene Zugänge", deleting or merging the account. Like a personal token
// it outlives a password change and "sign out everywhere" and rests while
// the account is disabled.
//
// The tokens work at /api/mcp only (appIdentity, called there and nowhere
// else): everywhere else fpo_… is no token at all.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { allow } from "./action-limits";
import { apiTokenIdentity, noteTokenUse } from "./api-tokens";
import { appUrl, HttpError } from "./auth";
import { all, id, lockFor, one, run, transaction } from "./db";
import { instanceSettings } from "./instance-settings";
import { clientOf, isLoopback, OAuthError, redirectAllowed, redirectHost, type ClientProblem, type OAuthClient } from "./oauth-clients";
import { securityEvent } from "./security-events";
import type { Identity } from "./types";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const CODE_LIFE = 2 * MINUTE;
export const ACCESS_LIFE = 60 * MINUTE;
// From the last renewal on: an app unused for so long has to ask again.
export const REFRESH_LIFE = 90 * DAY;
// How long the refresh token just replaced still answers (see refresh).
export const REFRESH_GRACE = MINUTE;
// Older refresh tokens are remembered so long, to recognise them.
const RETIRED = 30 * DAY;
export const MAX_CONNECTIONS = 50;
export type AppScope = "read" | "write";
const SCOPES = ["read", "write"];
// What a scope is called in a token answer: "write" includes "read".
const scopeText = (scope: AppScope) => (scope === "write" ? "read write" : "read");

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const secret = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

// ---- Addresses and metadata ----

export const issuer = () => new URL(appUrl()).origin;
export const mcpResource = () => `${issuer()}/api/mcp`;
const resourceMetadata = () => `${issuer()}/.well-known/oauth-protected-resource/api/mcp`;
// The specification wants https for everything here; without it (except on
// the machine itself) there is no signing in for apps.
export const secureAddress = () => {
  const url = new URL(appUrl());
  return url.protocol === "https:" || isLoopback(url);
};
export const connectedAppsOn = async () => secureAddress() && (await instanceSettings()).connectedApps;
// The same address in another spelling: the host's case, a slash at the end.
function isResource(value: string) {
  try {
    const url = new URL(value);
    return !url.search && !url.hash && `${url.origin}${url.pathname.replace(/\/$/, "")}` === mcpResource();
  } catch {
    return false;
  }
}
// RFC 9728.
export const protectedResource = () => ({
  resource: mcpResource(),
  authorization_servers: [issuer()],
  scopes_supported: SCOPES,
  bearer_methods_supported: ["header"],
  resource_name: "Flowplan",
});
// RFC 8414, RFC 9207 (iss) and the Client ID Metadata Documents.
export const authorizationServer = () => ({
  issuer: issuer(),
  authorization_endpoint: `${issuer()}/oauth/authorize`,
  token_endpoint: `${issuer()}/api/oauth/token`,
  registration_endpoint: `${issuer()}/api/oauth/register`,
  revocation_endpoint: `${issuer()}/api/oauth/revoke`,
  scopes_supported: SCOPES,
  response_types_supported: ["code"],
  response_modes_supported: ["query"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  token_endpoint_auth_methods_supported: ["none"],
  revocation_endpoint_auth_methods_supported: ["none"],
  code_challenge_methods_supported: ["S256"],
  authorization_response_iss_parameter_supported: true,
  client_id_metadata_document_supported: true,
});
// WWW-Authenticate of /api/mcp: where to sign in, only while that is possible.
export async function challenge(error?: "invalid_token" | "insufficient_scope") {
  const parts = ['Bearer realm="flowplan"'];
  if (await connectedAppsOn())
    parts.push(...(error ? [`error="${error}"`] : []), `resource_metadata="${resourceMetadata()}"`, `scope="${error === "insufficient_scope" ? "read write" : "read"}"`);
  return parts.join(", ");
}

// ---- The request of an app, for the consent page ----

export const REQUEST_FIELDS = ["response_type", "client_id", "redirect_uri", "scope", "state", "code_challenge", "code_challenge_method", "resource"] as const;
export type RawRequest = Partial<Record<(typeof REQUEST_FIELDS)[number], string>>;
const MAX_STATE = 2048;
// "off": switched off or no https · "client…": which app is asking is not
// known · "redirect": it asks for an address it never named · "request":
// known app, but the request is not one Flowplan answers.
export type RequestProblem = "off" | "request" | "redirect" | `client-${ClientProblem}`;
export type CheckedRequest =
  | { ok: true; client: OAuthClient; host: string | null; request: Required<Pick<RawRequest, "client_id" | "redirect_uri" | "code_challenge">> & { state?: string } }
  | { ok: false; problem: RequestProblem; detail?: string };

// The request's own fields from an address; one that comes twice counts as
// none, so no two readers can take different ones.
export function requestFields(params: Record<string, string | string[] | undefined>): RawRequest {
  return Object.fromEntries(REQUEST_FIELDS.flatMap((name) => (typeof params[name] === "string" ? [[name, params[name]]] : []))) as RawRequest;
}

export async function checkRequest(raw: RawRequest, user: Pick<Identity, "id">, now = Date.now()): Promise<CheckedRequest> {
  if (!(await connectedAppsOn())) return { ok: false, problem: "off" };
  const client = await clientOf(raw.client_id, user.id, now);
  if (typeof client === "string") return { ok: false, problem: `client-${client}` };
  if (!redirectAllowed(raw.redirect_uri, client.redirectUris)) return { ok: false, problem: "redirect" };
  const wrong = (detail: string): CheckedRequest => ({ ok: false, problem: "request", detail });
  if (raw.response_type !== "code") return wrong("response_type=code");
  if (raw.code_challenge_method !== "S256" || !/^[A-Za-z0-9_-]{43}$/.test(raw.code_challenge || "")) return wrong("code_challenge, code_challenge_method=S256");
  // Without one: the only resource there is.
  if (raw.resource !== undefined && !isResource(raw.resource)) return wrong(`resource=${mcpResource()}`);
  if ((raw.state || "").length > MAX_STATE) return wrong("state");
  return {
    ok: true,
    client,
    host: redirectHost(raw.redirect_uri),
    request: { client_id: client.id, redirect_uri: raw.redirect_uri, code_challenge: raw.code_challenge!, ...(raw.state !== undefined ? { state: raw.state } : {}) },
  };
}

const decision = z.object({
  request: z.partialRecord(z.enum(REQUEST_FIELDS), z.string().max(4000)),
  approve: z.boolean(),
  scope: z.enum(["read", "write"]).default("read"),
  // Whom the page showed: signed in as somebody else since, nobody consents.
  account: z.string().max(100),
});
// The person's decision; answers the address to go on to. The caller made
// sure of the session and that the request is the page's own (checkOrigin).
export async function decide(user: Identity, input: unknown, headers?: Headers, now = Date.now()): Promise<{ redirect: string }> {
  if (user.apiScope || user.twoFactorSetup) throw new HttpError(403, "Bitte melde dich zuerst im Browser an.");
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar.");
  const b = decision.parse(input);
  if (b.account !== user.id) throw new HttpError(409, "Du bist inzwischen mit einem anderen Konto angemeldet. Lade die Seite neu.");
  const checked = await checkRequest(b.request, user, now);
  if (!checked.ok) throw new HttpError(400, "Diese Anfrage gilt nicht mehr. Starte die Verbindung in der App noch einmal.");
  if (!allow(`oauth-consent:${user.id}`, 30, MINUTE, now)) throw new HttpError(429, "Zu viele Anfragen. Bitte warte eine Minute.");
  const { client, request, host } = checked;
  const back = new URL(request.redirect_uri);
  // Added to a query the app's address may already have (RFC 6749 §3.1.2).
  if (!b.approve) back.searchParams.set("error", "access_denied");
  else {
    const code = secret("fpg");
    await transaction(async () => {
      await lockFor(`api-tokens:${user.id}`);
      const count = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM api_tokens t JOIN oauth_connections c ON c.token_id=t.id WHERE t.user_id=? AND t.expires_at>?", user.id, now))?.n || 0);
      if (count >= MAX_CONNECTIONS) throw new HttpError(409, "Höchstens 50 verbundene Apps pro Person. Trenne zuerst eine unter Einstellungen → API & KI-Assistenten.");
      await run("DELETE FROM oauth_codes WHERE expires_at<?", now - DAY);
      await run(
        "INSERT INTO oauth_codes(code_hash,user_id,client_id,name,redirect_uri,challenge,scope,resource,expires_at) VALUES(?,?,?,?,?,?,?,?,?)",
        digest(code), user.id, client.id, client.name, request.redirect_uri, request.code_challenge, b.scope, mcpResource(), now + CODE_LIFE,
      );
      if (client.registered) await run("UPDATE oauth_clients SET last_used_at=? WHERE id=?", now, client.id);
      securityEvent("account.app_connected", { actorId: user.id, headers, detail: `${b.scope} ${host ?? "localhost"} ${client.name}` });
    });
    back.searchParams.set("code", code);
  }
  if (request.state !== undefined) back.searchParams.set("state", request.state);
  back.searchParams.set("iss", issuer());
  return { redirect: back.href };
}

// ---- Tokens ----

type Params = Record<string, string | undefined>;
const invalidGrant = () => new OAuthError(400, "invalid_grant", "The code or refresh token is invalid, expired or was already used.");
export type TokenAnswer = { access_token: string; token_type: "Bearer"; expires_in: number; refresh_token: string; scope: string };

export async function tokenAnswer(params: Params, now = Date.now()): Promise<TokenAnswer> {
  if (!(await connectedAppsOn())) throw new OAuthError(404, "invalid_request", "Connecting apps by signing in is not available here.");
  if (params.client_secret || params.client_assertion) throw new OAuthError(401, "invalid_client", "Only public clients are supported (token_endpoint_auth_method none, with PKCE).");
  if (!params.client_id) throw new OAuthError(400, "invalid_request", "client_id is required.");
  if (params.resource !== undefined && !isResource(params.resource)) throw new OAuthError(400, "invalid_target", `The only resource is ${mcpResource()}.`);
  if (params.grant_type === "authorization_code") return await redeem(params, now);
  if (params.grant_type === "refresh_token") return await refresh(params, now);
  throw new OAuthError(400, "unsupported_grant_type", "Use authorization_code or refresh_token.");
}

async function issue(connectionId: string, scope: AppScope, generation: number, now: number): Promise<TokenAnswer> {
  const access = secret("fpo"),
    renewal = secret("fpr");
  for (const [token, kind, life] of [[access, "access", ACCESS_LIFE], [renewal, "refresh", REFRESH_LIFE]] as const)
    await run("INSERT INTO oauth_tokens(token_hash,connection_id,kind,generation,created_at,expires_at) VALUES(?,?,?,?,?,?)", digest(token), connectionId, kind, generation, now, now + life);
  return { access_token: access, token_type: "Bearer", expires_in: ACCESS_LIFE / 1000, refresh_token: renewal, scope: scopeText(scope) };
}
// Everything of the connection goes with its row in api_tokens.
async function endConnection(connectionId: string, userId: string, why: string, severity: "info" | "warn" = "info") {
  if ((await run("DELETE FROM api_tokens WHERE id=? AND EXISTS(SELECT 1 FROM oauth_connections c WHERE c.token_id=api_tokens.id)", connectionId)).changes)
    securityEvent("account.app_disconnected", { actorId: userId, severity, detail: why });
}

type CodeRow = { user_id: string; client_id: string; name: string; redirect_uri: string; challenge: string; scope: AppScope; resource: string; expires_at: number; used: number; connection_id: string | null };
async function redeem(params: Params, now: number): Promise<TokenAnswer> {
  const hash = digest(params.code || "");
  const read = async () => await one<CodeRow>("SELECT user_id,client_id,name,redirect_uri,challenge,scope,resource,expires_at,used,connection_id FROM oauth_codes WHERE code_hash=?", hash);
  const row = await read();
  // All it is bound to first: whoever only has the code can neither use it
  // nor use it up nor end the connection with it.
  if (!row || row.client_id !== params.client_id || row.redirect_uri !== params.redirect_uri || row.resource !== mcpResource()) throw invalidGrant();
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(params.code_verifier || "")) throw invalidGrant();
  if (!same(createHash("sha256").update(params.code_verifier!).digest("base64url"), row.challenge)) throw invalidGrant();
  const answer = await transaction(async () => {
    if (!(await run("UPDATE oauth_codes SET used=1 WHERE code_hash=? AND used=0 AND expires_at>?", hash, now)).changes) {
      // A second time with everything right: somebody else has the code and
      // the verifier, so what came of it ends (RFC 6749 §4.1.2).
      const again = await read();
      if (again?.used && again.connection_id) await endConnection(again.connection_id, row.user_id, "a sign-in code was used twice", "warn");
      return null;
    }
    if (!(await one("SELECT 1 FROM users WHERE id=? AND disabled=0 AND demo_until IS NULL", row.user_id))) return null;
    // A registration is one installation: signing in again replaces its
    // connection. Apps with a document share their client_id between
    // devices, so theirs stay side by side.
    if (!row.client_id.includes(":"))
      await run("DELETE FROM api_tokens WHERE user_id=? AND id IN (SELECT token_id FROM oauth_connections WHERE client_id=?)", row.user_id, row.client_id);
    const connectionId = id();
    await run(
      "INSERT INTO api_tokens(id,user_id,name,scope,token_hash,prefix,created_at,expires_at) VALUES(?,?,?,?,?,'',?,?)",
      connectionId, row.user_id, row.name, row.scope, `app:${connectionId}`, now, now + REFRESH_LIFE,
    );
    await run("INSERT INTO oauth_connections(token_id,client_id,host,resource,generation,rotated_at) VALUES(?,?,?,?,1,?)", connectionId, row.client_id, redirectHost(row.redirect_uri) ?? "", row.resource, now);
    await run("UPDATE oauth_codes SET connection_id=? WHERE code_hash=?", connectionId, hash);
    return await issue(connectionId, row.scope, 1, now);
  });
  if (!answer) throw invalidGrant();
  return answer;
}

type RefreshRow = { connection_id: string; token_generation: number; expires_at: number; generation: number; rotated_at: number; client_id: string; resource: string; scope: AppScope; user_id: string; usable: number };
// Every renewal replaces the refresh token. A connection counts its
// generations: the current token starts the next one. The one just replaced
// still gets a further token of the current generation for a minute – its
// answer got lost, or two windows of the app renewed at once. All tokens of
// a generation retire together, so if somebody copied one, two of them can
// never go on side by side: the slower one comes with a retired token, and
// that ends the connection for both. The person sees it is gone and connects
// again.
async function refresh(params: Params, now: number): Promise<TokenAnswer> {
  const hash = digest(params.refresh_token || "");
  const read = async () =>
    await one<RefreshRow>(
      `SELECT t.connection_id,t.generation token_generation,t.expires_at,c.generation,c.rotated_at,c.client_id,c.resource,a.scope,a.user_id,
         CASE WHEN u.disabled=0 AND u.demo_until IS NULL AND a.expires_at>? THEN 1 ELSE 0 END usable
       FROM oauth_tokens t JOIN oauth_connections c ON c.token_id=t.connection_id JOIN api_tokens a ON a.id=c.token_id JOIN users u ON u.id=a.user_id
       WHERE t.token_hash=? AND t.kind='refresh'`,
      now,
      hash,
    );
  const found = await read();
  if (!found || found.client_id !== params.client_id) throw invalidGrant();
  const answer = await transaction(async () => {
    await lockFor(`oauth:${found.connection_id}`);
    const row = await read();
    if (!row) return null;
    const current = row.token_generation === row.generation;
    const justReplaced = row.token_generation === row.generation - 1 && now - row.rotated_at <= REFRESH_GRACE;
    if (!current && !justReplaced) {
      await endConnection(row.connection_id, row.user_id, "an old refresh token was used again", "warn");
      return null;
    }
    // Resting (account disabled, the instance's address changed) or over.
    if (!row.usable || row.expires_at <= now || row.resource !== mcpResource()) return null;
    const generation = current ? row.generation + 1 : row.generation;
    if (current) await run("UPDATE oauth_connections SET generation=?,rotated_at=? WHERE token_id=?", generation, now, row.connection_id);
    await run("UPDATE api_tokens SET expires_at=? WHERE id=?", now + REFRESH_LIFE, row.connection_id);
    await run(
      "DELETE FROM oauth_tokens WHERE connection_id=? AND ((kind='access' AND expires_at<=?) OR (kind='refresh' AND generation<? AND created_at<?))",
      row.connection_id, now, generation - 1, now - RETIRED,
    );
    return await issue(row.connection_id, row.scope, generation, now);
  });
  if (!answer) throw invalidGrant();
  return answer;
}

// RFC 7009: the app gives its access back. Always the same answer, so it
// tells nothing about a token.
export async function revokeToken(params: Params) {
  const row = await one<{ connection_id: string; kind: string; client_id: string; user_id: string }>(
    `SELECT t.connection_id,t.kind,c.client_id,a.user_id FROM oauth_tokens t JOIN oauth_connections c ON c.token_id=t.connection_id JOIN api_tokens a ON a.id=c.token_id WHERE t.token_hash=?`,
    digest(params.token || ""),
  );
  if (!row || row.client_id !== params.client_id) return;
  if (row.kind === "refresh") await endConnection(row.connection_id, row.user_id, "by the app");
  else await run("DELETE FROM oauth_tokens WHERE token_hash=?", digest(params.token || ""));
}

// The person behind an access token – for /api/mcp alone. null: no such
// token, over, for another address, or connecting apps is switched off.
export async function appIdentity(header: string | null, now = Date.now()): Promise<Identity | null> {
  const token = header?.match(/^Bearer\s+(fpo_[A-Za-z0-9_-]{43})$/)?.[1];
  if (!token) return null;
  const row = await one<{ connection_id: string }>("SELECT connection_id FROM oauth_tokens WHERE token_hash=? AND kind='access' AND expires_at>?", digest(token), now);
  const user = row ? await apiTokenIdentity(row.connection_id, now) : null;
  if (user) await noteTokenUse(row!.connection_id, now);
  return user;
}
// Whether a connection's tokens and links work now (lib/api-tokens.ts).
export const connectionWorks = async (resource: string) => resource === mcpResource() && (await connectedAppsOn());

// ---- The settings ----

// Whether the person has one (the bootstrap): Settings then shows where to
// disconnect it at every settings level (lib/settings-sections.ts).
export const hasConnectedApps = async (user: Identity, now = Date.now()) =>
  !user.apiScope &&
  !!(await one("SELECT 1 FROM api_tokens t JOIN oauth_connections c ON c.token_id=t.id WHERE t.user_id=? AND (t.expires_at IS NULL OR t.expires_at>?) LIMIT 1", user.id, now));

export async function connectedApps(user: Identity, now = Date.now()) {
  if (user.apiScope) throw new HttpError(403, "Mit einem API-Token nicht möglich.");
  await run("DELETE FROM api_tokens WHERE user_id=? AND expires_at<=? AND id IN (SELECT token_id FROM oauth_connections)", user.id, now);
  const apps = await all<{ id: string; name: string; scope: AppScope; host: string; created_at: number; last_used_at: number | null }>(
    "SELECT t.id,t.name,t.scope,c.host,t.created_at,t.last_used_at FROM api_tokens t JOIN oauth_connections c ON c.token_id=t.id WHERE t.user_id=? ORDER BY t.created_at DESC",
    user.id,
  );
  return {
    // Why nothing can be connected: the administration's switch, or no https.
    available: secureAddress() ? ((await instanceSettings()).connectedApps ? ("yes" as const) : ("off" as const)) : ("https" as const),
    address: mcpResource(),
    apps: apps.map((a) => ({ id: a.id, name: a.name, scope: a.scope, host: a.host || null, createdAt: a.created_at, lastUsedAt: a.last_used_at })),
  };
}
export type ConnectedApps = Awaited<ReturnType<typeof connectedApps>>;
