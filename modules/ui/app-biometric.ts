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
// The desktop app on a Mac does the same with Touch ID for "mail" only
// (window.FlowplanDesktop.touchId, flowplan-desktop's touch-id.js): the
// passkeys of its window give no PRF output and it can't reach the iCloud
// Keychain. The other locks take the window's passkeys there.
//
// window.FlowplanApp.biometricUnlock exists only in apps that can do this
// and only on the instance's own pages; `status()` says whether the device
// has enrolled biometrics. Everything here is optional: in a browser or an
// older app nothing is offered.
import { z } from "zod";
import { desktopApp, nativeApp } from "./native-app";

export type { AppBiometricBridge, AppBiometricKind, AppBiometricSlot, AppBiometricStatus, DesktopTouchId } from "@/modules/shared/native-app-types";
import type { AppBiometricBridge, AppBiometricKind, AppBiometricSlot, DesktopAnswer } from "@/modules/shared/native-app-types";
// Why a call failed (the error's `code`).
const appBiometricCodeSchema = z.enum(["cancelled", "unavailable", "missing", "busy", "refused", "failed"]);
export type AppBiometricCode = z.infer<typeof appBiometricCodeSchema>;
const codedError = z.object({ code: appBiometricCodeSchema });

async function answered<T>(promise: Promise<DesktopAnswer<T>>): Promise<T> {
  const answer = await promise;
  if (answer?.ok) return answer.value;
  const code = answer?.error || "failed";
  throw Object.assign(new Error(code), { code });
}

// The bridge for one slot: the phone app's, for "mail" also the Mac app's.
export function appBiometric(slot: AppBiometricSlot): AppBiometricBridge | null {
  const bridge = nativeApp()?.biometricUnlock;
  if (bridge && typeof bridge.status === "function" && bridge.version === 1) return bridge;
  const mac = slot === "mail" ? desktopApp()?.touchId : undefined;
  if (!mac || typeof mac.status !== "function" || mac.version !== 1) return null;
  return {
    version: 1,
    status: () => answered(mac.status()),
    save: (name, secret) => answered(mac.save(name, secret)),
    read: (name) => answered(mac.read(name)),
    remove: (name) => answered(mac.remove(name)),
  };
}

// The device's biometrics, or null where none can be used (a browser, an
// older app, nothing enrolled).
export async function appBiometricStatus(slot: AppBiometricSlot): Promise<{ kind: AppBiometricKind | null; slots: AppBiometricSlot[]; platform: string } | null> {
  const bridge = appBiometric(slot);
  if (!bridge) return null;
  try {
    const status = await bridge.status();
    if (!status?.available) return null;
    return { kind: status.kind ?? null, slots: Array.isArray(status.slots) ? status.slots : [], platform: nativeApp()?.platform ?? (desktopApp() ? "mac" : "") };
  } catch {
    return null;
  }
}

export const biometricCode = (cause: unknown): AppBiometricCode | null => codedError.safeParse(cause).data?.code ?? null;

// What the buttons call it: Face ID and Touch ID on Apple's devices, the
// fingerprint or face unlock on Android.
export function biometricName(kind: AppBiometricKind | null, platform: string, t: (de: string, en: string) => string) {
  if (platform === "mac") return "Touch ID";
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
