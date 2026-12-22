import { after, cookies } from "@/modules/platform/http-context";
import { httpRedirect } from "@/modules/platform/http-redirect";
import { serverError } from "@/modules/platform/request-context";
import { z } from "zod";
import { withRequestLocale } from "@/modules/platform/content-locale";
import { DEMO_MAX_MS, demoSessionExpiry, endDemo, startDemo } from "@/modules/auth/demo";
import { syncAvatar } from "@/modules/auth/avatars";
import { loginReturnPath } from "@/modules/ui/page-location";
import { dispatchPush } from "@/modules/notifications/push";
import * as oidc from "openid-client";
import { randomBytes } from "node:crypto";
import {
  checkOrigin,
  cookieName,
  hash,
  issueSession,
  upsertUser,
  extractGroups,
  acceptInvites,
  acceptPendingInvites,
  adminGroup,
  currentUser,
  endOtherSessions,
} from "@/modules/auth/auth";
import {
  appUrl,
} from "@/modules/platform/app-url";
import {
  HttpError,
} from "@/modules/platform/http-error";
import { one, run, transaction, transactionKeepingRefusals } from "@/modules/platform/db";
import { ensureWorkspace } from "@/modules/workspaces/seed";
import { syncSsoMemberships } from "@/modules/auth/sso-mappings";
import { command } from "@/modules/api/api";
import { confirmsWithPassword, deleteOwnAccount } from "@/modules/auth/account-deletion";
import { sweepSpaceGitCopies } from "@/modules/import-export/space-git-export";
import { directoryPasswordLogin } from "@/modules/auth/ldap-auth";
import type { User } from "@/modules/shared/types";
import {
  PENDING_LINK_SECONDS,
  cancelPending,
  completePendingLink,
  linkFlowOwner,
  linkFromSettings,
  provePendingCode,
  provePendingPasskey,
  provePendingPassword,
  requirePending,
  resolveOidcSignIn,
  separateFromPending,
  startPendingLink,
  type OidcProfile,
} from "@/modules/auth/oidc-link";
import { appSignInReportLine } from "@/modules/auth/app-sign-in-report";
import { DormantSignIn, dormantSignIn, isDormant, requestReactivation, useAccountLink } from "@/modules/auth/dormant-accounts";
import { readJsonLimited, readTextLimited } from "@/modules/platform/request-body";
import { provesApp } from "@/modules/auth/app-devices";
import { acceptWelcome } from "@/modules/admin/account-create";
import { refuseSsoOnly, removeIdentity, removePassword, signInOverview, ssoOnlyAccount } from "@/modules/auth/identities";
import { confirmEnrollment, confirmStep, enrollmentMethods, sessionStartedAt, stepUpMethods } from "@/modules/auth/step-up";
import { cancelEmailChange, cancelEmailChangeByLink, confirmEmailChange, emailChangeStatus, requestEmailChange } from "@/modules/auth/email-change";
import { portalAddress, proxyAuthConfig } from "@/modules/auth/proxy-auth-config";
import { oidcConfig as config, oidcFailure } from "@/modules/auth/oidc";
import {
  changePassword,
  updateLocalProfile,
  deletePasskey,
  finishPasskeyRegistration,
  listPasskeys,
  passkeyLogin,
  passkeyLoginOptions,
  passkeyRegistrationOptions,
  passwordLogin,
  register,
  AccountExists,
  requestPasswordReset,
  resetPassword,
  verifyEmail,
  localGroups,
  resendVerification,
  isLocalAccount,
  passkeyConfirmOptions,
  passkeyUnlock,
  passkeyUnlockOptions,
  checkAttempt,
  setNewPassword,
  issueAppPasskeyToken,
  appPasskeyRegistrationOptions,
  finishAppPasskeyRegistration,
  appPasskeyLinkStatus,
  APP_PASSKEY_LINK_MS,
} from "@/modules/auth/local-auth";
import { appPasskeyLink } from "@/modules/auth/app-passkey";
import {
  PENDING_MAX_AGE,
  afterPasskey,
  afterPassword,
  completeSignIn,
  confirmTotpSetup,
  disableTotp,
  setCodeAfterPasskey,
  regenerateRecoveryCodes,
  startTotpSetup,
  twoFactorStatus,
} from "@/modules/auth/two-factor";
import { totpEnabled } from "@/modules/auth/two-factor-policy";
import { requestLocale } from "@/modules/auth/i18n-server";
import { DEFAULT_LOCALE, translate } from "@/modules/i18n/i18n";
import {
  createDesktopCode,
  desktopPage,
  desktopReturnPath,
  escapeHtml,
  isDesktopChallenge,
  redeemDesktopCode,
} from "@/modules/auth/desktop-sign-in";
import { storedObject } from "@/modules/shared/stored-object";

