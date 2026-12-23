"use client";
// Face ID, Touch ID or the fingerprint on the lock screens of a journal
// with a PIN (modules/journal/ui/journal-parts.tsx) and of protected pages
// (modules/page-locks/ui/protected-lock.tsx), in the iPhone, iPad and Android app only
// (modules/ui/app-biometric.ts; the server side is modules/auth/app-unlock.ts):
//
// - "Mit Face ID entsperren" where this session's key opens the lock and
//   the app still holds its secret;
// - else, below the PIN or password, "In dieser App künftig mit Face ID
//   entsperren": after the right PIN or password the app keeps a new (or its)
//   secret and the instance learns that it opens this lock – the PIN or
//   password goes along once more as the proof.
import { useCallback, useState } from "react";
import { z } from "zod";
import { Fingerprint, ScanSmiley } from "@phosphor-icons/react";
import { appBiometric, appBiometricStatus, biometricCode, biometricName, biometricVerifier, newBiometricSecret, type AppBiometricKind, type AppBiometricSlot } from "@/modules/ui/app-biometric";
import { desktopApp } from "@/modules/ui/native-app";
import { serverMessage } from "@/modules/i18n/server-message";
import { tr } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { showToast } from "@/modules/ui/ui/toast";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";

// From the lock screen's data (modules/auth/app-unlock.ts appUnlockInfo).
export type AppUnlockInfo = { allowed: boolean; key: boolean; ready: boolean };
export type AppUnlockTarget = { kind: "journal" | "space"; id: string };

// The person closed the system's prompt: nothing to report. One class with
// the lock screens' loader (modules/auth/ui/app-unlock-light.tsx).
import { AppUnlockCancelled } from "./app-unlock-cancelled";
export { AppUnlockCancelled };

type Proof = { pin: string } | { password: string };
type AppUnlockRegistration = { kind: AppUnlockTarget["kind"]; id: string; verifier?: string } & Proof;
type AppUnlockRequest = { pageId: string; secret: string } | { spaceId: string; secret: string } | AppUnlockRegistration;

const errorAnswer = z.object({ error: z.string().optional() });

