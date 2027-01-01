"use client";
// Sign-in page: e-mail and password, passkeys, single sign-on (OIDC) – as
// far as the instance offers them. Also creating an account (the first
// account sets the instance up) and asking for a password reset link.
//
// Signing in shows the fastest way first (lib/sign-in-ways.ts): one large
// button for the way last used on this device, the other ways below it,
// "Mit E-Mail und Passwort" opens the form in place – on phones at the
// bottom, in reach of the thumb.
import { BrandLogo, useBrand } from "./brand-logo";
import { formReturnPath, loginReturnPath } from "@/lib/page-location";
import { wholeCatalog } from "@/lib/i18n-whole";
import { lazy, Suspense, useEffect, useId, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { loadView } from "./load-view";
import { ArrowRight, ArrowSquareOut, EnvelopeSimple, Fingerprint, ShieldCheck, SpinnerGap } from "@phosphor-icons/react";
import { PlainHttpNote, SetupTokenNote } from "./plain-http-note";
import { useT } from "./i18n";
import type { LoginOptions } from "@/lib/local-auth";
import { joinRefusalText } from "./join-refusal";
import type { LegalLinks } from "@/lib/legal-links";
import { GITHUB_URL } from "@/lib/about";
import { tr } from "@/lib/locale-tag";
import { jsonPost, serverFetch } from "@/lib/server-fetch";
import { AppProfilesLink } from "./app-profiles-link";
import { startAppSignIn } from "@/lib/app-sign-in";
import { appDeviceKey, desktopOnMac, desktopPasskeySignIn, markSignedIn } from "@/lib/native-app";
import { AuthLayout } from "./auth-layout";
import { AuthFooter } from "./auth-screen";
import { useFocusOnChange } from "./focus-after";
import {
  availableSignInWays,
  chooseSignInWays,
  isSignInWay,
  passkeyPlace,
  readLastSignIn,
  writeLastSignIn,
  type PasskeyPlace,
  type SignInWay,
} from "@/lib/sign-in-ways";
import { NoScriptNote } from "./no-script-note";
import { PasswordInput } from "./password-input";
import { isAccountTabKey } from "@/lib/tab-storage";

// Restoring a backup at setup is rare: its code (and the table of server
// messages it uses) loads only when chosen.
// Only for "Link erneut senden": it is not part of the first load of the sign-in page.
const ConfirmButton = lazy(() => loadView(() => import("./confirm-button").then((m) => ({ default: m.ConfirmButton }))));
const SetupRestore = lazy(() => loadView(() => import("./setup-restore").then((m) => ({ default: m.SetupRestore }))));

// SSO and the app's hand-offs leave the page: the way is noted when they
// start, and the one before it comes back when the sign-in returns with an
// error (or the app could not open it).
const BEFORE_KEY = "flowplan:sign-in-before";
// The WebAuthn library loads only when a passkey is used: the sign-in page
// stays within its JavaScript budget (scripts/quality-check.mjs). This is
// the same test as its browserSupportsWebAuthn().
const browserSupportsWebAuthn = () =>
  globalThis?.PublicKeyCredential !== undefined && typeof globalThis.PublicKeyCredential === "function";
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
  // "connect": an app asks to be connected (app/oauth/authorize, #1862).
  notice?: "confirmed" | "connect";
  instanceName?: string;
  mode?: Mode;
  // Legal notice and privacy policy of the instance (when set).
  legal?: LegalLinks;
  // The source of the running code (FLOWPLAN_SOURCE_URL, lib/about.ts).
  sourceUrl?: string;
};

