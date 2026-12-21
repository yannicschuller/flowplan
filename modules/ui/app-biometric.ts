// Face ID, Touch ID or the fingerprint in the iPhone, iPad and Android app
// (flowplan-app, its README "Unlocking with Face ID, Touch ID or the
// fingerprint"). Its web view has no WebAuthn, so where a browser unlocks
// with a passkey the app keeps a secret behind the biometrics instead:
//
// - "unlock": the key of journals with a PIN and protected pages. The page
//   makes 32 random bytes, the app keeps them, the instance only their
//   SHA-256 for this session (modules/auth/app-unlock.ts).
// - "mail": wraps the mail vault's key in the vault itself
//   (modules/mail/mail-vault.ts, a "device" wrap); the instance never sees it.
//
// window.FlowplanApp.biometricUnlock exists only in apps that can do this
// and only on the instance's own pages; `status()` says whether the device
// has enrolled biometrics. Everything here is optional: in a browser or an
// older app nothing is offered.
import { nativeApp } from "./native-app";

export type { AppBiometricBridge, AppBiometricKind, AppBiometricSlot, AppBiometricStatus } from "@/modules/shared/native-app-types";
import type { AppBiometricBridge, AppBiometricKind, AppBiometricSlot, AppBiometricStatus } from "@/modules/shared/native-app-types";
// Why a call failed (the error's `code`).
export type AppBiometricCode = "cancelled" | "unavailable" | "missing" | "busy" | "refused" | "failed";

export function appBiometric(): AppBiometricBridge | null {
  const bridge = nativeApp()?.biometricUnlock;
  return bridge && typeof bridge.status === "function" && bridge.version === 1 ? bridge : null;
}

// The device's biometrics, or null where none can be used (a browser, an
// older app, nothing enrolled).
export async function appBiometricStatus(): Promise<{ kind: AppBiometricKind | null; slots: AppBiometricSlot[]; platform: string } | null> {
  const bridge = appBiometric();
  if (!bridge) return null;
  try {
    const status = await bridge.status();
    if (!status?.available) return null;
    return { kind: status.kind ?? null, slots: Array.isArray(status.slots) ? status.slots : [], platform: nativeApp()?.platform ?? "" };
  } catch {
    return null;
  }
}

export const biometricCode = (error: unknown): AppBiometricCode | null => {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : null;
  return code === "cancelled" || code === "unavailable" || code === "missing" || code === "busy" || code === "refused" || code === "failed" ? code : null;
};

// What the buttons call it: Face ID and Touch ID on Apple's devices, the
// fingerprint or face unlock on Android.
export function biometricName(kind: AppBiometricKind | null, platform: string, t: (de: string, en: string) => string) {
  if (platform === "ios") return kind === "fingerprint" ? "Touch ID" : kind === "face" ? "Face ID" : t("Biometrie", "biometrics");
  if (kind === "fingerprint") return t("Fingerabdruck", "fingerprint");
  if (kind === "face") return t("Gesichtsentsperrung", "face unlock");
  return t("Biometrie", "biometrics");
}

// 32 random bytes, base64url without padding (the app takes only these).
export function newBiometricSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export const biometricSecretBytes = (secret: string) => Uint8Array.from(atob(secret.replace(/-/g, "+").replace(/_/g, "/") + "="), (c) => c.charCodeAt(0));

// The verifier the instance keeps: SHA-256 of the secret's text, base64url
// (modules/auth/app-unlock.ts appUnlockVerifier).
export async function biometricVerifier(secret: string) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)));
  let binary = "";
  for (const byte of digest) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
