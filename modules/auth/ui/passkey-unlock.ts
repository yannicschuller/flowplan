"use client";
// Unlocking with a passkey of the person – Face ID, Touch ID, Windows
// Hello or the fingerprint, the device verifying them – where the browser
// offers passkeys for this instance: a space of protected pages
// (modules/page-locks/ui/protected-lock.tsx) and a journal's PIN for whoever set it
// (modules/journal/ui/journal-parts.tsx). The iPhone, iPad and Android app and the
// desktop app on macOS and Linux have no passkeys in their window
// (modules/ui/native-app.ts): there only the password or the PIN. The server
// checks the assertion with required user verification
// (modules/auth/local-auth.ts passkeyUnlock).
import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
import { appPasskeysInBrowser, desktopPasskeysInBrowser } from "@/modules/ui/native-app";
import { tr } from "@/modules/i18n/locale-tag";
import { post } from "./sign-in-methods";

// Whether a passkey can be used in this window: a browser with WebAuthn,
// not the app's web view or a desktop window without an authenticator.
export function passkeyUsableHere() {
  if (typeof window === "undefined" || !browserSupportsWebAuthn()) return false;
  return !appPasskeysInBrowser() && !desktopPasskeysInBrowser();
}

// Asks the device for one of the account's passkeys and sends it to the
// unlocking route (/api/auth/<action>) with `body`.
export async function unlockWithPasskey(action: "protection-passkey" | "journal-passkey", body: { spaceId: string } | { pageId: string }) {
  const options = await post<Parameters<typeof startAuthentication>[0]["optionsJSON"]>("unlock-passkey-options");
  let passkey: unknown;
  try {
    passkey = await startAuthentication({ optionsJSON: options });
  } catch {
    throw new Error(tr("Der Passkey wurde nicht bestätigt.", "The passkey was not confirmed."));
  }
  return await post(action, { ...body, passkey });
}