async function authPost(path: string, body: AppUnlockRequest) {
  const response = await fetch(`/api/auth/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = errorAnswer.safeParse(await response.json().catch(() => ({}))).data;
  return { status: response.status, ok: response.ok, error: serverMessage(data?.error) || response.statusText };
}

// The device's biometrics in the app (null elsewhere): its kind, the slots
// holding a secret, the name the buttons use. `version` asks again.
export function useBiometricDevice(slot: AppBiometricSlot, enabled: boolean, version = 0) {
  const t = useT();
  const [found, setDevice] = useState<{ kind: AppBiometricKind | null; slots: string[]; platform: string } | null>(null);
  const readDevice = useCallback(async () => (enabled ? await appBiometricStatus(slot) : null), [slot, enabled]);
  useAbortableTask(readDevice, { reload: version, onSuccess: setDevice, onError: (error) => console.warn("App biometrics could not be read", error) });
  const device = enabled ? found : null;
  return device ? { ...device, name: biometricName(device.kind, device.platform, t), face: device.kind === "face" } : null;
}

// A name for this app in lists ("Flowplan app · iPhone").
export function appDeviceLabel() {
  const agent = typeof navigator === "undefined" ? "" : navigator.userAgent;
  if (desktopApp()) return "Flowplan app · Mac";
  const system = /iPad/.test(agent) ? "iPad" : /iPhone/.test(agent) ? "iPhone" : /Android/.test(agent) ? "Android" : "";
  return ["Flowplan app", system].filter(Boolean).join(" · ");
}

export function useAppUnlock(info: AppUnlockInfo | undefined) {
  const device = useBiometricDevice("unlock", !!info?.allowed);
  const stored = !!device?.slots.includes("unlock");
  return {
    name: device?.name ?? "",
    face: !!device?.face,
    stored,
    canUnlock: !!device && !!info?.ready && stored,
    canOffer: !!device && !(info?.ready && stored),
  };
}

// The system's prompt, then the instance checks the secret.
export async function unlockWithApp(target: AppUnlockTarget) {
  const bridge = appBiometric("unlock");
  if (!bridge) throw new Error(tr("Das geht nur in der App.", "This only works in the app."));
  let secret: string;
  try {
    secret = await bridge.read("unlock");
  } catch (error) {
    const code = biometricCode(error);
    if (code === "cancelled") throw new AppUnlockCancelled();
    if (code === "missing")
      throw new Error(
        tr(
          "Die Biometrie dieses Geräts hat sich geändert. Entsperre einmal mit PIN oder Passwort und richte es neu ein.",
          "This device's biometrics changed. Unlock once with the PIN or password and set it up again.",
        ),
      );
    throw new Error(tr("Das Entsperren mit Biometrie hat nicht geklappt.", "Unlocking with biometrics did not work."));
  }
  const result =
    target.kind === "journal"
      ? await authPost("journal-app-unlock", { pageId: target.id, secret })
      : await authPost("protection-app-unlock", { spaceId: target.id, secret });
  if (!result.ok) throw new Error(result.error);
}

// After the right PIN or password: this lock opens with the biometrics from
// now on. A session without a key (or a device without the secret) makes a
// new one – the app keeps it (Android asks for the fingerprint here).
export async function setUpAppUnlock(target: AppUnlockTarget, proof: Proof, info: AppUnlockInfo, stored: boolean) {
  const bridge = appBiometric("unlock");
  if (!bridge) return;
  const send = async (verifier?: string) => {
    const request: AppUnlockRegistration = { kind: target.kind, id: target.id, ...proof };
    if (verifier) request.verifier = verifier;
    return await authPost("app-unlock-register", request);
  };
  if (info.key && stored) {
    const result = await send();
    if (result.ok) return;
    if (result.status !== 409) throw new Error(result.error);
  }
  const secret = newBiometricSecret();
  try {
    await bridge.save("unlock", secret);
  } catch (error) {
    if (biometricCode(error) === "cancelled") throw new AppUnlockCancelled();
    throw new Error(tr("Die App konnte den Schlüssel nicht sichern.", "The app could not store the key."));
  }
  const result = await send(await biometricVerifier(secret));
  if (!result.ok) throw new Error(result.error);
}

// The lock screen's offer after the right PIN or password: set up, and say
// so (the lock screen is gone by then); a closed prompt says nothing.
export async function acceptAppUnlockOffer(target: AppUnlockTarget, proof: Proof, info: AppUnlockInfo, stored: boolean, name: string) {
  try {
    await setUpAppUnlock(target, proof, info, stored);
    showToast({ text: tr(`${name} ist eingerichtet.`, `${name} is set up.`) });
  } catch (error) {
    if (!(error instanceof AppUnlockCancelled))
      showToast({ tone: "error", text: error instanceof Error ? error.message : tr("Das hat nicht geklappt.", "That did not work.") });
  }
}

// `primary`: the lock screens' main way in, above the quieter ones.
export function AppUnlockButton({ name, face, primary = false, disabled, onClick }: { name: string; face: boolean; primary?: boolean; disabled: boolean; onClick: () => void }) {
  const t = useT();
  return (
    <button type="button" className={primary ? "button primary" : "button"} disabled={disabled} onClick={onClick}>
      {face ? <ScanSmiley size={16} aria-hidden /> : <Fingerprint size={16} aria-hidden />} {t(`Mit ${name} entsperren`, `Unlock with ${name}`)}
    </button>
  );
}

export function AppUnlockOffer({ name, checked, onChange }: { name: string; checked: boolean; onChange: (checked: boolean) => void }) {
  const t = useT();
  return (
    <label className="app-unlock-offer">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {t(`In dieser App künftig mit ${name} entsperren`, `Unlock with ${name} in this app from now on`)}
    </label>
  );
}
