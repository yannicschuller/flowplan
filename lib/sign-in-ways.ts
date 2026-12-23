// Which ways the sign-in page offers and which of them comes first
// (components/login.tsx): one large button for the way last used on this
// device, the others below it. On a first visit the portal of a reverse
// proxy and single sign-on come first where the instance has them, then
// passkeys, then e-mail and password. Ways
// the instance has turned off are not offered at all.
export type SignInWay = "proxy" | "sso" | "passkey" | "password";

export const LAST_SIGN_IN_KEY = "flowplan:last-sign-in";
const ORDER: SignInWay[] = ["proxy", "sso", "passkey", "password"];

export const isSignInWay = (value: unknown): value is SignInWay => ORDER.includes(value as SignInWay);

// What the instance and this browser allow:
// - proxy: the portal of a reverse proxy (AUTH_PROXY_LOGIN_URL, lib/proxy-auth.ts);
// - sso: OIDC is set up (OIDC_ISSUER);
// - passkey: accounts of the instance (FLOWPLAN_LOCAL_LOGIN) and passkeys in
//   this browser – or the app, which hands passkeys over to the system browser;
// - password: accounts of the instance or the LDAP directory.
export function availableSignInWays(flags: { proxy?: boolean; sso: boolean; passkey: boolean; password: boolean }): SignInWay[] {
  return ORDER.filter((way) => !!flags[way]);
}

// Where passkeys stand on this page (#1591):
// - "none": they cannot work – no secure context (http:// on another host
//   than this device). In a browser WebAuthn is missing then; the apps'
//   hand-off would open the same address in the system browser, where it is
//   missing as well.
// - "last": the mobile app on http://localhost. Browsers count that as
//   secure, but the app has just said that passkeys need HTTPS: they stay
//   possible, below e-mail and password.
export type PasskeyPlace = "offer" | "last" | "none";
export function passkeyPlace(page: { secure: boolean; protocol: string; mobileApp: boolean }): PasskeyPlace {
  if (!page.secure) return "none";
  return page.mobileApp && page.protocol === "http:" ? "last" : "offer";
}

export type SignInChoice = {
  // The large button; null when the instance offers no way at all.
  main: SignInWay | null;
  // The main way is the one last used on this device ("Zuletzt verwendet").
  lastUsed: boolean;
  // Outlined buttons below the main one (never the password: it has its own
  // text button that opens the form).
  secondary: SignInWay[];
  // "Mit E-Mail und Passwort" below the buttons (the form is not the main way).
  passwordLink: boolean;
};

export function chooseSignInWays(available: SignInWay[], last: unknown, passkeys: PasskeyPlace = "offer"): SignInChoice {
  // "last": never the large button while there is another way, not even as
  // the one last used (it is noted when it starts, not when it worked).
  const mains = passkeys === "last" && available.length > 1 ? available.filter((way) => way !== "passkey") : available;
  const remembered = isSignInWay(last) && mains.includes(last) ? last : null;
  const main = remembered || mains[0] || null;
  return {
    main,
    lastUsed: !!remembered,
    secondary: available.filter((way) => way !== main && way !== "password"),
    passwordLink: main !== "password" && available.includes("password"),
  };
}

// The way last used on this device; storage may be blocked (private
// windows, strict settings): then it is a first visit every time.
export function readLastSignIn(storage?: Pick<Storage, "getItem">): SignInWay | null {
  try {
    const value = (storage ?? localStorage).getItem(LAST_SIGN_IN_KEY);
    return isSignInWay(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeLastSignIn(way: SignInWay | null, storage?: Pick<Storage, "setItem" | "removeItem">) {
  try {
    const target = storage ?? localStorage;
    if (way) target.setItem(LAST_SIGN_IN_KEY, way);
    else target.removeItem(LAST_SIGN_IN_KEY);
  } catch {}
}
