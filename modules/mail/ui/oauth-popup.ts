// "Mit Microsoft anmelden" for a mail account (docs/specs/mail.md; Gmail uses an app password):
// OAuth 2.0 with PKCE entirely in the browser (modules/mail/oauth.ts). The
// provider's page opens in a window of its own and comes back to
// /mail/oauth on this origin (src/routes/mail.oauth.tsx), which hands code and state
// to this tab over a BroadcastChannel and closes. The code is useless
// without the PKCE verifier, which never leaves this tab; the token
// exchange goes from the browser straight to the provider.
import { authorizeUrl, codeChallengeS256, createCodeVerifier, exchangeCode, OAuthError, randomToken, type OAuthProvider, type TokenSet } from "@/modules/mail/oauth";

export const OAUTH_CHANNEL = "flowplan-mail-oauth";
export const oauthRedirectUri = () => `${location.origin}/mail/oauth`;

export async function signInWithProvider(provider: OAuthProvider, clientId: string, loginHint: string): Promise<TokenSet> {
  const verifier = createCodeVerifier();
  const state = randomToken(24);
  const redirectUri = oauthRedirectUri();
  const url = authorizeUrl(provider, { clientId, redirectUri, state, codeChallenge: await codeChallengeS256(verifier), loginHint: loginHint || undefined });
  const popup = window.open(url, "flowplan-mail-oauth", "popup,width=520,height=700");
  if (!popup) throw new OAuthError("popup_blocked", "The sign-in window was blocked");
  const code = await new Promise<string>((resolve, reject) => {
    const channel = new BroadcastChannel(OAUTH_CHANNEL);
    const done = (fn: () => void) => {
      clearInterval(closed);
      clearTimeout(timeout);
      channel.close();
      fn();
    };
    channel.onmessage = (event: MessageEvent<{ state?: string; code?: string; error?: string }>) => {
      if (event.data?.state !== state) return;
      if (event.data.code) done(() => resolve(event.data.code!));
      else done(() => reject(new OAuthError(event.data.error || "access_denied", "Sign-in was cancelled")));
    };
    // Closed without an answer: cancelled.
    const closed = setInterval(() => {
      if (popup.closed) setTimeout(() => done(() => reject(new OAuthError("cancelled", "Sign-in was cancelled"))), 800);
    }, 500);
    const timeout = setTimeout(() => done(() => reject(new OAuthError("timeout", "Sign-in took too long"))), 10 * 60_000);
  });
  const tokens = await exchangeCode(provider, { clientId, code, codeVerifier: verifier, redirectUri });
  if (!tokens.refreshToken) throw new OAuthError("no_refresh_token", "The provider sent no refresh token");
  return tokens;
}