// Sign-ins in the desktop or mobile app carry its device key: they then
// last as long as the app's (lib/app-devices.ts).
const DEVICE_PATHS = new Set(["password", "totp-login", "register", "passkey"]);
async function post(path: string, body?: unknown) {
  const device = DEVICE_PATHS.has(path) ? appDeviceKey() : null;
  const payload = device && body && typeof body === "object" ? { ...body, device } : body;
  const response = await serverFetch(tr, `/api/auth/${path}`, jsonPost(payload));
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    // The table of server messages is large and only needed after a failure:
    // loaded then, so it stays out of the sign-in page's script.
    const [{ serverMessage }] = await Promise.all([import("@/lib/i18n-errors"), wholeCatalog()]);
    // The status goes along: a passkey the instance does not know (401)
    // leads to the browser in the desktop app. A dormant account
    // (lib/dormant-accounts.ts) says so, with a request token without e-mail.
    throw Object.assign(new Error(serverMessage((data as { error?: string }).error) || response.statusText), { status: response.status, dormant: (data as { dormant?: string }).dormant, request: (data as { request?: string }).request });
  }
  return data;
}

// The request of an app (/oauth/authorize?…) this sign-in stands on, or "".
function connectingApp() {
  if (location.pathname !== "/oauth/authorize") return "";
  const path = loginReturnPath(`${location.pathname}${location.search}`);
  return path === "/" ? "" : path;
}

