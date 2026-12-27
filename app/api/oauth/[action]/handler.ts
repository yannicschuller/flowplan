// Connecting apps by signing in (#1862, lib/oauth.ts).
//   POST register, token, revoke  for the apps: OAuth 2.1 for public clients,
//                                 no session, errors as RFC 6749 §5.2 has them
//   POST consent                  the person's decision on /oauth/authorize:
//                                 the session alone, from Flowplan's own page
//   GET  apps                     the person's connected apps (session alone;
//                                 "Trennen" is the command token.revoke)
import { checkOrigin, HttpError, refuseWhileReadOnly, sessionIdentityFromRequest } from "@/lib/auth";
import { allow } from "@/lib/action-limits";
import { connectedApps, connectedAppsOn, decide, revokeToken, tokenAnswer } from "@/lib/oauth";
import { OAuthError, registerClient } from "@/lib/oauth-clients";
import { englishMessage } from "@/lib/i18n-errors";
import { serverError } from "@/lib/request-context";
import { readTextLimited } from "@/lib/request-body";
import { ipKey } from "@/lib/scheduling/tokens";
import { withRequestLocale } from "@/lib/content-locale";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY = 32 * 1024;
// Token requests per address and minute. Generous: the servers of one
// provider ask for all of its people, and the tokens cannot be guessed.
const PER_MINUTE = 600;

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", Pragma: "no-cache", ...headers } });

const type = (req: Request) => (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
async function form(req: Request): Promise<Record<string, string | undefined>> {
  if (type(req) !== "application/x-www-form-urlencoded") throw new OAuthError(400, "invalid_request", "Send the parameters as application/x-www-form-urlencoded.");
  const params = new URLSearchParams(await readTextLimited(req, MAX_BODY));
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length) throw new OAuthError(400, "invalid_request", "A parameter was sent more than once.");
  // Without a value counts as left out (RFC 6749 §3.2).
  return Object.fromEntries([...params].filter(([, value]) => value));
}
async function json(req: Request): Promise<unknown> {
  if (type(req) !== "application/json") throw new HttpError(415, "Ungültige Eingabe.");
  try {
    return JSON.parse(await readTextLimited(req, MAX_BODY));
  } catch (e) {
    if (e instanceof SyntaxError) throw new HttpError(400, "Ungültige Eingabe.");
    throw e;
  }
}

// What an app hears: always the OAuth form, in English. A failure on the
// server is logged without the request, which holds secrets.
async function forApps(req: Request, action: string): Promise<Response> {
  try {
    const address = ipKey(req.headers);
    if (address && !allow(`oauth:${address}`, PER_MINUTE, 60_000)) throw new OAuthError(429, "temporarily_unavailable", "Too many requests. Please wait a minute.");
    await refuseWhileReadOnly(req);
    // Revoking works while connecting is switched off, too.
    if (action === "revoke") {
      await revokeToken(await form(req));
      return reply(200, {});
    }
    if (action === "token") return reply(200, await tokenAnswer(await form(req)));
    if (!(await connectedAppsOn())) throw new OAuthError(404, "invalid_request", "Connecting apps by signing in is not available here.");
    return reply(201, await registerClient(await json(req), address));
  } catch (e) {
    if (e instanceof OAuthError)
      return reply(e.status, { error: e.code, error_description: e.message }, e.status === 429 ? { "Retry-After": "60" } : {});
    if (e instanceof HttpError) return reply(e.status, { error: e.status === 423 ? "temporarily_unavailable" : "invalid_request", error_description: englishMessage(e.message) });
    console.error(`OAuth ${action} failed`, e);
    return reply(serverError(e), { error: "server_error", error_description: "Internal error." });
  }
}

type Context = { params: Promise<{ action: string }> };
async function handlePOST(req: Request, { params }: Context) {
  const { action } = await params;
  if (action === "register" || action === "token" || action === "revoke") return forApps(req, action);
  if (action !== "consent") return reply(404, { error: "Nicht gefunden" });
  try {
    // The browser's session alone; checkOrigin trusts a request with a token.
    if (req.headers.has("authorization")) throw new HttpError(403, "Bitte melde dich zuerst im Browser an.");
    await checkOrigin(req);
    const user = await sessionIdentityFromRequest(req);
    if (!user) throw new HttpError(401, "Bitte melde dich an.");
    return reply(200, await decide(user, await json(req), req.headers));
  } catch (e) {
    return refusal(e, "consent");
  }
}
async function handleGET(req: Request, { params }: Context) {
  if ((await params).action !== "apps") return reply(404, { error: "Nicht gefunden" });
  try {
    const user = await sessionIdentityFromRequest(req);
    if (!user || user.twoFactorSetup) throw new HttpError(401, "Bitte melde dich an.");
    return reply(200, await connectedApps(user));
  } catch (e) {
    return refusal(e, "apps");
  }
}
function refusal(e: unknown, action: string) {
  if (e instanceof HttpError) return reply(e.status, { error: e.message });
  if (e instanceof z.ZodError) return reply(400, { error: "Ungültige Eingabe." });
  console.error(`OAuth ${action} failed`, e);
  return reply(serverError(e), { error: "Interner Fehler" });
}
export const GET = withRequestLocale(handleGET);
export const POST = withRequestLocale(handlePOST);