// The pending passkey ceremony of this browser (5 minutes).
const WEBAUTHN_COOKIE = "flowplan_webauthn";
async function rememberChallenge(token: string) {
  (await cookies()).set(WEBAUTHN_COOKIE, token, {
    httpOnly: true,
    secure: appUrl().startsWith("https:"),
    sameSite: "strict",
    path: "/api/auth",
    maxAge: 300,
  });
}
async function takeChallengeCookie() {
  const jar = await cookies();
  const token = jar.get(WEBAUTHN_COOKIE)?.value;
  jar.delete({ name: WEBAUTHN_COOKIE, path: "/api/auth" });
  return token;
}
// A sign-in waiting for its second step (modules/auth/two-factor.ts): a signed
// token, not a session, for five minutes and only for /api/auth.
const PENDING_COOKIE = "flowplan_2fa";
async function rememberPending(token: string) {
  (await cookies()).set(PENDING_COOKIE, token, {
    httpOnly: true,
    secure: appUrl().startsWith("https:"),
    sameSite: "strict",
    path: "/api/auth",
    maxAge: PENDING_MAX_AGE,
  });
}
// app: the desktop or mobile app proved this sign-in its own
// (modules/auth/app-devices.ts) – it then lasts as long as the app's.
async function signIn(userId: string, groups: string[], remember = false, app = false, authenticatedAt?: number | null) {
  const user = await one<{ disabled: number; disabled_reason: string | null }>("SELECT disabled,disabled_reason FROM users WHERE id=?", userId);
  // Dormant (modules/auth/dormant-accounts.ts): the credentials were right – no
  // session, the reactivation link goes out instead.
  if (isDormant(user)) throw await dormantSignIn(userId, await requestLocale());
  if (!user || user.disabled) throw new HttpError(403, "Dieses Konto ist deaktiviert.");
  await acceptPendingInvites(userId);
  // SSO accounts (e.g. through the desktop app): workspaces from SSO groups.
  if (!(await isLocalAccount(userId))) await syncSsoMemberships(userId, groups);
  await ensureWorkspace(userId);
  // Groups from an SSO provider (e.g. the desktop app of an SSO account) are
  // checked again after SESSION_GROUPS_HOURS.
  await issueSession(userId, groups, undefined, { remember, sso: !(await isLocalAccount(userId)), app, authenticatedAt });
}
// The end of every SSO sign-in (also after connecting an existing account).
async function finishSsoSignIn(userId: string, sso: OidcProfile, remember: boolean) {
  const local = await isLocalAccount(userId);
  const user = await one<User & { email_verified: number }>("SELECT * FROM users WHERE id=?", userId);
  if (!user || user.disabled) throw new HttpError(403, "Dieses Konto ist deaktiviert.");
  // An account with e-mail and password keeps its picture and its own
  // confirmation of the address.
  if (!local) {
    await syncAvatar(userId, sso.picture);
    // Whether the provider vouches for the address: decides whether
    // invitations and shared pages for it reach this account.
    await run("UPDATE users SET email_verified=? WHERE id=?", sso.emailVerified ? 1 : 0, userId);
  }
  await acceptInvites(user, local ? !!user.email_verified : sso.emailVerified);
  // Workspaces and groups mapped to the person's SSO groups, before a
  // personal workspace would be created for someone without one.
  await syncSsoMemberships(userId, sso.groups);
  await ensureWorkspace(userId);
  // What the provider sent, for Administration → Users (#289).
  await recordSsoGroups(userId, sso.groups, sso.groupsSeen);
  // A linked account with e-mail and password keeps its admin flag.
  const groups = [...new Set([...sso.groups, ...await localGroups(userId)])];
  await issueSession(userId, groups, undefined, { remember, sso: true });
}
// A first SSO sign-in waiting to be connected to an existing account.
const LINK_COOKIE = "flowplan_link";
// "Stay signed in on this device" from the sign-in form.
const rememberChoice = z.object({ remember: z.literal(true) });
import { addressKey, clientAddress } from "@/modules/platform/client-address";
import { protectionAttemptKey, unlockSpace, unlockSpaceWithPasskey } from "@/modules/page-locks/protected-pages";
import { JOURNAL_APP_SETTER_ONLY, pinAttemptKey, proveJournalPin, unlockJournalPageWithPasskey } from "@/modules/journal/journal-extras";
import { checkAppUnlock, listAppUnlockKeys, registerAppUnlock, removeAppUnlockKey } from "@/modules/auth/app-unlock";
import { groupsClaimMissing, groupsClaimName, recordSsoGroups } from "@/modules/auth/sso-group-report";
import { demoSignInAllowed } from "@/modules/platform/e2e-build";
import { SIGNED_OUT_HEADERS } from "@/modules/auth/sign-out";
export const GET = withRequestLocale(handleGET);
async function handleGET(
  req: Request,
  { params }: { params: Promise<{ action: string }> },
) {
  const { action } = await params;
  let returnTo = "/";
  try {
    // "Mit <Portal> anmelden": the reverse proxy's sign-in page
    // (AUTH_PROXY_LOGIN_URL), back to this instance afterwards.
    if (action === "proxy-login") {
      const portal = proxyAuthConfig()?.loginUrl;
      if (!portal) throw new HttpError(404, "Nicht gefunden");
      returnTo = loginReturnPath(new URL(req.url).searchParams.get("returnTo"));
      return httpRedirect(new URL(portalAddress(portal, new URL(returnTo, appUrl()).toString()), appUrl()));
    }
    if (action === "login") {
      const params = new URL(req.url).searchParams;
      returnTo = loginReturnPath(params.get("returnTo"));
      // "Registrieren": providers that support it open their sign-up page
      // (OpenID Connect prompt=create); others show their normal login,
      // where the first sign-in creates the account.
      const register =
        params.get("register") === "1" &&
        process.env.OIDC_PROMPT_CREATE === "true";
      const c = await config(),
        verifier = oidc.randomPKCECodeVerifier(),
        state = oidc.randomState(),
        nonce = oidc.randomNonce(),
        flow = randomBytes(32).toString("base64url");
      await run("DELETE FROM oidc_flows WHERE expires<?", Date.now());
      await run(
        "INSERT INTO oidc_flows(id,state,verifier,nonce,expires,return_to,remember) VALUES(?,?,?,?,?,?,?)",
        hash(flow),
        state,
        verifier,
        nonce,
        Date.now() + 600000,
        returnTo,
        params.get("remember") === "1" ? 1 : 0,
      );
      (await cookies()).set("flowplan_oidc", flow, {
        httpOnly: true,
        secure: appUrl().startsWith("https:"),
        sameSite: "lax",
        path: "/",
        maxAge: 600,
      });
      return httpRedirect(
        oidc.buildAuthorizationUrl(c, {
          redirect_uri: `${appUrl()}/api/auth/callback`,
          scope: process.env.OIDC_SCOPES || "openid profile email groups",
          code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
          code_challenge_method: "S256",
          state,
          nonce,
          ...(register && { prompt: "create" }),
        }),
      );
    }
    // The desktop and mobile apps sign in through the browser (modules/auth/desktop-sign-in.ts).
    // The browser does not reveal which app asked, so the pages name neither.
    if (action === "desktop") {
      const params = new URL(req.url).searchParams,
        challenge = params.get("challenge"),
        knote = params.get("scheme") === "knote",
        locale = await requestLocale(),
        say = translate(locale);
      if (!isDesktopChallenge(challenge))
        return desktopPage(locale, {
          title: say("Link ungültig", "Invalid link"),
          text: say("Starte die Anmeldung noch einmal in der K-Note-App.", "Start signing in again from the K-Note app."),
        });
      // The sheet of the app reached the instance (#109: tells a sign-in the
      // app never opened from one that failed later).
      console.info(`App sign-in: the browser opened the hand-off${params.get("via") === "sso" ? " (SSO)" : ""}.`);
      const user = await currentUser();
      // An API token is no browser sign-in: the person signs in first.
      if (!user || user.demo || user.apiScope) {
        // "Mit SSO anmelden" in the app goes straight to the provider.
        if (params.get("via") === "sso" && await config().then(() => true, () => false))
          return httpRedirect(new URL(`/api/auth/login?returnTo=${encodeURIComponent(desktopReturnPath(challenge, knote))}`, appUrl()));
        return httpRedirect(new URL(`/?desktop=${challenge}${knote ? "&scheme=knote" : ""}`, appUrl()));
      }
      // Signed in: one click confirms – nothing is handed over unasked.
      const confirmation = desktopPage(locale, {
        title: say("Bei der K-Note-App anmelden", "Sign in to the K-Note app"),
        text: say(
          `Du bist als ${user.name} (${user.email}) angemeldet. Die K-Note-App wird mit diesem Konto verbunden.`,
          `You are signed in as ${user.name} (${user.email}). The K-Note app will use this account.`,
        ),
        body: `<form method="post" action="/api/auth/desktop${knote ? "?scheme=knote" : ""}"><input type="hidden" name="challenge" value="${escapeHtml(challenge)}"><button class="button">${say("In der App anmelden", "Sign in to the app")}</button></form><small>${say("Nicht gestartet? Dann schließe dieses Fenster einfach.", "Didn't start this? Just close this window.")}</small>`,
      });
      // no-referrer sends Origin: null on the confirmation POST. Keep the
      // origin for checkOrigin without sending the challenge in the Referer.
      confirmation.headers.set("Referrer-Policy", "strict-origin");
      return confirmation;
    }
    // Link from the confirmation e-mail.
    if (action === "verify") {
      const token = new URL(req.url).searchParams.get("token") || "";
      const jar = await cookies();
      // Only the browser that signed up keeps its password; elsewhere the
      // owner sets one now (modules/auth/local-auth.ts).
      const confirmed = await verifyEmail(token, jar.get("flowplan_verify")?.value);
      if (confirmed?.setPassword) return httpRedirect(new URL(`/reset?token=${confirmed.setPassword}&confirmed=1`, appUrl()));
      const userId = confirmed?.userId;
      // Confirmed: signed in right away in the browser that signed up. An
      // account with an authenticator app always signs in with its code, and
      // one that signs in through SSO only (OIDC_LINKED_SSO_ONLY) there.
      const here = !!userId && jar.get("flowplan_verify")?.value === userId && !(await totpEnabled(userId)) && !(await ssoOnlyAccount(userId));
      if (userId && here) {
        jar.delete({ name: "flowplan_verify", path: "/api/auth" });
        await signIn(userId, await localGroups(userId));
      }
      return httpRedirect(
        new URL(userId ? (here || confirmed?.signedIn ? "/?verified=1" : "/?confirmed=1") : `/?authError=${encodeURIComponent(translate(await requestLocale())("Der Bestätigungslink ist abgelaufen. Melde dich an, um einen neuen zu bekommen.", "The confirmation link has expired. Sign in to get a new one."))}`, appUrl()),
      );
    }
    if (action === "callback") {
      const jar = await cookies(),
        flow = jar.get("flowplan_oidc")?.value;
      jar.delete("flowplan_oidc");
      if (!flow) throw new HttpError(400, "Anmeldung abgelaufen.");
      const f = await one<{
        state: string;
        verifier: string;
        nonce: string;
        expires: number;
        return_to: string | null;
        remember: number;
        link_user_id: string | null;
        link_session: string | null;
      }>("SELECT * FROM oidc_flows WHERE id=?", hash(flow));
      await run("DELETE FROM oidc_flows WHERE id=?", hash(flow));
      if (!f || f.expires < Date.now())
        throw new HttpError(400, "Anmeldung abgelaufen.");
      returnTo = loginReturnPath(f.return_to);
      const c = await config();
      const callback = new URL(`${appUrl()}/api/auth/callback`);
      callback.search = new URL(req.url).search;
      const tokens = await oidc.authorizationCodeGrant(c, callback, {
        pkceCodeVerifier: f.verifier,
        expectedState: f.state,
        expectedNonce: f.nonce,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      if (!claims) throw new HttpError(400, "ID-Token fehlt.");
      const profile = c.serverMetadata().userinfo_endpoint
        ? { ...claims, ...(await oidc.fetchUserInfo(c, tokens.access_token, claims.sub)) }
        : { ...claims };
      const groups = extractGroups(profile);
      const sso: OidcProfile = {
        issuer: String(claims.iss),
        subject: claims.sub,
        email: String(profile.email || ""),
        emailVerified: profile.email_verified === true,
        name: String(profile.name || profile.preferred_username || "Mitglied"),
        picture: profile.picture,
        groups,
        groupsSeen: { claim: groupsClaimName(), missing: groupsClaimMissing(profile) },
      };
      const locale = await requestLocale();
      // "Connect SSO" from the account settings (#101): only for the account
      // and the session that started it.
      if (f.link_user_id) {
        const back = (result: string) => httpRedirect(new URL(`/?ssoLink=${encodeURIComponent(result)}#settings/account/sign-in-methods`, appUrl()));
        const me = await linkFlowOwner(f, jar.get(cookieName)?.value);
        if (!me) return back(translate(locale)("Die Verbindung ist abgelaufen. Bitte noch einmal „SSO verbinden“ wählen.", "The connection has expired. Please choose “Connect SSO” again."));
        // An identity that may not sign in here is not connected either.
        if (process.env.OIDC_ALLOWED_GROUP && !groups.includes(process.env.OIDC_ALLOWED_GROUP)) return back(translate(locale)("Zugriff für diese Gruppe nicht erlaubt.", "Access not allowed for this group."));
        try {
          await linkFromSettings(me, sso, locale);
        } catch (e) {
          if (e instanceof HttpError) return back(e.message);
          throw e;
        }
        return back("ok");
      }
      if (
        process.env.OIDC_ALLOWED_GROUP &&
        !groups.includes(process.env.OIDC_ALLOWED_GROUP)
      )
        throw new HttpError(403, translate(locale)("Zugriff für diese Gruppe nicht erlaubt.", "Access not allowed for this group."));
      const found = await resolveOidcSignIn(sso, locale);
      // The address belongs to an existing account: it is connected only
      // after the person proves it (app/link-account).
      if (found.kind === "link") {
        const token = await startPendingLink(found.candidateId, sso, { remember: !!f.remember, returnTo });
        jar.set(LINK_COOKIE, token, { httpOnly: true, secure: appUrl().startsWith("https:"), sameSite: "lax", path: "/", maxAge: PENDING_LINK_SECONDS });
        return httpRedirect(new URL("/link-account", appUrl()));
      }
      await finishSsoSignIn(found.userId, sso, !!f.remember);
      return httpRedirect(new URL(returnTo, appUrl()));
    }
    return Response.json({ error: "Nicht gefunden" }, { status: 404 });
  } catch (e) {
    console.error("OIDC sign-in failed:", oidcFailure(e));
    return httpRedirect(
      new URL(
        `/?authError=${encodeURIComponent(e instanceof HttpError ? e.message : translate(await requestLocale().catch(() => DEFAULT_LOCALE))("Anmeldung fehlgeschlagen. Bitte erneut versuchen.", "Sign-in failed. Please try again."))}${new URL(returnTo, appUrl()).hash}`,
        appUrl(),
      ),
    );
  }
}
export const POST = withRequestLocale(handlePOST);
async function handlePOST(
  req: Request,
  { params }: { params: Promise<{ action: string }> },
) {
  try {
    const { action } = await params;
    // Where credential forms post when their script did not run (#62):
    // method="post" keeps the password out of the address, and this answer
    // never reads the body – it only says why nothing happened.
    if (action === "no-script") {
      const locale = await requestLocale(),
        say = translate(locale);
      const response = desktopPage(locale, {
        title: say("Die Seite wurde nicht vollständig geladen", "The page did not load completely"),
        text: say(
          "Für dieses Formular braucht K-Note JavaScript, und das ist nicht angekommen. Lade die Seite neu und versuche es noch einmal. Passiert das wieder, prüfe, ob JavaScript erlaubt ist und ob die Adresse der Instanz (APP_URL) zu der passt, unter der du sie aufrufst – http oder https.",
          "K-Note needs JavaScript for this form, and it did not arrive. Reload the page and try again. If it happens again, check that JavaScript is allowed and that the instance's address (APP_URL) matches the one you open it with – http or https.",
        ),
        body: `<a class="button" href="/">${escapeHtml(say("Zurück zu K-Note", "Back to K-Note"))}</a>`,
      });
      return new Response(response.body, { status: 400, headers: response.headers });
    }
    await checkOrigin(req);
    // The app's sign-in page: a hand-off to the app that failed or went
    // unanswered (modules/auth/app-sign-in.ts, #109) – a line for whoever runs it.
    if (action === "app-sign-in-report") {
      const [report] = await Promise.allSettled([readJsonLimited(req, 16_000)]);
      const line = appSignInReportLine(report.status === "fulfilled" ? report.value : null);
      if (line) console.warn(line);
      return new Response(null, { status: 204 });
    }
    if (action === "demo") {
      // Development only – and the browser specs' own build (modules/platform/e2e-build.ts).
      if (!demoSignInAllowed())
        throw new HttpError(
          403,
          "Demo-Anmeldung ist in Produktion deaktiviert.",
        );
      const user = await upsertUser(
        "local-development",
        "Alex Morgan",
        "alex@flowplan.local",
      );
      await ensureWorkspace(user.id);
      // In development the demo account administers the instance.
      await issueSession(user.id, [adminGroup()]);
      return Response.json({ ok: true });
    }
    // "Demo ausprobieren" on the start page.
    if (action === "trial") {
      const address = clientAddress(req.headers);
      const uid = await startDemo(address);
      // Signed in already: that session ends rather than lingering behind
      // the demo's cookie (a previous demo ends with its data, as at sign-out).
      const jar = await cookies(),
        previous = jar.get(cookieName)?.value;
      if (previous) {
        const before = await currentUser();
        if (before?.demo) await endDemo(before.id);
        await run("DELETE FROM sessions WHERE token=?", hash(previous));
      }
      const until = Date.now() + DEMO_MAX_MS;
      await issueSession(uid, [], {
        expires: demoSessionExpiry(until),
        until,
      });
      return Response.json({ ok: true });
    }
    // Ends a demo right away: account, workspace and files are deleted.
    if (action === "trial-end") {
      const user = await currentUser();
      if (user?.demo) await endDemo(user.id);
      (await cookies()).delete(cookieName);
      return Response.json({ ok: true }, { headers: SIGNED_OUT_HEADERS });
    }
    const locale = await requestLocale();
    // Confirmed in the browser: a one-time code for the app.
    if (action === "desktop") {
      const say = translate(locale),
        user = await currentUser(),
        // A small form (the challenge only): read with a limit before anything else.
        challenge = new URLSearchParams(await readTextLimited(req, 4_000).catch(() => "")).get("challenge");
      // Only a browser session hands a sign-in to the app – never an API
      // token (it would mint a full session that outlives the token).
      if (!user || user.demo || user.apiScope || user.twoFactorSetup || !isDesktopChallenge(challenge))
        return desktopPage(locale, {
          title: say("Anmeldung abgelaufen", "Sign-in expired"),
          text: say("Starte die Anmeldung noch einmal in der K-Note-App.", "Start signing in again from the K-Note app."),
        });
      const code = await createDesktopCode(user.id, user.groups, challenge, await sessionStartedAt((await cookies()).get(cookieName)?.value));
      // The new desktop client opts in. Old and mobile clients keep their registered scheme.
      const scheme = new URL(req.url).searchParams.get("scheme") === "knote" ? "knote" : "flowplan";
      const link = `${scheme}://sign-in?${new URLSearchParams({ server: new URL(appUrl()).origin, challenge, code })}`;
      return desktopPage(locale, {
        title: say("Zurück zur App", "Back to the app"),
        text: say(
          "Die K-Note-App übernimmt die Anmeldung. Falls dein Browser fragt, erlaube das Öffnen der App.",
          "The K-Note app takes over the sign-in. If your browser asks, allow it to open the app.",
        ),
        // The code is also shown as text: on Linux without a flowplan://
        // handler (bare AppImage) the app offers a field to paste it into.
        body: `<a class="button" href="${escapeHtml(link)}">${say("K-Note-App öffnen", "Open the K-Note app")}</a><small>${say("Danach kannst du dieses Fenster schließen. Der Link gilt eine Minute.", "You can close this window afterwards. The link is valid for one minute.")}</small><p class="code-hint"><small>${say("Öffnet sich die App nicht, kopiere diesen Code in das Feld „Code einfügen“ der App:", "If the app does not open, copy this code into the app's “Paste code” field:")}</small></p><div class="code-row"><code id="code">${escapeHtml(code)}</code><button type="button" class="copy" data-copy="code" data-label="${say("Kopieren", "Copy")}" data-done="${say("Kopiert", "Copied")}">${say("Kopieren", "Copy")}</button></div>`,
        refresh: link,
        copyScript: true,
      });
    }
    if (action === "desktop-redeem") {
      const { code, verifier } = storedObject.safeParse(((await readJsonLimited(req, 16_000).catch(() => ({}))) ?? {})).data ?? {};
      const handoff = await redeemDesktopCode(code, verifier);
      if (!handoff)
        throw new HttpError(400, translate(locale)("Der Anmeldecode ist ungültig oder abgelaufen. Bitte erneut anmelden.", "The sign-in code is invalid or has expired. Please sign in again."));
      // The desktop and mobile apps are a device of their own: they stay
      // signed in unless the instance says otherwise. Only the app holding
      // the verifier gets here – the hand-off is its proof
      // (modules/auth/app-devices.ts), for every app version.
      await signIn(handoff.userId, handoff.groups, true, await provesApp({ via: "handoff" }), handoff.authenticatedAt);
      return Response.json({ ok: true });
    }
    // Read with a limit (modules/platform/request-body.ts): an oversized body is a 413,
    // anything unreadable an empty input as before.
    const body = () =>
      readJsonLimited(req, 64_000).then((input) => storedObject.safeParse(input).data ?? storedObject.parse({})).catch((e) => {
        if (e instanceof HttpError) throw e;
        return storedObject.parse({});
      });
    const agent = req.headers.get("user-agent");
    // ---- E-mail and password ----
    if (action === "register") {
      let registered: Awaited<ReturnType<typeof register>>;
      const input = await body();
      try {
        registered = await register(input, locale, clientAddress(req.headers));
      } catch (e) {
        if (e instanceof AccountExists && e.noted) return Response.json({ ok: true, pending: true, email: e.email });
        throw e;
      }
      const { user, groups, pending } = registered;
      // With e-mail confirmation the account waits for the link. This
      // browser is remembered: the link signs in only here, so a link sent
      // to someone else cannot sign them into a stranger's account.
      if (pending) {
        (await cookies()).set("flowplan_verify", user.id, { httpOnly: true, secure: appUrl().startsWith("https:"), sameSite: "lax", path: "/api/auth", maxAge: 7 * 86400 });
        return Response.json({ ok: true, pending: true, email: user.email });
      }
      await signIn(user.id, groups, false, await provesApp({ via: "form", userId: user.id, input, agent }));
      return Response.json({ ok: true });
    }
    if (action === "verify-resend") {
      await resendVerification(await body(), locale);
      return Response.json({ ok: true });
    }
    if (action === "password") {
      const input = await body();
      // Accounts with e-mail and password, or the LDAP directory (LDAP_URL).
      const { userId, groups } = await directoryPasswordLogin(input, clientAddress(req.headers), locale);
      // OIDC_LINKED_SSO_ONLY: an account connected to SSO signs in there.
      await refuseSsoOnly(userId, locale);
      // With an authenticator app, a code follows (action "totp-login").
      const next = await afterPassword(userId, rememberChoice.safeParse(input).success, locale);
      if ("pending" in next) {
        await rememberPending(next.pending);
        return Response.json({ ok: true, twoFactor: true });
      }
      // In the app with its device key: as long as the app's (modules/auth/app-devices.ts).
      await signIn(userId, groups, rememberChoice.safeParse(input).success, await provesApp({ via: "form", userId, input, agent }));
      return Response.json({ ok: true });
    }
    if (action === "totp-login") {
      const jar = await cookies();
      const input = await body();
      const result = await completeSignIn(jar.get(PENDING_COOKIE)?.value, input, clientAddress(req.headers), locale);
      jar.delete({ name: PENDING_COOKIE, path: "/api/auth" });
      await refuseSsoOnly(result.userId, locale);
      // The device key is checked (and registered) only now, after the code.
      await signIn(result.userId, result.groups, result.remember, await provesApp({ via: "form", userId: result.userId, input, agent }));
      return Response.json({ ok: true });
    }
    if (action === "reset-request") {
      await requestPasswordReset(await body(), locale, clientAddress(req.headers));
      return Response.json({ ok: true });
    }
    if (action === "reset") {
      await resetPassword(await body(), locale);
      return Response.json({ ok: true });
    }
    // The link of an account an administrator created (#433,
    // modules/admin/account-create.ts): the first password, then signed in.
    if (action === "welcome") {
      const input = await body();
      const { userId, groups } = await acceptWelcome(input, locale);
      await refuseSsoOnly(userId, locale);
      const next = await afterPassword(userId, false, locale);
      if ("pending" in next) {
        await rememberPending(next.pending);
        return Response.json({ ok: true, twoFactor: true });
      }
      await signIn(userId, groups, false, await provesApp({ via: "form", userId, input, agent }));
      return Response.json({ ok: true });
    }
    // ---- The links of a change of the e-mail address (#405, app/email-change):
    // the one to the new address makes it, the one to the old cancels it ----
    if (action === "email-confirm") {
      const { email } = await confirmEmailChange((await body()).token, locale);
      return Response.json({ ok: true, email });
    }
    if (action === "email-cancel") {
      return Response.json({ ok: true, cancelled: await cancelEmailChangeByLink((await body()).token) });
    }
    // ---- Dormant accounts (modules/auth/dormant-accounts.ts): the links of the
    // e-mails (app/reactivate), and "Reaktivierung beantragen" after a
    // sign-in without e-mail delivery ----
    if (action === "reactivate") {
      return Response.json({ ok: true, ...(await useAccountLink((await body()).token, locale)) });
    }
    if (action === "reactivation-request") {
      await requestReactivation((await body()).token, locale);
      return Response.json({ ok: true });
    }
    // ---- Passkeys: sign in ----
    if (action === "passkey-options") {
      const { options, token } = await passkeyLoginOptions();
      await rememberChallenge(token);
      return Response.json(options);
    }
    if (action === "passkey") {
      const input = await body();
      const { userId, groups, userVerified } = await passkeyLogin(await takeChallengeCookie(), input, clientAddress(req.headers), locale);
      await refuseSsoOnly(userId, locale);
      // A code from the app follows if the person asked for it, or when the
      // passkey did not verify them (a first factor only).
      const next = await afterPasskey(userId, rememberChoice.safeParse(input).success, userVerified, locale);
      if ("pending" in next) {
        await rememberPending(next.pending);
        return Response.json({ ok: true, twoFactor: true });
      }
      await signIn(userId, groups, rememberChoice.safeParse(input).success, await provesApp({ via: "form", userId, input, agent }));
      return Response.json({ ok: true });
    }
    // ---- A passkey added in the app's sign-in sheet (modules/auth/app-passkey.ts):
    // no session there – the one-time token from passkey-app-link stands in
    // for it, for this ceremony only ----
    if (action === "passkey-app-options") {
      const { token } = (await body());
      const { options, token: ceremony } = await appPasskeyRegistrationOptions(token, locale);
      await rememberChallenge(ceremony);
      return Response.json(options, { headers: { "Cache-Control": "no-store" } });
    }
    if (action === "passkey-app-register") {
      await finishAppPasskeyRegistration(await takeChallengeCookie(), await body(), locale);
      return Response.json({ ok: true });
    }
    // ---- A first SSO sign-in that waits to be connected (#101,
    // app/link-account): the person proves the existing account ----
    if (["link-password", "link-code", "link-passkey", "link-separate", "link-cancel"].includes(action)) {
      const jar = await cookies();
      const token = jar.get(LINK_COOKIE)?.value;
      if (action === "link-cancel") {
        await cancelPending(token);
        jar.delete(LINK_COOKIE);
        return Response.json({ ok: true });
      }
      const row = await requirePending(token, locale);
      const address = clientAddress(req.headers);
      const done = async (provenUserId: string) => {
        const linked = await completePendingLink(row, provenUserId, locale);
        jar.delete(LINK_COOKIE);
        await finishSsoSignIn(linked.userId, linked.profile, linked.remember);
        return Response.json({ ok: true, returnTo: loginReturnPath(linked.returnTo) });
      };
      if (action === "link-separate") {
        const separate = await separateFromPending(row, locale);
        jar.delete(LINK_COOKIE);
        await finishSsoSignIn(separate.userId, separate.profile, separate.remember);
        return Response.json({ ok: true, returnTo: loginReturnPath(separate.returnTo) });
      }
      // The account's password (plus a code if its app is on) or its passkey.
      const proof =
        action === "link-code"
          ? (await provePendingCode(row, await body(), address, locale))
          : action === "link-password"
            ? await provePendingPassword(row, await body(), address, locale)
            : await provePendingPasskey(row, await takeChallengeCookie(), await body(), address, locale);
      if ("twoFactor" in proof) return Response.json({ ok: true, twoFactor: true });
      return done(proof.userId);
    }
    // ---- Sign-in methods of the signed-in person (#101): SSO identities,
    // removing or setting the password; sensitive steps are confirmed
    // again (modules/auth/step-up.ts) ----
    if (["sign-in-methods", "confirm-passkey-options", "sso-link-start", "sso-unlink", "password-remove", "password-set", "journal-pin-reset", "protection-reset", "e2ee-identity-update", "e2ee-identity-reset", "protection-passkey-options", "protection-passkey", "unlock-passkey-options", "journal-passkey", "app-unlock-register", "journal-app-unlock", "protection-app-unlock", "app-unlocks", "app-unlock-remove", "email-change-status", "email-change", "email-change-cancel"].includes(action)) {
      const user = await currentUser();
      if (!user || user.demo || user.twoFactorSetup) throw new HttpError(401, translate(locale)("Bitte melde dich an.", "Please sign in."));
      if (user.apiScope) throw new HttpError(403, translate(locale)("Mit einem API-Token nicht möglich.", "Not possible with an API token."));
      const jar = await cookies();
      const sessionStart = await sessionStartedAt(jar.get(cookieName)?.value);
      const overview = async () => ({ ...(await signInOverview(user.id)), confirm: await stepUpMethods(user.id, sessionStart) });
      if (action === "sign-in-methods") return Response.json(await overview(), { headers: { "Cache-Control": "no-store" } });
      if (action === "confirm-passkey-options") {
        const { options, token } = await passkeyConfirmOptions(user.id, locale);
        await rememberChallenge(token);
        return Response.json(options);
      }
      // Unlocking with a passkey of the person, the device verifying them
      // (Face ID, Touch ID, Windows Hello …): a space of protected pages
      // (#950, modules/page-locks/protected-pages.ts) or a journal's PIN, for whoever set
      // it (modules/journal/journal-extras.ts). A failed passkey counts against the
      // same limits as confirming a step – never against a PIN's.
      // "protection-passkey-options" is the older name of the options.
      if (action === "protection-passkey-options" || action === "unlock-passkey-options") {
        const { options, token } = await passkeyUnlockOptions(user.id, locale);
        await rememberChallenge(token);
        return Response.json(options);
      }
      const verifyUnlockPasskey = async (passkey: z.JSONType | undefined) => {
        const t = translate(locale);
        await checkAttempt(
          [...addressKey("ip", clientAddress(req.headers)), `totp:${user.id}`],
          async () => await passkeyUnlock(user.id, await takeChallengeCookie(), passkey),
          t("Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.", "Too many attempts. Please try again in 15 minutes."),
          t("Der Passkey konnte nicht bestätigt werden.", "The passkey could not be confirmed."),
        );
      };
      if (action === "protection-passkey") {
        const input = z.object({ spaceId: z.uuid(), passkey: z.json().optional() }).parse(await body());
        await verifyUnlockPasskey(input.passkey);
        return Response.json({ ok: true, ...(await transaction(async () => await unlockSpaceWithPasskey(user, input.spaceId))) });
      }
      if (action === "journal-passkey") {
        const input = z.object({ pageId: z.uuid(), passkey: z.json().optional() }).parse(await body());
        await verifyUnlockPasskey(input.passkey);
        await transaction(async () => await unlockJournalPageWithPasskey(user, input.pageId));
        return Response.json({ ok: true });
      }
      // Face ID, Touch ID or the fingerprint in the iPhone, iPad and Android
      // app (modules/auth/app-unlock.ts): its web view has no passkeys. Setting it up
      // for a journal or space needs its PIN or protection password (under
      // their limits); unlocking sends the secret the app kept behind the
      // biometrics, failures count like a failed passkey.
      if (action === "app-unlock-register") {
        const input = z
          .object({ kind: z.enum(["journal", "space"]), id: z.uuid(), pin: z.string().max(20).optional(), password: z.string().max(200).optional(), verifier: z.string().max(100).optional() })
          .parse(await body());
        const agent = req.headers.get("user-agent") || "";
        const target = { kind: input.kind, id: input.id };
        if (input.kind === "journal")
          await transactionKeepingRefusals(
            async () => {
              await proveJournalPin(user, input.id, input.pin ?? "");
              await registerAppUnlock(user, target, input.verifier, agent);
            },
            user,
            [pinAttemptKey(user, input.id)],
          );
        else
          await transactionKeepingRefusals(
            async () => {
              await unlockSpace(user, input.id, input.password ?? "");
              await registerAppUnlock(user, target, input.verifier, agent);
            },
            user,
            [protectionAttemptKey(user, input.id)],
          );
        return Response.json({ ok: true });
      }
      const verifyAppUnlock = async (target: { kind: "journal" | "space"; id: string }, secret: string) => {
        const t = translate(locale);
        await checkAttempt(
          [...addressKey("ip", clientAddress(req.headers)), `totp:${user.id}`],
          async () => await checkAppUnlock(user, target, secret),
          t("Zu viele Versuche. Bitte in 15 Minuten erneut versuchen.", "Too many attempts. Please try again in 15 minutes."),
          t(
            "Das Entsperren mit Biometrie hat nicht geklappt. Entsperre einmal mit PIN oder Passwort und richte es neu ein.",
            "Unlocking with biometrics did not work. Unlock once with the PIN or password and set it up again.",
          ),
        );
      };
      if (action === "journal-app-unlock") {
        const input = z.object({ pageId: z.uuid(), secret: z.string().max(100) }).parse(await body());
        await verifyAppUnlock({ kind: "journal", id: input.pageId }, input.secret);
        await transaction(async () => await unlockJournalPageWithPasskey(user, input.pageId, JOURNAL_APP_SETTER_ONLY));
        return Response.json({ ok: true });
      }
      if (action === "protection-app-unlock") {
        const input = z.object({ spaceId: z.uuid(), secret: z.string().max(100) }).parse(await body());
        await verifyAppUnlock({ kind: "space", id: input.spaceId }, input.secret);
        return Response.json({ ok: true, ...(await transaction(async () => await unlockSpaceWithPasskey(user, input.spaceId))) });
      }
      // Settings → Konto & Sicherheit: the apps that unlock with biometrics.
      if (action === "app-unlocks") return Response.json({ keys: await listAppUnlockKeys(user) }, { headers: { "Cache-Control": "no-store" } });
      if (action === "app-unlock-remove") {
        await removeAppUnlockKey(user, (await body()).id);
        return Response.json({ keys: await listAppUnlockKeys(user) });
      }
      // Profile → "E-Mail ändern …" (#405, modules/auth/email-change.ts): the pending
      // change, a new one after the confirmation, or cancelling it.
      if (action === "email-change-status")
        return Response.json({ ...(await emailChangeStatus(user.id)), confirm: await stepUpMethods(user.id, sessionStart) }, { headers: { "Cache-Control": "no-store" } });
      if (action === "email-change-cancel") {
        await cancelEmailChange(user.id);
        return Response.json({ ok: true, ...(await emailChangeStatus(user.id)) });
      }
      const input = await body();
      const confirm = async () =>
        confirmStep(user.id, input, { address: clientAddress(req.headers), locale, sessionStart, passkeyToken: storedObject.safeParse(input.confirm).data?.passkey ? await takeChallengeCookie() : undefined });
      if (action === "sso-link-start") {
        const c = await config();
        await confirm();
        const verifier = oidc.randomPKCECodeVerifier(),
          state = oidc.randomState(),
          nonce = oidc.randomNonce(),
          flow = randomBytes(32).toString("base64url");
        await run("DELETE FROM oidc_flows WHERE expires<?", Date.now());
        // Bound to this account and this session: the callback checks both.
        await run(
          "INSERT INTO oidc_flows(id,state,verifier,nonce,expires,return_to,remember,link_user_id,link_session) VALUES(?,?,?,?,?,?,0,?,?)",
          hash(flow),
          state,
          verifier,
          nonce,
          Date.now() + 600000,
          "/",
          user.id,
          hash(jar.get(cookieName)!.value),
        );
        jar.set("flowplan_oidc", flow, { httpOnly: true, secure: appUrl().startsWith("https:"), sameSite: "lax", path: "/", maxAge: 600 });
        const url = oidc.buildAuthorizationUrl(c, {
          redirect_uri: `${appUrl()}/api/auth/callback`,
          scope: process.env.OIDC_SCOPES || "openid profile email groups",
          code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
          code_challenge_method: "S256",
          state,
          nonce,
          // The provider asks who signs in, rather than reusing its session.
          prompt: "login",
        });
        return Response.json({ ok: true, url: url.href });
      }
      // A workspace owner removes a journal PIN nobody knows any more
      // (modules/journal/journal-extras.ts): only after confirming once more.
      if (action === "journal-pin-reset") {
        const { pageId } = z.object({ pageId: z.uuid() }).passthrough().parse(input);
        await confirm();
        const result = await command({ ...user, stepUp: true }, { action: "journal.lock", pageId, pin: null });
        after(dispatchPush);
        return Response.json({ ok: true, ...storedObject.safeParse(result).data });
      }
      // New wraps of one's end-to-end key pair (passphrase, recovery key) or
      // deleting it (modules/auth/e2ee-server.ts): only after confirming once more.
      if (action === "e2ee-identity-update" || action === "e2ee-identity-reset") {
        const { confirm: _confirm, ...fields } = z.object({ confirm: z.unknown().optional() }).passthrough().parse(input);
        await confirm();
        const result = await command({ ...user, stepUp: true }, { ...fields, action: action === "e2ee-identity-reset" ? "e2ee.identity.reset" : "e2ee.identity.update" });
        return Response.json({ ok: true, ...storedObject.safeParse(result).data });
      }
      // A workspace owner removes a space's protection password nobody
      // knows any more (#950): only after confirming once more.
      if (action === "protection-reset") {
        const { spaceId } = z.object({ spaceId: z.uuid() }).passthrough().parse(input);
        await confirm();
        const result = await command({ ...user, stepUp: true }, { action: "protection.set", spaceId, password: null });
        after(dispatchPush);
        return Response.json({ ok: true, ...storedObject.safeParse(result).data });
      }
      if (action === "email-change") {
        await confirm();
        await requestEmailChange(user.id, input, locale, clientAddress(req.headers));
        return Response.json({ ok: true, ...(await emailChangeStatus(user.id)) });
      }
      if (action === "sso-unlink") {
        const { identityId } = z.object({ identityId: z.string().max(80) }).passthrough().parse(input);
        await confirm();
        await removeIdentity(user.id, identityId, locale);
      } else if (action === "password-remove") {
        await confirm();
        await removePassword(user.id, locale);
      } else if (action === "password-set") {
        await confirm();
        await setNewPassword(user.id, input.next, locale);
      }
      return Response.json({ ok: true, ...(await overview()) });
    }
    // ---- The signed-in person's authenticator app (also while the
    // instance waits for it to be set up) ----
    if (["two-factor", "totp-setup", "totp-confirm", "totp-disable", "totp-recovery", "totp-after-passkey"].includes(action)) {
      const user = await currentUser();
      if (!user || user.demo) throw new HttpError(401, translate(locale)("Bitte melde dich an.", "Please sign in."));
      if (user.apiScope) throw new HttpError(403, translate(locale)("Mit einem API-Token nicht möglich.", "Not possible with an API token."));
      const address = clientAddress(req.headers);
      const sessionStart = await sessionStartedAt((await cookies()).get(cookieName)?.value);
      // Turning the app on is confirmed like the other sensitive steps
      // (modules/auth/step-up.ts): its codes confirm them in turn. totp-confirm
      // finishes only the secret a confirmed totp-setup stored.
      if (action === "totp-setup") {
        const input = await body();
        await confirmEnrollment(user.id, input, { address, locale, sessionStart, forcedSetup: !!user.twoFactorSetup, passkeyToken: storedObject.safeParse(input.confirm).data?.passkey ? await takeChallengeCookie() : undefined });
        return Response.json(await startTotpSetup(user, locale), { headers: { "Cache-Control": "no-store" } });
      }
      if (action === "totp-confirm") {
        const result = await confirmTotpSetup(user.id, await body(), locale);
        // Turned on: sessions elsewhere (perhaps from a known password) end.
        await endOtherSessions(user.id);
        return Response.json({ ...result, status: await twoFactorStatus(user.id) }, { headers: { "Cache-Control": "no-store" } });
      }
      if (action === "totp-recovery")
        return Response.json({ ...(await regenerateRecoveryCodes(user.id, await body(), address, locale)), status: await twoFactorStatus(user.id) }, { headers: { "Cache-Control": "no-store" } });
      if (action === "totp-after-passkey")
        return Response.json({ status: await setCodeAfterPasskey(user.id, await body(), address, locale) });
      if (action === "totp-disable") return Response.json({ status: await disableTotp(user.id, await body(), address, locale) });
      return Response.json({ status: await twoFactorStatus(user.id), confirm: await enrollmentMethods(user.id, sessionStart, !!user.twoFactorSetup) });
    }
    // ---- The signed-in person's password and passkeys ----
    if (["profile", "password-change", "passkey-register-options", "passkey-register", "passkey-delete", "passkeys", "passkey-app-link", "passkey-app-status"].includes(action)) {
      const user = await currentUser();
      if (!user || user.demo) throw new HttpError(401, translate(locale)("Bitte melde dich an.", "Please sign in."));
      // API tokens act for scripts: they never change how the person signs in.
      if (user.apiScope) throw new HttpError(403, translate(locale)("Mit einem API-Token nicht möglich.", "Not possible with an API token."));
      const sessionStart = await sessionStartedAt((await cookies()).get(cookieName)?.value);
      // Adding a passkey is confirmed like the other sensitive steps
      // (modules/auth/step-up.ts): a passkey confirms them in turn. passkey-register
      // finishes only the ceremony a confirmed passkey-register-options (or
      // a confirmed passkey-app-link) began.
      const confirmAdding = async (input: Awaited<ReturnType<typeof body>>) =>
        confirmEnrollment(user.id, input, {
          address: clientAddress(req.headers),
          locale,
          sessionStart,
          forcedSetup: !!user.twoFactorSetup,
          passkeyToken: storedObject.safeParse(input.confirm).data?.passkey ? await takeChallengeCookie() : undefined,
        });
      // "Passkey hinzufügen" in the app: a link for its sign-in sheet. Only
      // from a browser session of its own (not while the instance waits for
      // the authenticator app to be set up) – never logged.
      if (action === "passkey-app-link") {
        if (user.twoFactorSetup) throw new HttpError(403, translate(locale)("Bitte richte zuerst die Zwei-Faktor-Anmeldung ein.", "Please set up two-factor sign-in first."));
        await confirmAdding(await body());
        const token = await issueAppPasskeyToken(user, locale);
        return Response.json({ url: appPasskeyLink(new URL(appUrl()).origin, token), expiresIn: APP_PASSKEY_LINK_MS }, { headers: { "Cache-Control": "no-store" } });
      }
      // The desktop app opens the link in the default browser: its window
      // asks whether it was used, with the token it got – for its own
      // account only, nothing else.
      if (action === "passkey-app-status") {
        const { token } = (await body());
        return Response.json({ status: await appPasskeyLinkStatus(user.id, token), passkeys: await listPasskeys(user.id) }, { headers: { "Cache-Control": "no-store" } });
      }
      if (action === "profile") await updateLocalProfile(user.id, await body(), locale);
      else if (action === "password-change") {
        await changePassword(user.id, await body(), locale);
        await endOtherSessions(user.id);
      }
      else if (action === "passkey-register-options") {
        await confirmAdding(await body());
        const { options, token } = await passkeyRegistrationOptions(user, locale);
        await rememberChallenge(token);
        return Response.json(options);
      } else if (action === "passkey-register")
        await finishPasskeyRegistration(user, await takeChallengeCookie(), await body(), locale);
      else if (action === "passkey-delete") {
        const id = z.string().safeParse((await body()).id).data;
        // A removed passkey (perhaps on a lost device) signs nobody in any more.
        if (id !== undefined && await deletePasskey(user.id, id)) await endOtherSessions(user.id);
      }
      // confirm: how adding another passkey is confirmed (the dialog).
      return Response.json({ ok: true, passkeys: await listPasskeys(user.id), confirm: await enrollmentMethods(user.id, sessionStart, !!user.twoFactorSetup) });
    }
    // Deleting one's own account: accounts with a password confirm with it,
    // SSO accounts by typing their e-mail address. The session ends with it.
    if (action === "account-delete") {
      const user = await currentUser();
      if (!user) throw new HttpError(401, translate(locale)("Bitte melde dich an.", "Please sign in."));
      const input = (await body());
      const local = await one<{ email: string }>("SELECT email FROM local_accounts WHERE user_id=?", user.id);
      let confirm = input.confirm;
      if (local && !user.demo && await confirmsWithPassword(user.id)) {
        const { userId } = await passwordLogin({ email: local.email, password: input.password }, clientAddress(req.headers), locale);
        if (userId !== user.id) throw new HttpError(403, translate(locale)("E-Mail-Adresse oder Passwort stimmt nicht.", "E-mail address or password is wrong."));
        confirm = (await one<{ email: string }>("SELECT email FROM users WHERE id=?", user.id))?.email;
      }
      const result = await transaction(async () => await deleteOwnAccount(user, { confirm, successors: input.successors }, !!local && !user.demo && await confirmsWithPassword(user.id)));
      // The Git exports of their spaces ended with the account: their
      // working copies go with them (modules/import-export/space-git-export.ts).
      await sweepSpaceGitCopies();
      (await cookies()).delete(cookieName);
      return Response.json(result, { headers: SIGNED_OUT_HEADERS });
    }
    if (action === "logout") {
      const demoUser = await currentUser();
      if (demoUser?.demo) await endDemo(demoUser.id);
      const jar = await cookies(),
        token = jar.get(cookieName)?.value;
      // A session from the reverse proxy (modules/auth/proxy-auth.ts): the portal
      // signs out too (AUTH_PROXY_LOGOUT_URL) – else the next page would
      // sign the person in again.
      const proxied = token ? !!(await one<{ proxy_user: string | null }>("SELECT proxy_user FROM sessions WHERE token=?", hash(token)))?.proxy_user : false;
      if (token) await run("DELETE FROM sessions WHERE token=?", hash(token));
      jar.delete(cookieName);
      const portal = proxied ? proxyAuthConfig()?.logoutUrl : "";
      return Response.json(portal ? { ok: true, redirect: portalAddress(portal, `${appUrl()}/`) } : { ok: true }, { headers: SIGNED_OUT_HEADERS });
    }
    throw new HttpError(404, "Nicht gefunden");
  } catch (e) {
    // Messages of our own go out; anything else stays in the log.
    if (!(e instanceof HttpError) && !(e instanceof z.ZodError)) console.error(e);
    return Response.json(
      { error: e instanceof HttpError ? e.message : e instanceof z.ZodError ? "Ungültige Eingabe." : "Anmeldung fehlgeschlagen. Bitte erneut versuchen.", ...(e instanceof DormantSignIn ? e.answer : undefined) },
      { status: e instanceof HttpError ? e.status : e instanceof z.ZodError ? 400 : serverError(e) },
    );
  }
}
