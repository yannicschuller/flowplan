// OAuth for Gmail and Microsoft mail in the browser (modules/mail/oauth.ts):
// PKCE S256 against RFC 7636's test vector, the authorize URLs and scopes,
// the token exchange and refresh as a public client (no secret), XOAUTH2.
import { test } from "node:test";
import assert from "node:assert/strict";
import { authorizeUrl, codeChallengeS256, createCodeVerifier, exchangeCode, needsRefresh, OAuthError, refreshAccessToken, xoauth2 } from "../modules/mail/oauth";

test("PKCE S256 matches RFC 7636 appendix B", async () => {
  assert.equal(await codeChallengeS256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  const verifier = createCodeVerifier();
  assert.match(verifier, /^[A-Za-z0-9\-_]{43,128}$/);
  assert.notEqual(verifier, createCodeVerifier());
  await assert.rejects(codeChallengeS256("too-short"), /code verifier/);
});

test("authorize URLs carry the mail scopes and the challenge", () => {
  const google = new URL(authorizeUrl("google", { clientId: "cid", redirectUri: "https://flowplan.test/mail/oauth", state: "st", codeChallenge: "ch", loginHint: "me@gmail.com" }));
  assert.equal(google.origin + google.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(google.searchParams.get("scope"), "https://mail.google.com/");
  assert.equal(google.searchParams.get("code_challenge_method"), "S256");
  assert.equal(google.searchParams.get("access_type"), "offline");
  assert.equal(google.searchParams.get("login_hint"), "me@gmail.com");
  assert.equal(google.searchParams.get("response_type"), "code");

  const microsoft = new URL(authorizeUrl("microsoft", { clientId: "cid", redirectUri: "https://flowplan.test/cb", state: "st", codeChallenge: "ch" }));
  assert.equal(microsoft.origin + microsoft.pathname, "https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
  assert.equal(microsoft.searchParams.get("scope"), "https://outlook.office.com/IMAP.AccessAsUser.All https://outlook.office.com/SMTP.Send offline_access");
  assert.throws(() => authorizeUrl("microsoft", { clientId: "c", redirectUri: "r", state: "s", codeChallenge: "c", tenant: "../evil" }), /tenant/);
});

test("code exchange and refresh: a public client, no secret; errors keep only the code", async () => {
  const calls: { url: string; body: URLSearchParams }[] = [];
  const fetch = async (url: string, init: { body: string }) => {
    calls.push({ url, body: new URLSearchParams(init.body) });
    if (calls.length === 3) return { ok: false, status: 400, json: async () => ({ error: "invalid_grant", error_description: "secret details" }) };
    return { ok: true, status: 200, json: async () => ({ access_token: `at${calls.length}`, refresh_token: calls.length === 1 ? "rt1" : undefined, expires_in: 3599 }) };
  };
  const tokens = await exchangeCode("google", { clientId: "cid", code: "the-code", codeVerifier: "v".repeat(43), redirectUri: "https://flowplan.test/cb", fetch, now: 1000 });
  assert.deepEqual(tokens, { accessToken: "at1", refreshToken: "rt1", expiresAt: 1000 + 3599_000, scope: null });
  assert.equal(calls[0].url, "https://oauth2.googleapis.com/token");
  assert.equal(calls[0].body.get("code_verifier"), "v".repeat(43));
  assert.equal(calls[0].body.get("grant_type"), "authorization_code");
  assert.ok(!calls[0].body.has("client_secret"));

  const refreshed = await refreshAccessToken("microsoft", { clientId: "cid", refreshToken: "rt1", fetch, now: 0 });
  assert.equal(refreshed.accessToken, "at2");
  assert.equal(refreshed.refreshToken, "rt1", "the old refresh token stays when no new one comes");
  assert.match(calls[1].body.get("scope")!, /IMAP\.AccessAsUser\.All/);

  const error = await refreshAccessToken("google", { clientId: "cid", refreshToken: "rt1", fetch }).catch((e: unknown) => e);
  assert.ok(error instanceof OAuthError);
  assert.equal(error.code, "invalid_grant");
  assert.ok(!error.message.includes("secret details"));
  assert.equal(needsRefresh({ expiresAt: 1_000_000 }, 0), false);
  assert.equal(needsRefresh({ expiresAt: 1_000_000 }, 900_000), true);
});

test("XOAUTH2 initial response", () => {
  assert.equal(Buffer.from(xoauth2("me@gmail.com", "ya29.tok"), "base64").toString(), "user=me@gmail.com\u0001auth=Bearer ya29.tok\u0001\u0001");
  assert.throws(() => xoauth2("me\u0001x", "t"), /Control characters/);
});
