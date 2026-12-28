"use client";
// Sign-in page: e-mail and password, passkeys, single sign-on (OIDC) – as
// far as the instance offers them. Also creating an account (the first
// account sets the instance up) and asking for a password reset link.
//
// Configured providers come first, followed by the password form when available.
import { z } from "zod/mini";
import { AuthNotice, authMessage, authRefusal } from "./auth-action";
import { useHydrated } from "@tanstack/react-router";
import { useBrand } from "@/modules/ui/ui/brand-logo";
import { formReturnPath, loginReturnPath } from "@/modules/ui/page-location";
import type { AuthenticationResponseJSON } from "@simplewebauthn/browser";
import { useSubscription } from "@/modules/ui/ui/effects";
import { lazy, Suspense, useId, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { ArrowRight, ArrowSquareOut, EnvelopeSimple, Fingerprint, ShieldCheck, SpinnerGap } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import type { LoginOptions } from "@/modules/auth/local-auth";
import { joinRefusalText } from "@/modules/workspaces/ui/join-refusal";
import type { LegalLinks } from "@/modules/platform/legal-links";
import { GITHUB_URL } from "@/modules/instance/about";
import { AppProfilesLink } from "./app-profiles-link";
import { startAppSignIn } from "@/modules/auth/app-sign-in";
import { appDeviceKey, desktopOnMac, desktopPasskeySignIn, markSignedIn } from "@/modules/ui/native-app";
import { AuthLayout } from "./auth-layout";
import { AuthFooter } from "./auth-screen";
import {
  availableSignInWays,
  chooseSignInWays,
  isSignInWay,
  passkeyPlace,
  readLastSignIn,
  writeLastSignIn,
  type PasskeyPlace,
  type SignInWay,
} from "@/modules/auth/sign-in-ways";
import { PasswordInput } from "@/modules/ui/ui/password-input";
import { isAccountTabKey } from "@/modules/shared/tab-storage";

const PlainHttpNote = lazy(() => import("./plain-http-note").then((m) => ({ default: m.PlainHttpNote })));
const SetupTokenNote = lazy(() => import("./plain-http-note").then((m) => ({ default: m.SetupTokenNote })));

// Only for "Link erneut senden": it is not part of the first load of the sign-in page.
const ConfirmButton = lazy(() => import("@/modules/ui/ui/confirm-button").then((m) => ({ default: m.ConfirmButton })));
// Restoring a backup at setup is rare: its code (and the table of server
// messages it uses) loads only when chosen.
const SetupRestore = lazy(() => import("@/modules/auth/ui/setup-restore").then((m) => ({ default: m.SetupRestore })));

// SSO and the app's hand-offs leave the page: the way is noted when they
// start, and the one before it comes back when the sign-in returns with an
// error (or the app could not open it).
const BEFORE_KEY = "flowplan:sign-in-before";
// The WebAuthn library loads only when a passkey is used: the sign-in page
// stays within its JavaScript budget (scripts/quality-check.mjs). This is
// the same test as its browserSupportsWebAuthn().
const credentialConstructor = z.function();
const browserSupportsWebAuthn = () =>
  globalThis?.PublicKeyCredential !== undefined && credentialConstructor.safeParse(globalThis.PublicKeyCredential).success;
function noteAttempt(way: SignInWay) {
  try {
    sessionStorage.setItem(BEFORE_KEY, readLastSignIn() || "");
  } catch {}
  writeLastSignIn(way);
}
function undoAttempt() {
  try {
    const before = sessionStorage.getItem(BEFORE_KEY);
    if (before === null) return;
    sessionStorage.removeItem(BEFORE_KEY);
    writeLastSignIn(isSignInWay(before) ? before : null);
  } catch {}
}

// "confirm": registered, waiting for the link from the e-mail.
// "totp": the password was right, a code from the authenticator app follows.
type Mode = "signin" | "register" | "forgot" | "confirm" | "totp";
type Props = Partial<LoginOptions> & {
  error?: string;
  // "confirmed": the address was confirmed from another browser.
  notice?: "confirmed";
  instanceName?: string;
  mode?: Mode;
  // Legal notice and privacy policy of the instance (when set).
  legal?: LegalLinks;
  // The source of the running code (FLOWPLAN_SOURCE_URL, modules/instance/about.ts).
  sourceUrl?: string;
};

class LoginRefusal extends AuthNotice {
  dormant?: "mail" | "request";
  request?: string;
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

// Sign-ins in the desktop or mobile app carry its device key: they then
// last as long as the app's (modules/auth/app-devices.ts).
const DEVICE_PATHS = new Set(["password", "totp-login", "register", "passkey"]);
type LoginFields =
  | { email: string; password?: string; remember?: boolean; name?: string; invite?: string; setup?: string; join?: string }
  | { code: string }
  | { token: string }
  | (AuthenticationResponseJSON & { remember: boolean });
async function post(path: string, body?: LoginFields) {
  const device = DEVICE_PATHS.has(path) ? appDeviceKey() : null;
  const payload = device && body && (z.util.isObject(body) || Array.isArray(body)) ? { ...body, device } : body;
  const response = await fetch(`/api/auth/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    // The table of server messages is large and only needed after a failure:
    // loaded then, so it stays out of the sign-in page's script.
    const { serverMessage } = await import("@/modules/i18n/i18n-errors");
    // The status goes along: a passkey the instance does not know (401)
    // leads to the browser in the desktop app. A dormant account
    // (modules/auth/dormant-accounts.ts) says so, with a request token without e-mail.
    const refusal = new LoginRefusal(authRefusal(response.status, serverMessage(data?.error), payload, data?.request), response.status);
    if (response.status === 403 && (data?.dormant === "mail" || data?.dormant === "request")) {
      refusal.dormant = data.dormant;
      if (data.dormant === "request") refusal.request = data.request;
    }
    throw refusal;
  }
  return data;
}

export default function Login({
  demo = false,
  configured = false,
  localLogin = false,
  signupOpen = false,
  firstAccount = false,
  invitedEmail = "",
  joinWorkspace = "",
  joinError = "",
  mail = false,
  remember: rememberAvailable = false,
  ldap = false,
  plainHttp = false,
  unprotectedSetup = false,
  proxyName = "",
  proxyOnly = false,
  error,
  notice: initialNotice,
  instanceName = "",
  mode: initialMode,
  legal,
  sourceUrl = GITHUB_URL,
}: Props) {
  const t = useT();
  const hydrated = useHydrated();
  // A domain profile's name over the instance's (#1127, modules/publishing/branding.ts).
  const brandName = useBrand().name;
  // The password form: accounts with e-mail and password, or the LDAP directory.
  const passwordForm = localLogin || ldap;
  const [mode, setMode] = useState<Mode>(initialMode || (firstAccount ? "register" : "signin"));
  // The first start: restore an existing instance from a backup instead (#128).
  const [restoring, setRestoring] = useState(false);
  const [busy, setBusy] = useState(""),
    [message, setMessage] = useState(error || ""),
    [notice, setNotice] = useState(
      initialNotice === "confirmed" ? t("Deine E-Mail-Adresse ist bestätigt – melde dich jetzt an.", "Your e-mail address is confirmed – sign in now.") : "",
    ),
    [pendingEmail, setPendingEmail] = useState(""),
    // Second step: a recovery code instead of the code from the app.
    [recovery, setRecovery] = useState(false),
    // A dormant account without e-mail: "Reaktivierung beantragen".
    [request, setRequest] = useState("");
  const [loginUrl, setLoginUrl] = useState("/api/auth/login");
  // The reverse proxy's portal (AUTH_PROXY_LOGIN_URL, modules/auth/proxy-auth.ts).
  const [proxyUrl, setProxyUrl] = useState("/api/auth/proxy-login");
  const [passkeys, setPasskeys] = useState(false);
  // Without HTTPS e-mail and password come first (#1591).
  const [passkeysHere, setPasskeysHere] = useState<PasskeyPlace>("offer");
  // "Stay signed in on this device": for password, passkey and SSO alike.
  const [remember, setRemember] = useState(false);
  const stay = rememberAvailable && remember;
  // The desktop and mobile apps sign in with passkeys and SSO in the system
  // browser (modules/auth/desktop-sign-in.ts): in the app these buttons hand over to
  // it, in the browser ?desktop= carries the app's request through the sign-in.
  const [appKind, setAppKind] = useState<string>();
  const desktopApp = !!appKind;
  // Except passkeys in the Windows desktop app (#165): Windows Hello opens
  // over the app, so the page's own button signs in; when that fails or is
  // cancelled, "Im Browser anmelden" hands over to the browser after all.
  const [passkeyInApp, setPasskeyInApp] = useState(false);
  // The Mac app with Touch ID in its window (#356): that authenticator only
  // knows passkeys made in the app, never the iCloud Keychain – so "Mit
  // Passkey anmelden" stays the hand-off (the browser has the Keychain) and
  // "Mit Touch ID dieser App" is the second way.
  const [passkeyKeychain, setPasskeyKeychain] = useState(false);
  // The desktop app on a Mac: the hand-off says it is for the Keychain.
  const [desktopMac, setDesktopMac] = useState(false);
  const keychainNote = useId();
  // After a failed passkey in the window: "failed" offers the browser under
  // the buttons, "unknown" (the instance does not know the passkey) right
  // in the error.
  const [passkeyFallback, setPasskeyFallback] = useState<"" | "failed" | "unknown">("");
  // The app's hand-off for passkeys: everywhere in the apps but Windows.
  const passkeyHandOff = desktopApp && (!passkeyInApp || passkeyKeychain);
  // In the apps the hand-off (passkey, SSO) and a password sign-in with
  // the app's device key stay signed in anyway; an older app without a key
  // signs in with the password like a browser and gets the box for it.
  const [appKey, setAppKey] = useState(false);
  const [desktopRequest, setDesktopRequest] = useState("");
  // The app's sign-in being handed over (#109): its button shows a spinner.
  const [handingOff, setHandingOff] = useState<"" | "sso" | "passkey" | "browser">("");
  // Known in the page only (storage, passkeys, the app): until then the
  // ways stay invisible so controls do not move under a finger.
  const [ready, setReady] = useState(false);
  const [lastWay, setLastWay] = useState<SignInWay | null>(null);
  const usedWay = useRef<SignInWay | null>(null);
  const lastHint = useId();
  const passwordId = useId();
  const rememberBox = rememberAvailable && (!desktopApp || (passwordForm && !appKey)) && (
    <label className="login-remember" title={t("Nur auf eigenen Geräten. Die Anmeldung bleibt bestehen, solange du K-Note nutzt.", "Only on your own devices. You stay signed in while you use K-Note.")}>
      <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
      {t("Angemeldet bleiben", "Stay signed in")}
    </label>
  );
  // Signed out (or the session ended): nothing of the last person stays in
  // the tab – recent pages, the Ask-AI conversation, history titles
  // (modules/shared/tab-storage.ts).
  const [initialError] = useState(error);
  useSubscription(() => {
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const key = sessionStorage.key(i);
        if (key && isAccountTabKey(key)) sessionStorage.removeItem(key);
      }
    } catch {}
    const params = new URLSearchParams(location.search);
    const request = params.get("desktop") || "";
    const desktopReturn = /^[A-Za-z0-9_-]{43}$/.test(request) ? `/api/auth/desktop?challenge=${request}${params.get("scheme") === "knote" ? "&scheme=knote" : ""}` : "";
    setDesktopRequest(desktopReturn);
    const app = /Flowplan(Desktop|Mobile)\//.exec(navigator.userAgent)?.[1];
    setAppKind(app);
    setAppKey(!!app && !!appDeviceKey());
    const update = () => {
      // Through an invitation link for several people, SSO comes back to it.
      const join = new URLSearchParams(location.search).get("join");
      // A form that asked for a sign-in comes back to it (#416).
      const form = formReturnPath(new URLSearchParams(location.search).get("form"));
      const back = encodeURIComponent(desktopReturn || form || loginReturnPath(join ? `/?join=${join}` : `/${location.hash}`));
      setLoginUrl(`/api/auth/login?returnTo=${back}`);
      setProxyUrl(`/api/auth/proxy-login?returnTo=${back}`);
    };
    update();
    setPasskeys(browserSupportsWebAuthn());
    setPasskeysHere(passkeyPlace({ secure: window.isSecureContext, protocol: location.protocol, mobileApp: /FlowplanMobile\//.test(navigator.userAgent) }));
    const desktopPasskeys = desktopPasskeySignIn();
    setPasskeyInApp(desktopPasskeys !== null && desktopPasskeys !== "browser" && browserSupportsWebAuthn());
    setPasskeyKeychain(desktopPasskeys === "keychain" && browserSupportsWebAuthn());
    setDesktopMac(desktopOnMac());
    // Back from SSO with an error: the way before it comes first again.
    if (initialError) undoAttempt();
    else
      try {
        sessionStorage.removeItem(BEFORE_KEY);
      } catch {}
    setLastWay(readLastSignIn());
    setReady(true);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [initialError]);
  // Signed in: back to where the visitor wanted to go. A new account keeps
  // the invitation link it came with: signed in, the page takes the
  // invitation over (app/page.tsx), as the address is not confirmed yet.
  const done = (registered = false) => {
    // The way that signed in comes first next time on this device.
    if (usedWay.current) writeLastSignIn(usedWay.current);
    if (location.pathname === "/share-target") return location.reload();
    if (desktopRequest) return location.assign(desktopRequest);
    const form = formReturnPath(new URLSearchParams(location.search).get("form"));
    if (form) return location.assign(form);
    const path = loginReturnPath(`/${location.hash}`);
    const query = new URLSearchParams(location.search);
    const invite = registered && query.get("invite");
    // An invitation link for several people (#320): signed in, the page
    // joins the workspace (app/page.tsx) – after signing in as after signing up.
    const join = joinWorkspace ? query.get("join") : null;
    history.replaceState(null, "", invite ? `/?invite=${encodeURIComponent(invite)}${path.slice(1)}` : join ? `/?join=${encodeURIComponent(join)}${path.slice(1)}` : path);
    markSignedIn();
    location.reload();
  };
  const begin = (key: string) => {
    setBusy(key);
    setMessage("");
    // The link in the error goes with the error; the line under the buttons stays.
    setPasskeyFallback((was) => (was === "unknown" ? "failed" : was));
  };
  const refused = (e: Parameters<typeof authMessage>[0]) => {
    const message = authMessage(e);
    if (e instanceof LoginRefusal && e.dormant) {
      setMode("signin");
      setNotice(message);
      setRequest(e.request || "");
    } else setMessage(message);
    setBusy("");
  };
  const run = (key: string, action: () => Promise<void>) => {
    begin(key);
    action().catch(refused);
  };
  const field = (form: FormData, name: string) => String(form.get(name) || "");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (mode === "signin")
      run("password", async () => {
        usedWay.current = "password";
        const result = await post("password", { email: field(form, "email"), password: field(form, "password"), remember: stay });
        if (result?.twoFactor) {
          setBusy("");
          setRecovery(false);
          setMode("totp");
          return;
        }
        done();
      });
    else if (mode === "totp")
      run("totp", async () => {
        await post("totp-login", { code: field(form, "code") });
        done();
      });
    else if (mode === "register")
      run("register", async () => {
        usedWay.current = "password";
        const query = new URLSearchParams(location.search);
        const invite = query.get("invite") || undefined,
          setup = query.get("setup") || undefined,
          join = (joinWorkspace && query.get("join")) || undefined;
        const result = await post("register", { name: field(form, "name"), email: field(form, "email"), password: field(form, "password"), invite, setup, join });
        // The instance sends e-mail: the account waits for the link.
        if (result?.pending) {
          setBusy("");
          setPendingEmail(String(result.email || field(form, "email")));
          setMode("confirm");
          return;
        }
        done(true);
      });
    else
      run("forgot", async () => {
        await post("reset-request", { email: field(form, "email") });
        setBusy("");
        setNotice(
          t(
            "Wenn es ein Konto mit dieser Adresse gibt, ist ein Link zum Zurücksetzen unterwegs.",
            "If there is an account with this address, a reset link is on its way.",
          ),
        );
      });
  };
  const signInWithPasskey = async () => {
    const options = await post("passkey-options");
    const { startAuthentication } = await import("@simplewebauthn/browser");
    let response;
    try {
      response = await startAuthentication({ optionsJSON: options });
    } catch {
      throw new AuthNotice(t("Anmeldung mit Passkey abgebrochen.", "Passkey sign-in was cancelled."));
    }
    const result = await post("passkey", { ...response, remember: stay });
    usedWay.current = "passkey";
    // Only if the person asked for a code after the passkey as well.
    if (result?.twoFactor) {
      setBusy("");
      setRecovery(false);
      setMode("totp");
      return;
    }
    done();
  };
  const passkey = () =>
    run("passkey", async () => {
      try {
        await signInWithPasskey();
      } catch (e) {
        // In the desktop app (Windows Hello, the Mac's Touch ID) cancelled
        // or failing – the browser is offered; for a passkey the instance
        // does not know (one from the app, the Keychain's is in the browser)
        // right in the error.
        if (passkeyInApp) setPasskeyFallback(e instanceof Object && "status" in e && e.status === 401 ? "unknown" : "failed");
        throw e;
      }
    });
  const devWorkspace = () =>
    run("demo", async () => {
      await post("demo");
      done();
    });
  // In the apps: the bridge where the app has one, else the link the app
  // catches. A hand-off that fails or goes unanswered is said here and
  // reported to the instance's log (modules/auth/app-sign-in.ts).
  const handOff = (kind: "sso" | "passkey" | "browser") => (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    setMessage("");
    setHandingOff(kind);
    noteAttempt(kind === "browser" ? "password" : kind);
    const how = startAppSignIn(kind === "sso" ? "sso" : null, (failure) => {
      setHandingOff("");
      if (!failure) return;
      undoAttempt();
      setMessage(
        failure.reason === "failed"
          ? `${t("Die App konnte die Anmeldung nicht öffnen", "The app could not open the sign-in")} (${failure.error || failure.stage}).`
          : t(
              "Die App hat die Anmeldung nicht geöffnet. Aktualisiere die K-Note-App und versuche es noch einmal. Passiert es wieder, melde es bitte – das Protokoll der Instanz enthält die Einzelheiten.",
              "The app did not open the sign-in. Update the K-Note app and try again. If it happens again, please report it – the instance's log has the details.",
            ),
      );
    });
    if (how === "bridge") event.preventDefault();
  };
  const switchTo = (next: Mode) => {
    setMode(next);
    setMessage("");
    setNotice("");
  };
  // The ways this instance and this browser offer.
  const passkeyButton = localLogin && passkeys && (!desktopApp || passkeyInApp);
  // On the Mac: the hand-off first, the window's Touch ID as the second way.
  const passkeyTouchId = passkeyButton && passkeyKeychain;
  const choice = chooseSignInWays(
    availableSignInWays({ proxy: !!proxyName, sso: configured, passkey: localLogin && passkeysHere !== "none" && (passkeyHandOff || passkeyButton), password: passwordForm }),
    lastWay,
    passkeysHere,
  );
  const signingIn = mode === "signin" && !restoring;
  // Announce sign-in and account creation until the workspace loads.
  const entering = busy === "password" || busy === "passkey" || busy === "totp" || busy === "demo" || busy === "register";
  const providers = choice.main && choice.main !== "password" ? [choice.main, ...choice.secondary] : choice.secondary;
  const title = restoring
    ? [t("Aus einer Sicherung", "Restore from"), t("wiederherstellen.", "a backup.")]
    : mode === "register"
      ? firstAccount
        ? [t("Willkommen bei", "Welcome to"), t("deinem K-Note.", "your K-Note.")]
        : [t("Konto", "Create your"), t("erstellen.", "account.")]
      : mode === "confirm" || mode === "totp"
        ? [t("Fast", "Almost"), t("geschafft.", "there.")]
        : mode === "forgot"
          ? [t("Passwort", "Forgot your"), t("vergessen?", "password?")]
          : [t("Willkommen zurück.", "Welcome back.")];
  const lastUsed = (way: SignInWay) => choice.lastUsed && choice.main === way;
  const describedBy = (way: SignInWay) => (lastUsed(way) ? lastHint : undefined);
  const lastUsedHint = (way: SignInWay) =>
    lastUsed(way) && (
      <p id={lastHint} className="login-last-used m-[calc(-1*theme(--spacing-fixed-4))_0_theme(--spacing-fixed-2)] text-center [font-size:var(--text-fixed-sm)] text-muted-foreground">
        {t("Zuletzt verwendet", "Last used||sign-in way")}
      </p>
    );
  const wayClass = (way: SignInWay) => `button wide login-way${!passwordForm && choice.main === way ? " primary" : ""}`;
  const ssoWay = configured && (
    <>
      <a
        className={wayClass("sso")}
        href={desktopApp ? "/api/auth/desktop?via=sso" : stay ? `${loginUrl}&remember=1` : loginUrl}
        title={desktopApp ? t("Öffnet die Anmeldung im Browser", "Opens the sign-in in your browser") : undefined}
        onClick={desktopApp ? handOff("sso") : () => noteAttempt("sso")}
        aria-busy={handingOff === "sso" || undefined}
        aria-describedby={describedBy("sso")}
      >
        {handingOff === "sso" ? <SpinnerGap size={19} className="spin" /> : <ShieldCheck size={19} />}
        {t("Mit SSO anmelden", "Sign in with SSO")}
        {desktopApp && <ArrowSquareOut size={16} />}
      </a>
      {lastUsedHint("sso")}
    </>
  );
  // The portal signs in and sends the person back here, where the proxy's
  // headers sign them in (no hand-off in the apps: their web view follows).
  const proxyWay = !!proxyName && (
    <>
      <a className={wayClass("proxy")} href={proxyUrl} onClick={() => noteAttempt("proxy")} aria-describedby={describedBy("proxy")}>
        <ShieldCheck size={19} />
        {t(`Mit ${proxyName} anmelden`, `Sign in with ${proxyName}`)}
      </a>
      {lastUsedHint("proxy")}
    </>
  );
  // The browser hand-off after a passkey in the window did not work.
  const browserPasskeyLink = (
    <a
      href="/api/auth/desktop"
      onClick={handOff("passkey")}
      aria-busy={handingOff === "passkey" || undefined}
      title={t(
        "Öffnet die Anmeldung im Browser – dort kannst du deinen Passkey verwenden",
        "Opens the sign-in in your browser, where you can use your passkey",
      )}
    >
      {t("Im Browser anmelden", "Sign in in the browser")}
      {handingOff === "passkey" ? <SpinnerGap size={14} className="spin" /> : <ArrowSquareOut size={14} />}
    </a>
  );
  const keychainDescription = t("Öffnet deinen Browser – für Passkeys aus dem Schlüsselbund", "Opens your browser – for passkeys from the Keychain");
  const passkeyWay = localLogin && (
    <>
      {passkeyHandOff && (
        <a
          className={wayClass("passkey")}
          href="/api/auth/desktop"
          onClick={handOff("passkey")}
          aria-busy={handingOff === "passkey" || undefined}
          aria-describedby={[describedBy("passkey"), desktopMac ? keychainNote : undefined].filter(Boolean).join(" ") || undefined}
          title={desktopMac ? keychainDescription : t("Öffnet die Anmeldung im Browser", "Opens the sign-in in your browser")}
        >
          {handingOff === "passkey" ? <SpinnerGap size={19} className="spin" /> : <Fingerprint size={19} />}
          {t("Mit Passkey anmelden", "Sign in with a passkey")}
          <ArrowSquareOut size={16} />
        </a>
      )}
      {passkeyHandOff && desktopMac && (
        <p id={keychainNote} className="sr-only" data-keychain-note="">
          {keychainDescription}
        </p>
      )}
      {passkeyButton && !passkeyTouchId && (
        <button className={wayClass("passkey")} onClick={passkey} disabled={!hydrated || !!busy} aria-describedby={describedBy("passkey")}>
          {busy === "passkey" ? <SpinnerGap className="spin" /> : <Fingerprint size={19} />}
          {t("Mit Passkey anmelden", "Sign in with a passkey")}
        </button>
      )}
      {lastUsedHint("passkey")}
      {passkeyTouchId && (
        <p className="login-browser login-app-passkey">
          {t("Passkey in dieser App erstellt?", "Passkey created in this app?")}{" "}
          <button type="button" className="text-button" onClick={passkey} disabled={!hydrated || !!busy} data-app-passkey="">
            {busy === "passkey" ? <SpinnerGap size={14} className="spin" /> : <Fingerprint size={14} />}
            {t("Mit Touch ID dieser App", "With this app's Touch ID")}
          </button>
        </p>
      )}
      {/* On the Mac the hand-off is right above: no second link for a cancelled prompt. */}
      {passkeyInApp && passkeyFallback === "failed" && !passkeyKeychain && (
        <p className="login-browser" data-passkey-fallback="">
          {t("Passkey hat nicht geklappt?", "Passkey didn't work?")} {browserPasskeyLink}
        </p>
      )}
    </>
  );
  const way = (which: SignInWay) => (which === "proxy" ? proxyWay : which === "sso" ? ssoWay : which === "passkey" ? passkeyWay : null);
  // In the app, password managers offer nothing: iOS AutoFill only matches
  // the app's own domains, never a self-hosted instance (flowplan-app#5).
  // The system browser's sign-in sheet shows this page with password and
  // code, where they fill in both.
  const browserAction = (
    <a
      href="/api/auth/desktop"
      onClick={handOff("browser")}
      aria-busy={handingOff === "browser" || undefined}
      title={t(
        "Öffnet die Anmeldung im Browser – dort füllt dein Passwort-Manager Passwort und Code aus",
        "Opens the sign-in in your browser, where your password manager fills in the password and code",
      )}
    >
      {t("Im Browser anmelden", "Sign in in the browser")}
      {handingOff === "browser" ? <SpinnerGap size={14} className="spin" /> : <ArrowSquareOut size={14} />}
    </a>
  );
  const browserLink = (
    <p className="login-browser">
      {t("Passwort-Manager füllt nichts aus?", "Password manager not filling in?")}{" "}
      {browserAction}
    </p>
  );
  const passwordFormBlock = passwordForm && mode !== "confirm" && mode !== "totp" && !restoring && (
    <div className="login-password display-grid gap-fixed-12">
      <form
        method="post"
        action="/api/auth/no-script"
        className="login-form"
        aria-label={signingIn && !ldap ? t("Mit E-Mail und Passwort", "With e-mail and password") : undefined}
        onSubmit={submit}
      >
        {mode === "register" && (
          <label>
            {t("Name", "Name")}
            <input name="name" autoComplete="name" required maxLength={80} />
          </label>
        )}
        <label>
          {ldap && mode === "signin" ? t("E-Mail-Adresse oder Benutzername", "E-mail address or user name") : t("E-Mail-Adresse", "E-mail address")}
          {/* An invitation link: the new account is created for the
              address it is for (the invitation is taken over with it). */}
          <input
            key={mode === "register" && invitedEmail ? "invited" : "email"}
            name="email"
            type={ldap && mode === "signin" ? "text" : "email"}
            autoComplete={mode === "signin" ? "username webauthn" : "email"}
            defaultValue={mode === "register" && invitedEmail ? invitedEmail : undefined}
            readOnly={mode === "register" && !!invitedEmail}
            required
            maxLength={200}
          />
          {mode === "register" && invitedEmail && <small>{t("Die Einladung gilt für diese Adresse.", "The invitation is for this address.")}</small>}
        </label>
        {mode !== "forgot" && (
          <div className="login-field display-grid gap-fixed-5">
            {/* "Vergessen?" next to the label, outside it: not part of the field's name. */}
            <div className="login-label-row flex items-baseline justify-between">
              <label htmlFor={passwordId}>{t("Passwort", "Password")}</label>
              {mode === "signin" && appKind === "Desktop" && <span className="login-browser">{browserAction}</span>}
              {mode === "signin" && mail && localLogin && (
                <button
                  type="button"
                  className="text-button login-forgot"
                  disabled={!hydrated}
                  aria-label={t("Passwort vergessen?", "Forgot password?")}
                  onClick={() => switchTo("forgot")}
                >
                  {t("Vergessen?", "Forgot?")}
                </button>
              )}
            </div>
            <PasswordInput
              id={passwordId}
              name="password"
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              required
              minLength={mode === "register" ? 10 : undefined}
              maxLength={200}
            />
            {mode === "register" && <small>{t("Mindestens 10 Zeichen.", "At least 10 characters.")}</small>}
          </div>
        )}
        {signingIn && rememberBox && <div className="login-options flex items-center [font-size:var(--text-fixed-md)]">{rememberBox}</div>}
        <button className="button primary wide" disabled={!hydrated || !!busy} aria-describedby={signingIn ? describedBy("password") : undefined}>
          {busy && busy !== "passkey" && busy !== "demo" ? <SpinnerGap className="spin" /> : null}
          {mode === "register" ? t("Konto erstellen", "Create account") : mode === "forgot" ? t("Link senden", "Send link") : t("Anmelden", "Sign in")}
        </button>
        {signingIn && lastUsedHint("password")}
      </form>
      {mode === "signin" && appKind === "Mobile" && browserLink}
    </div>
  );
  return (
    <AuthLayout login signedOut>
      <div className="login-column flex w-full" data-mode={restoring ? "restore" : mode}>
        <header className="login-head">
          <p className="sr-only" role="status" aria-live="polite">
            {entering ? (busy === "register" ? t("Konto wird erstellt …", "Creating account …") : t("Anmeldung läuft …", "Signing in …")) : ""}
          </p>
          <h1 className="auth-login-heading">{title.join(" ")}</h1>
          {(brandName || instanceName || !firstAccount) && <p className="login-instance auth-login-subheading">{brandName || instanceName || "K-Note"}</p>}
          {restoring ? null : mode === "register" && firstAccount ? (
            <p>
              {t(
                "Erstelle das erste Konto. Es verwaltet die Instanz und kann weitere Personen einladen.",
                "Create the first account. It administers the instance and can invite others.",
              )}
            </p>
          ) : mode === "forgot" ? (
            <p>{t("Wir schicken dir einen Link, mit dem du ein neues Passwort festlegst.", "We send you a link to set a new password.")}</p>
          ) : mode === "totp" ? (
            <p>
              {recovery
                ? t("Gib einen deiner Wiederherstellungscodes ein. Jeder funktioniert einmal.", "Enter one of your recovery codes. Each works once.")
                : t("Gib den sechsstelligen Code aus deiner Authenticator-App ein.", "Enter the six-digit code from your authenticator app.")}
            </p>
          ) : null}
        </header>
        <div className="login-body display-grid gap-fixed-10 pt-fixed-28">
          {message && (
            <div role="alert" className="error">
              {message}
              {passkeyInApp && passkeyFallback === "unknown" && (
                <span className="login-browser login-error-next" data-passkey-fallback="">
                  {passkeyKeychain
                    ? t("Passkey aus dem Schlüsselbund?", "Passkey from the Keychain?")
                    : t("Passkey woanders gespeichert?", "Passkey saved elsewhere?")}{" "}
                  {browserPasskeyLink}
                </span>
              )}
            </div>
          )}
          {desktopRequest && !notice && (
            <div role="status" className="login-notice p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] rounded-[theme(--spacing-fixed-9)] [background:var(--blue-light)] text-foreground [font-size:var(--text-fixed-md)] text-left">
              {t("Melde dich an, um die K-Note-App mit deinem Konto zu verbinden.", "Sign in to connect the K-Note app to your account.")}
            </div>
          )}
          {notice && (
            <div role="status" className="login-notice p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] rounded-[theme(--spacing-fixed-9)] [background:var(--blue-light)] text-foreground [font-size:var(--text-fixed-md)] text-left">
              {notice}
              {request && (
                <button
                  type="button"
                  className="button compact login-request"
                  disabled={!hydrated || !!busy}
                  onClick={() =>
                    run("request", async () => {
                      await post("reactivation-request", { token: request });
                      setRequest("");
                      setBusy("");
                      setNotice(t("Die Administration ist informiert und kann dein Konto wieder aktivieren.", "The administrators are informed and can reactivate your account."));
                    })
                  }
                >
                  {t("Reaktivierung beantragen", "Request reactivation")}
                </button>
              )}
            </div>
          )}
          {joinWorkspace && !notice && (
            <div role="status" className="login-notice p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] rounded-[theme(--spacing-fixed-9)] [background:var(--blue-light)] text-foreground [font-size:var(--text-fixed-md)] text-left" data-join-notice>
              {signupOpen
                ? t(`Du bist zu „${joinWorkspace}“ eingeladen. Melde dich an oder registriere dich, um beizutreten.`, `You are invited to “${joinWorkspace}”. Sign in or sign up to join.`)
                : t(`Du bist zu „${joinWorkspace}“ eingeladen. Melde dich an, um beizutreten.`, `You are invited to “${joinWorkspace}”. Sign in to join.`)}
            </div>
          )}
          {joinError && (
            <div role="alert" className="error" data-join-error>
              {joinRefusalText(joinError, t)}
            </div>
          )}
          {restoring && (
            <Suspense fallback={null}>
              <SetupRestore onCancel={() => setRestoring(false)} />
            </Suspense>
          )}
          {mode === "confirm" && (
            <div className="login-confirm display-grid justify-items-center gap-fixed-12 m-[theme(--spacing-fixed-4)_0_theme(--spacing-fixed-18)] text-center">
              <EnvelopeSimple size={30} aria-hidden />
              <p>
                {t("Wir haben einen Bestätigungslink an", "We sent a confirmation link to")} <strong>{pendingEmail}</strong>{" "}
                {t(
                  "geschickt. Öffne ihn, um dein Konto zu bestätigen – danach bist du direkt angemeldet.",
                  ". Open it to confirm your account – you are signed in right away.",
                )}
              </p>
              <small className="muted">{t("Nichts angekommen? Schau auch im Spam-Ordner nach.", "Nothing arrived? Also check the spam folder.")}</small>
              <Suspense fallback={<div className="button wide" aria-hidden="true" style={{ visibility: "hidden" }} />}>
                <ConfirmButton
                  className="button wide"
                  disabled={!hydrated || !!busy}
                  icon={<EnvelopeSimple size={18} />}
                  done={t("Unterwegs", "On its way")}
                  onClick={async () => {
                    begin("resend");
                    try {
                      await post("verify-resend", { email: pendingEmail });
                      setBusy("");
                      return true;
                    } catch (e) {
                      refused(e);
                      return false;
                    }
                  }}
                >
                  {t("Link erneut senden", "Send the link again")}
                </ConfirmButton>
              </Suspense>
            </div>
          )}
          {passwordForm && mode === "totp" && (
            <form method="post" action="/api/auth/no-script" className="login-form" onSubmit={submit}>
              <label>
                {recovery ? t("Wiederherstellungscode", "Recovery code") : t("Code aus der App", "Code from the app")}
                <input
                  key={recovery ? "recovery" : "code"}
                  name="code"
                  required
                  autoFocus
                  autoComplete={recovery ? "off" : "one-time-code"}
                  inputMode={recovery ? "text" : "numeric"}
                  pattern={recovery ? undefined : "[0-9 ]{6,7}"}
                  maxLength={recovery ? 20 : 7}
                  placeholder={recovery ? "xxxxx-xxxxx" : "123456"}
                />
              </label>
              <button className="button primary wide" disabled={!hydrated || !!busy}>
                {busy === "totp" ? <SpinnerGap className="spin" /> : null}
                {t("Bestätigen", "Confirm")}
              </button>
              <div className="login-options flex items-center [font-size:var(--text-fixed-md)]">
                <button type="button" className="text-button" onClick={() => setRecovery(!recovery)}>
                  {recovery ? t("Code aus der App verwenden", "Use a code from the app") : t("Wiederherstellungscode verwenden", "Use a recovery code")}
                </button>
                <button type="button" className="text-button" disabled={!hydrated} onClick={() => switchTo("signin")}>
                  {t("Zurück", "Back")}
                </button>
              </div>
            </form>
          )}
          {passwordForm && mode === "totp" && desktopApp && browserLink}
          {signingIn ? (
            <div className="login-ways relative display-grid" data-pending={ready ? undefined : ""}>
              {providers.map((provider) => (
                <div key={provider} className="login-way-group display-grid gap-fixed-10">
                  {way(provider)}
                </div>
              ))}
              {passwordFormBlock}
              {proxyOnly && !proxyName && !configured && (
                <div className="callout">
                  {t(
                    "Melde dich über das Portal an, über das du K-Note erreichst – danach bist du hier automatisch angemeldet.",
                    "Sign in through the portal you reach K-Note from – you are then signed in here automatically.",
                  )}
                </div>
              )}
              {!configured && !passwordForm && !proxyName && !proxyOnly && !demo && (
                <div className="callout">
                  {t(
                    "Die Anmeldung wird über deinen OIDC-Anbieter eingerichtet. Wie das geht, steht in der Dokumentation unter „Anmeldung mit OIDC“.",
                    "Sign-in is set up with your OIDC provider. The documentation explains how under “Sign-in with OIDC”.",
                  )}{" "}
                  <a href="https://docs.flowplan.org/sign-in">docs.flowplan.org/sign-in</a>
                </div>
              )}
              {demo && (
                <button className={choice.main ? "button wide login-way login-demo" : "button primary wide login-way"} onClick={devWorkspace} disabled={!hydrated || !!busy}>
                  {busy === "demo" ? <SpinnerGap className="spin" /> : <ArrowRight />}
                  {t("Lokalen Arbeitsbereich öffnen", "Open local workspace")}
                </button>
              )}
              {!passwordForm && rememberBox && <div className="login-options flex items-center [font-size:var(--text-fixed-md)]">{rememberBox}</div>}
            </div>
          ) : (
            passwordFormBlock
          )}
        </div>
        {/* One quiet line: creating an account, another server (in the app). */}
        {signingIn ? (
          <p className="login-more flex-wrap justify-center gap-[0_theme(--spacing-fixed-10)] m-[theme(--spacing-fixed-18)_0_0] [font-size:var(--text-fixed-base)] text-muted-foreground">
            {localLogin && signupOpen && (
              <button type="button" className="text-button" disabled={!hydrated} onClick={() => switchTo("register")}>
                {t("Konto erstellen", "Create account")}
              </button>
            )}
            {/* In the mobile app: back to its profiles (another instance, #69). */}
            <AppProfilesLink inline />
          </p>
        ) : (
          <>
            {mode === "register" && firstAccount && !restoring && (
              <p className="login-switch">
                {t("Umzug oder Neuinstallation?", "Moving or reinstalling?")}{" "}
                <button type="button" className="text-button" disabled={!hydrated} onClick={() => setRestoring(true)}>
                  {t("Aus Sicherung wiederherstellen", "Restore from a backup")}
                </button>
              </p>
            )}
            {localLogin && !restoring && mode !== "totp" && (!firstAccount || mode === "forgot" || mode === "confirm") && (
              <p className="login-switch">
                {t("Schon ein Konto?", "Already have an account?")}{" "}
                <button type="button" className="text-button" disabled={!hydrated} onClick={() => switchTo("signin")}>
                  {t("Anmelden", "Sign in")}
                </button>
              </p>
            )}
            <AppProfilesLink />
          </>
        )}
        <Suspense fallback={null}>
          {firstAccount && unprotectedSetup && <SetupTokenNote />}
          {plainHttp && <PlainHttpNote />}
        </Suspense>
      </div>
      {/* One quiet line: legal links and the language. */}
      <AuthFooter legal={legal} sourceUrl={sourceUrl} />
    </AuthLayout>
  );
}
