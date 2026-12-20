// OAuth 2.0 for Gmail and Microsoft mail, entirely in the browser: a public
// client with PKCE (RFC 7636, S256), no client secret, and the token
// exchange sent from the browser straight to the provider, so the Flowplan
// server never sees a code or token. The access token signs in to IMAP and
// SMTP with XOAUTH2.
import { z } from "zod";
import type { JsonValue } from "@/modules/shared/json-value";

export type OAuthProvider = "google" | "microsoft";

export interface ProviderEndpoints {
  authorizeUrl: string;
  tokenUrl: string;
  scope: string;
}

export function providerEndpoints(provider: OAuthProvider, tenant = "common"): ProviderEndpoints {
  if (provider === "google") {
    return {
      authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
      tokenUrl: "https://oauth2.googleapis.com/token",
      scope: "https://mail.google.com/",
    };
  }
  if (!/^[A-Za-z0-9.-]+$/.test(tenant)) throw new Error("Bad tenant");
  return {
    authorizeUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize`,
    tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    scope: "https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access",
  };
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A random string of URL-safe characters (verifier, state). 32 bytes → 43 characters. */
export function randomToken(bytes = 32): string {
  const data = new Uint8Array(bytes);
  crypto.getRandomValues(data);
  return base64Url(data);
}

/** A PKCE code verifier: 43–128 unreserved characters (RFC 7636 §4.1). */
export function createCodeVerifier(): string {
  return randomToken(48);
}

/** The S256 code challenge: BASE64URL(SHA-256(ASCII(verifier))). */
export async function codeChallengeS256(verifier: string): Promise<string> {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) throw new Error("Not a valid code verifier");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

export interface AuthorizeOptions {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  /** Pre-fills the account on the provider's page. */
  loginHint?: string;
  /** Microsoft only: the directory ("common", "organizations", a tenant id). */
  tenant?: string;
}

/** The provider's sign-in page to open (popup or redirect). */
export function authorizeUrl(provider: OAuthProvider, options: AuthorizeOptions): string {
  const endpoints = providerEndpoints(provider, options.tenant);
  const url = new URL(endpoints.authorizeUrl);
  const params = url.searchParams;
  params.set("response_type", "code");
  params.set("client_id", options.clientId);
  params.set("redirect_uri", options.redirectUri);
  params.set("scope", endpoints.scope);
  params.set("state", options.state);
  params.set("code_challenge", options.codeChallenge);
  params.set("code_challenge_method", "S256");
  if (provider === "google") {
    // A refresh token, so the person does not sign in again every hour.
    params.set("access_type", "offline");
    params.set("prompt", "consent");
  }
  if (options.loginHint) params.set("login_hint", options.loginHint);
  return url.toString();
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  /** When the access token runs out (ms since epoch). */
  expiresAt: number;
  scope: string | null;
}

export class OAuthError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "OAuthError";
  }
}

type FetchLike = (input: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<JsonValue> }>;

// The provider's token answer. A field of another type counts as missing;
// an expiry that is no number is read as one (a text "3599"), else an hour.
const tokenAnswer = z
  .object({
    access_token: z.string().optional().catch(undefined),
    error: z.string().optional().catch(undefined),
    expires_in: z.number().or(z.unknown().optional().transform((value) => Number(value) || 3600)),
    refresh_token: z.string().nullable().catch(null),
    scope: z.string().nullable().catch(null),
  })
  .catch({ access_token: undefined, error: undefined, expires_in: 3600, refresh_token: null, scope: null });

async function tokenRequest(provider: OAuthProvider, params: URLSearchParams, options: { tenant?: string; fetch?: FetchLike; now?: number }): Promise<TokenSet> {
  const { tokenUrl } = providerEndpoints(provider, options.tenant);
  const doFetch: FetchLike = options.fetch ?? globalThis.fetch;
  const response = await doFetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: params.toString(),
  });
  let json: JsonValue = {};
  try {
    json = await response.json();
  } catch {
    // not JSON
  }
  const data = tokenAnswer.parse(json);
  if (!response.ok || data.access_token === undefined) {
    // The description may echo request details; keep only the error code.
    throw new OAuthError(data.error ?? `http_${response.status}`, "The provider refused the sign-in");
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: (options.now ?? Date.now()) + data.expires_in * 1000,
    scope: data.scope,
  };
}

/** Exchanges the code from the redirect for tokens (with the PKCE verifier, no secret). */
export function exchangeCode(
  provider: OAuthProvider,
  options: { clientId: string; code: string; codeVerifier: string; redirectUri: string; tenant?: string; fetch?: FetchLike; now?: number },
): Promise<TokenSet> {
  const params = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: options.clientId,
    code: options.code,
    code_verifier: options.codeVerifier,
    redirect_uri: options.redirectUri,
  });
  if (provider === "microsoft") params.set("scope", providerEndpoints(provider, options.tenant).scope);
  return tokenRequest(provider, params, options);
}

/** A new access token from the refresh token. A new refresh token, if sent, replaces the old one. */
export async function refreshAccessToken(
  provider: OAuthProvider,
  options: { clientId: string; refreshToken: string; tenant?: string; fetch?: FetchLike; now?: number },
): Promise<TokenSet> {
  const params = new URLSearchParams({ grant_type: "refresh_token", client_id: options.clientId, refresh_token: options.refreshToken });
  if (provider === "microsoft") params.set("scope", providerEndpoints(provider, options.tenant).scope);
  const tokens = await tokenRequest(provider, params, options);
  return { ...tokens, refreshToken: tokens.refreshToken ?? options.refreshToken };
}

/** Whether the access token should be refreshed (less than `marginMs` left). */
export function needsRefresh(tokens: Pick<TokenSet, "expiresAt">, now = Date.now(), marginMs = 120_000): boolean {
  return tokens.expiresAt - now < marginMs;
}

const CONTROL_CHARACTER = new RegExp(String.raw`[\x00-\x1f]`);
/** The SASL XOAUTH2 initial response, base64 ("user=…^Aauth=Bearer …^A^A"). */
export function xoauth2(user: string, accessToken: string): string {
  if (CONTROL_CHARACTER.test(user + accessToken)) throw new Error("Control characters in user or token");
  const bytes = new TextEncoder().encode(`user=${user}\u0001auth=Bearer ${accessToken}\u0001\u0001`);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Which provider's OAuth fits an IMAP/SMTP host, if any. */
export function oauthProviderForHost(host: string): OAuthProvider | null {
  const value = host.toLowerCase();
  if (value === "imap.gmail.com" || value === "smtp.gmail.com") return "google";
  if (value === "outlook.office365.com" || value === "smtp.office365.com" || value === "smtp-mail.outlook.com") return "microsoft";
  return null;
}