export default function Login({
  demo = false,
  configured = false,
  localLogin = false,
  signupOpen = false,
  firstAccount = false,
  invitedEmail = "",
  invitation = null,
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
  // A domain profile's name over the instance's (#1127, lib/branding.ts).
  const brandName = useBrand().name;
  // The password form: accounts with e-mail and password, or the LDAP directory.
  const passwordForm = localLogin || ldap;
  const [mode, setMode] = useState<Mode>(initialMode || (firstAccount || (invitation && signupOpen) ? "register" : "signin"));
  // The first start: restore an existing instance from a backup instead (#128).
  const [restoring, setRestoring] = useState(false);
  const [busy, setBusy] = useState(""),
    [message, setMessage] = useState(error || ""),
    [notice, setNotice] = useState(
      initialNotice === "confirmed"
        ? t("Deine E-Mail-Adresse ist bestätigt – melde dich jetzt an.", "Your e-mail address is confirmed – sign in now.")
        : initialNotice === "connect"
          ? t("Eine App möchte sich mit Flowplan verbinden. Melde dich an, danach entscheidest du, was sie darf.", "An app would like to connect to Flowplan. Sign in, then you decide what it may do.")
          : "",
    ),
    [pendingEmail, setPendingEmail] = useState(""),
    // Second step: a recovery code instead of the code from the app.
    [recovery, setRecovery] = useState(false),
    // A dormant account without e-mail: "Reaktivierung beantragen".
    [request, setRequest] = useState("");
  const [loginUrl, setLoginUrl] = useState("/api/auth/login");
  // The reverse proxy's portal (AUTH_PROXY_LOGIN_URL, lib/proxy-auth.ts).
  const [proxyUrl, setProxyUrl] = useState("/api/auth/proxy-login");
  const [passkeys, setPasskeys] = useState(false);
  // Without HTTPS e-mail and password come first (#1591).
  const [passkeysHere, setPasskeysHere] = useState<PasskeyPlace>("offer");
  // "Stay signed in on this device": for password, passkey and SSO alike.
  const [remember, setRemember] = useState(false);
  const stay = rememberAvailable && remember;
  // The desktop and mobile apps sign in with passkeys and SSO in the system
  // browser (lib/desktop-sign-in.ts): in the app these buttons hand over to
  // it, in the browser ?desktop= carries the app's request through the sign-in.
  const [desktopApp, setDesktopApp] = useState(false);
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
  // ways stay invisible, so the large button does not change under a finger.
  const [ready, setReady] = useState(false);
  const [lastWay, setLastWay] = useState<SignInWay | null>(null);
  // "Mit E-Mail und Passwort": the form opened in place.
  const [formOpen, setFormOpen] = useState(false);
  const usedWay = useRef<SignInWay | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  // The form stands elsewhere on the page in every other mode and is built
  // anew there: the address typed comes along (an invitation's stays put).
  const [typedEmail, setTypedEmail] = useState("");
  const keepEmail = () => {
    const input = emailRef.current;
    if (input?.value.trim() && !input.readOnly) setTypedEmail(input.value.trim());
  };
  const focusEmail = useRef(false);
  const lastHint = useId();
  const passwordId = useId();
  // One line: "Stay signed in" on the left, "Forgot password?" on the right.
  const rememberBox = rememberAvailable && (!desktopApp || (passwordForm && !appKey)) && (
    <label className="login-remember" title={t("Nur auf eigenen Geräten. Die Anmeldung bleibt bestehen, solange du Flowplan nutzt.", "Only on your own devices. You stay signed in while you use Flowplan.")}>
      <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
      {t("Angemeldet bleiben", "Stay signed in")}
    </label>
  );
  // Signed out (or the session ended): nothing of the last person stays in
  // the tab – recent pages, the Ask-AI conversation, history titles
  // (lib/tab-storage.ts).
  useEffect(() => {
    try {
      for (let i = sessionStorage.length - 1; i >= 0; i--) {
        const key = sessionStorage.key(i);
        if (key && isAccountTabKey(key)) sessionStorage.removeItem(key);
      }
    } catch {}
  }, []);
  useEffect(() => {
    const request = new URLSearchParams(location.search).get("desktop") || "";
    const desktopReturn = /^[A-Za-z0-9_-]{43}$/.test(request) ? `/api/auth/desktop?challenge=${request}` : "";
    setDesktopRequest(desktopReturn);
    setDesktopApp(/Flowplan(Desktop|Mobile)\//.test(navigator.userAgent));
    setAppKey(/Flowplan(Desktop|Mobile)\//.test(navigator.userAgent) && !!appDeviceKey());
    const update = () => {
      // Through an invitation link for several people, SSO comes back to it.
      const join = new URLSearchParams(location.search).get("join");
      // A form that asked for a sign-in comes back to it (#416).
      const form = formReturnPath(new URLSearchParams(location.search).get("form"));
      const back = encodeURIComponent(desktopReturn || form || connectingApp() || loginReturnPath(join ? `/?join=${join}` : !location.hash && invitation?.page ? `/#page=${invitation.page.id}` : `/${location.hash}`));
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
    if (error) undoAttempt();
    else
      try {
        sessionStorage.removeItem(BEFORE_KEY);
      } catch {}
    setLastWay(readLastSignIn());
    setReady(true);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The form opened with "Mit E-Mail und Passwort", "Konto erstellen" or
  // "Vergessen?": the cursor in its first field.
  useEffect(() => {
    if ((formOpen || mode !== "signin") && focusEmail.current) {
      focusEmail.current = false;
      emailRef.current?.form?.querySelector<HTMLInputElement>("input:not([readonly])")?.focus();
    }
  }, [formOpen, mode]);
  // Any other step at its heading.
  const heading = useFocusOnChange<HTMLHeadingElement>(restoring ? "restore" : mode, true);
  // Signed in: back to where the visitor wanted to go. A new account keeps
  // the invitation link it came with: signed in, the page takes the
  // invitation over (app/page.tsx), as the address is not confirmed yet.
  const done = (registered = false) => {
    // The way that signed in comes first next time on this device.
    if (usedWay.current) writeLastSignIn(usedWay.current);
    if (desktopRequest) return void location.assign(desktopRequest);
    const form = formReturnPath(new URLSearchParams(location.search).get("form"));
    if (form) return void location.assign(form);
    // An app waits to be connected: the page is the same address, signed in.
    if (connectingApp()) {
      markSignedIn();
      return void location.reload();
    }
    const path = loginReturnPath(`/${location.hash}`);
    const query = new URLSearchParams(location.search);
    const invite = (registered || invitation) && query.get("invite");
    // An invitation link for several people (#320): signed in, the page
    // joins the workspace (app/page.tsx) – after signing in as after signing up.
    const join = joinWorkspace ? query.get("join") : null;
    history.replaceState(null, "", invite ? `/?invite=${encodeURIComponent(invite)}${path.slice(1)}` : join ? `/?join=${encodeURIComponent(join)}${path.slice(1)}` : path);
    markSignedIn();
    location.reload();
  };
  const run = async (key: string, action: () => Promise<void>) => {
    setBusy(key);
    setMessage("");
    // The link in the error goes with the error; the line under the buttons stays.
    setPasskeyFallback((was) => (was === "unknown" ? "failed" : was));
    try {
      await action();
    } catch (e) {
      const { message, dormant, request } = e as Error & { dormant?: string; request?: string };
      if (dormant) {
        setMode("signin");
        setNotice(message);
        setRequest(request || "");
      } else setMessage(message);
      setBusy("");
    }
  };
  const field = (form: FormData, name: string) => String(form.get(name) || "");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    keepEmail();
    const form = new FormData(event.currentTarget);
    if (mode === "signin")
      void run("password", async () => {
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
      void run("totp", async () => {
        await post("totp-login", { code: field(form, "code") });
        done();
      });
    else if (mode === "register")
      void run("register", async () => {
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
      void run("forgot", async () => {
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
      throw new Error(t("Anmeldung mit Passkey abgebrochen.", "Passkey sign-in was cancelled."));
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
        if (passkeyInApp) setPasskeyFallback((e as { status?: number }).status === 401 ? "unknown" : "failed");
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
  // reported to the instance's log (lib/app-sign-in.ts).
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
              "Die App hat die Anmeldung nicht geöffnet. Aktualisiere die Flowplan-App und versuche es noch einmal. Passiert es wieder, melde es bitte – das Protokoll der Instanz enthält die Einzelheiten.",
              "The app did not open the sign-in. Update the Flowplan app and try again. If it happens again, please report it – the instance's log has the details.",
            ),
      );
    });
    if (how === "bridge") event.preventDefault();
  };
  const switchTo = (next: Mode) => {
    focusEmail.current = next === "register" || next === "forgot";
    keepEmail();
    setMode(next);
    setMessage("");
    setNotice("");
  };
  // The ways this instance and this browser offer, the fastest first.
  const passkeyButton = localLogin && passkeys && (!desktopApp || passkeyInApp);
  // On the Mac: the hand-off first, the window's Touch ID as the second way.
  const passkeyTouchId = passkeyButton && passkeyKeychain;
  const choice = chooseSignInWays(
    availableSignInWays({ proxy: !!proxyName, sso: configured, passkey: localLogin && passkeysHere !== "none" && (passkeyHandOff || passkeyButton), password: passwordForm }),
    lastWay,
    passkeysHere,
  );
  const signingIn = mode === "signin" && !restoring;
  // Signing in (or up) is under way, until the page reloads into the
  // workspace: the mark flows (#851). Not for sending a reset link or a
  // confirmation mail again.
  const entering = busy === "password" || busy === "passkey" || busy === "totp" || busy === "demo" || busy === "register";
  // The form shows by itself when e-mail and password are the main way.
  const formShown = !signingIn || choice.main === "password" || formOpen;
  const openForm = () => {
    focusEmail.current = true;
    setFormOpen(true);
  };
  const title = restoring
    ? [t("Aus einer Sicherung", "Restore from"), t("wiederherstellen.", "a backup.")]
    : invitation && (mode === "register" || mode === "signin")
      ? invitation.inviter
        ? [invitation.inviter, t("hat dich eingeladen.", "invited you.")]
        : [t("Du bist eingeladen.", "You are invited.")]
    : mode === "register"
      ? firstAccount
        ? [t("Willkommen bei", "Welcome to"), t("deinem Flowplan.", "your Flowplan.")]
        : [t("Konto", "Create your"), t("erstellen.", "account.")]
      : mode === "confirm" || mode === "totp"
        ? [t("Fast", "Almost"), t("geschafft.", "there.")]
        : mode === "forgot"
          ? [t("Passwort", "Forgot your"), t("vergessen?", "password?")]
          : [t("Willkommen zurück.", "Welcome back.")];
  // An invitation: what it opens, by its name.
  const invitedName = invitation && (invitation.page ? invitation.page.title || t("eine Seite", "a page") : invitation.workspace);
  const invitedTo =
    invitation &&
    (mode === "register"
      ? invitation.page
        ? t(`Erstelle ein Konto, dann öffnet sich „${invitedName}“.`, `Create an account and “${invitedName}” opens.`)
        : t(`Erstelle ein Konto, um „${invitedName}“ beizutreten.`, `Create an account to join “${invitedName}”.`)
      : invitation.page
        ? t(`Melde dich an, dann öffnet sich „${invitedName}“.`, `Sign in and “${invitedName}” opens.`)
        : t(`Melde dich an, um „${invitedName}“ beizutreten.`, `Sign in to join “${invitedName}”.`));
  // "Zuletzt verwendet": under the large button, read with it.
  const lastUsed = (way: SignInWay) => choice.lastUsed && choice.main === way;
  const describedBy = (way: SignInWay) => (lastUsed(way) ? lastHint : undefined);
  const lastUsedHint = (way: SignInWay) =>
    lastUsed(way) && (
      <p id={lastHint} className="login-last-used">
        {t("Zuletzt verwendet", "Last used||sign-in way")}
      </p>
    );
  // Only the main way is the filled button – unless the form is open,
  // whose "Anmelden" then is.
  const wayClass = (way: SignInWay) => `button wide login-way${choice.main === way && !formOpen ? " primary" : ""}`;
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
  const passkeyWay = localLogin && (
    <>
      {passkeyHandOff && (
        <a
          className={wayClass("passkey")}
          href="/api/auth/desktop"
          onClick={handOff("passkey")}
          aria-busy={handingOff === "passkey" || undefined}
          aria-describedby={[describedBy("passkey"), desktopMac ? keychainNote : undefined].filter(Boolean).join(" ") || undefined}
          title={t("Öffnet die Anmeldung im Browser", "Opens the sign-in in your browser")}
        >
          {handingOff === "passkey" ? <SpinnerGap size={19} className="spin" /> : <Fingerprint size={19} />}
          {t("Mit Passkey anmelden", "Sign in with a passkey")}
          <ArrowSquareOut size={16} />
        </a>
      )}
      {passkeyHandOff && desktopMac && (
        <p id={keychainNote} className="login-way-note" data-keychain-note="">
          {t("Öffnet deinen Browser – für Passkeys aus dem Schlüsselbund", "Opens your browser – for passkeys from the Keychain")}
        </p>
      )}
      {passkeyButton && !passkeyTouchId && (
        <button className={wayClass("passkey")} onClick={passkey} disabled={!!busy} aria-describedby={describedBy("passkey")}>
          {busy === "passkey" ? <SpinnerGap className="spin" /> : <Fingerprint size={19} />}
          {t("Mit Passkey anmelden", "Sign in with a passkey")}
        </button>
      )}
      {lastUsedHint("passkey")}
      {passkeyTouchId && (
        <p className="login-browser login-app-passkey">
          {t("Passkey in dieser App erstellt?", "Passkey created in this app?")}{" "}
          <button type="button" className="text-button" onClick={passkey} disabled={!!busy} data-app-passkey="">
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
  const way = (which: SignInWay | null) => (which === "proxy" ? proxyWay : which === "sso" ? ssoWay : which === "passkey" ? passkeyWay : null);
  // In the app, password managers offer nothing: iOS AutoFill only matches
  // the app's own domains, never a self-hosted instance (flowplan-app#5).
  // The system browser's sign-in sheet shows this page with password and
  // code, where they fill in both.
  const browserLink = (
    <p className="login-browser">
      {t("Passwort-Manager füllt nichts aus?", "Password manager not filling in?")}{" "}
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
    </p>
  );
  // E-mail and password (also signing up and the reset link). While closed
  // the form stays in the page – password managers that look for it when the
  // page loads find it – but hidden and inert; opened, it is the same form.
  const passwordFormBlock = passwordForm && mode !== "confirm" && mode !== "totp" && !restoring && (
    <div className="login-password" data-collapsed={formShown ? undefined : ""} inert={!formShown}>
      <form method="post" action="/api/auth/no-script" className="login-form" onSubmit={submit}>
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
            ref={emailRef}
            key={mode === "register" && invitedEmail ? "invited" : "email"}
            name="email"
            type={ldap && mode === "signin" ? "text" : "email"}
            autoComplete={mode === "signin" ? "username webauthn" : "email"}
            // (Signing in with LDAP takes a user name, the other modes only an address.)
            defaultValue={mode === "register" && invitedEmail ? invitedEmail : mode === "signin" || typedEmail.includes("@") ? typedEmail || undefined : undefined}
            readOnly={mode === "register" && !!invitedEmail}
            required
            maxLength={200}
          />
          {mode === "register" && invitedEmail && <small>{t("Die Einladung gilt für diese Adresse.", "The invitation is for this address.")}</small>}
        </label>
        {mode !== "forgot" && (
          <div className="login-field">
            {/* "Vergessen?" next to the label, outside it: not part of the field's name. */}
            <div className="login-label-row">
              <label htmlFor={passwordId}>{t("Passwort", "Password")}</label>
              {mode === "signin" && mail && localLogin && (
                <button
                  type="button"
                  className="text-button login-forgot"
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
        <button className="button primary wide" disabled={!!busy} aria-describedby={signingIn ? describedBy("password") : undefined}>
          {busy && busy !== "passkey" && busy !== "demo" ? <SpinnerGap className="spin" /> : null}
          {mode === "register" ? t("Konto erstellen", "Create account") : mode === "forgot" ? t("Link senden", "Send link") : t("Anmelden", "Sign in")}
        </button>
        {signingIn && lastUsedHint("password")}
      </form>
      {mode === "signin" && desktopApp && browserLink}
    </div>
  );
  return (
    <AuthLayout instanceName={instanceName} signedOut busy={entering}>
      <div className="login-column" data-mode={restoring ? "restore" : mode}>
        <header className="login-head">
          <span className="login-head-mark">
            <BrandLogo size={72} animation={entering ? "flow" : undefined} />
          </span>
          {/* What the flowing mark shows, for screen readers (#851). */}
          <p className="sr-only" role="status" aria-live="polite">
            {entering ? (busy === "register" ? t("Konto wird erstellt …", "Creating account …") : t("Anmeldung läuft …", "Signing in …")) : ""}
          </p>
          <h1 ref={heading} tabIndex={-1}>
            {title[0]}
            {title[1] && (
              <>
                <br />
                {title[1]}
              </>
            )}
          </h1>
          {(brandName || instanceName) && <p className="login-instance">{brandName || instanceName}</p>}
          {restoring ? null : mode === "register" && firstAccount ? (
            <p>
              {t(
                "Erstelle das erste Konto. Es verwaltet die Instanz und kann weitere Personen einladen.",
                "Create the first account. It administers the instance and can invite others.",
              )}
            </p>
          ) : invitation && (mode === "register" || mode === "signin") ? (
            <p data-invitation>{invitedTo}</p>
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
        <div className="login-body">
          <NoScriptNote />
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
            <div role="status" className="login-notice">
              {t("Melde dich an, um die Flowplan-App mit deinem Konto zu verbinden.", "Sign in to connect the Flowplan app to your account.")}
            </div>
          )}
          {notice && (
            <div role="status" className="login-notice">
              {notice}
              {request && (
                <button
                  type="button"
                  className="button compact login-request"
                  disabled={!!busy}
                  onClick={() =>
                    void run("request", async () => {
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
            <div role="status" className="login-notice" data-join-notice>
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
            <div className="login-confirm">
              <EnvelopeSimple size={30} aria-hidden />
              <p>
                {t("Wir haben einen Bestätigungslink an", "We sent a confirmation link to")} <strong>{pendingEmail}</strong>{" "}
                {t(
                  "geschickt. Öffne ihn, um dein Konto zu bestätigen. Öffnet er sich in einem anderen Browser, zum Beispiel aus der App, wählst du dort zur Sicherheit ein neues Passwort und meldest dich damit hier an.",
                  ". Open it to confirm your account. If it opens in a different browser, for example from the app, you choose a new password there to be safe and then sign in here with it.",
                )}
              </p>
              <small className="muted">{t("Nichts angekommen? Schau auch im Spam-Ordner nach.", "Nothing arrived? Also check the spam folder.")}</small>
              <Suspense fallback={<div className="button wide" aria-hidden="true" style={{ visibility: "hidden" }} />}>
                <ConfirmButton
                  className="button wide"
                  disabled={!!busy}
                  icon={<EnvelopeSimple size={18} />}
                  done={t("Unterwegs", "On its way")}
                  onClick={async () => {
                    let sent = false;
                    await run("resend", async () => {
                      await post("verify-resend", { email: pendingEmail });
                      setBusy("");
                      sent = true;
                    });
                    return sent;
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
              <button className="button primary wide" disabled={!!busy}>
                {busy === "totp" ? <SpinnerGap className="spin" /> : null}
                {t("Bestätigen", "Confirm")}
              </button>
              <div className="login-options">
                <button type="button" className="text-button" onClick={() => setRecovery(!recovery)}>
                  {recovery ? t("Code aus der App verwenden", "Use a code from the app") : t("Wiederherstellungscode verwenden", "Use a recovery code")}
                </button>
                <button type="button" className="text-button" onClick={() => switchTo("signin")}>
                  {t("Zurück", "Back")}
                </button>
              </div>
            </form>
          )}
          {passwordForm && mode === "totp" && desktopApp && browserLink}
          {signingIn ? (
            // Signing in: the main way, the others below, then the form.
            <div className="login-ways" data-pending={ready ? undefined : ""}>
              {choice.main === "password" ? passwordFormBlock : way(choice.main)}
              {choice.secondary.map((other) => (
                <div key={other} className="login-way-group">
                  {way(other)}
                </div>
              ))}
              {choice.passwordLink && (
                <>
                  {!formShown && (
                    <button type="button" className="text-button login-password-link" onClick={openForm}>
                      <EnvelopeSimple size={18} aria-hidden />
                      {t("Mit E-Mail und Passwort", "With e-mail and password")}
                    </button>
                  )}
                  {passwordFormBlock}
                </>
              )}
              {proxyOnly && !proxyName && !configured && (
                <div className="callout">
                  {t(
                    "Melde dich über das Portal an, über das du Flowplan erreichst – danach bist du hier automatisch angemeldet.",
                    "Sign in through the portal you reach Flowplan from – you are then signed in here automatically.",
                  )}
                </div>
              )}
              {!configured && !passwordForm && !proxyName && !proxyOnly && (
                <div className="callout">
                  {t(
                    "Die Anmeldung wird über deinen OIDC-Anbieter eingerichtet. Wie das geht, steht in der Dokumentation unter „Anmeldung mit OIDC“.",
                    "Sign-in is set up with your OIDC provider. The documentation explains how under “Sign-in with OIDC”.",
                  )}{" "}
                  <a href="https://docs.flowplan.org/sign-in">docs.flowplan.org/sign-in</a>
                </div>
              )}
              {demo && (
                <button className="button wide login-way" onClick={devWorkspace} disabled={!!busy}>
                  {busy === "demo" ? <SpinnerGap className="spin" /> : <ArrowRight />}
                  {t("Lokalen Arbeitsbereich öffnen", "Open local workspace")}
                </button>
              )}
              {rememberBox && <div className="login-options">{rememberBox}</div>}
            </div>
          ) : (
            passwordFormBlock
          )}
        </div>
        {/* One quiet line: creating an account, another server (in the app). */}
        {signingIn ? (
          <p className="login-more">
            {localLogin && signupOpen && (
              <button type="button" className="text-button" onClick={() => switchTo("register")}>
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
                <button type="button" className="text-button" onClick={() => setRestoring(true)}>
                  {t("Aus Sicherung wiederherstellen", "Restore from a backup")}
                </button>
              </p>
            )}
            {localLogin && !restoring && mode !== "totp" && (!firstAccount || mode === "forgot" || mode === "confirm") && (
              <p className="login-switch">
                {t("Schon ein Konto?", "Already have an account?")}{" "}
                <button type="button" className="text-button" onClick={() => switchTo("signin")}>
                  {t("Anmelden", "Sign in")}
                </button>
              </p>
            )}
            <AppProfilesLink />
          </>
        )}
        {firstAccount && unprotectedSetup && <SetupTokenNote />}
        {plainHttp && <PlainHttpNote />}
      </div>
      {/* One quiet line: legal links and the language. */}
      <AuthFooter legal={legal} sourceUrl={sourceUrl} />
    </AuthLayout>
  );
}
