"use client";
// What the lock screens of a journal with a PIN and of protected pages load
// at once for Face ID / fingerprint in the app (components/app-unlock.tsx):
// only a hook that asks the app's bridge, and loaders. The rest – the
// buttons, the setup, lib/app-biometric.ts – comes in a chunk of its own,
// and only inside the iPhone, iPad and Android app, so a browser's document
// page carries none of it.
import { useEffect, useRef, useState } from "react";
import { loadView } from "./view-fallback";
import dynamic from "next/dynamic";
import { useT } from "./i18n";
import type { AppUnlockInfo, AppUnlockTarget } from "./app-unlock";

export type { AppUnlockInfo, AppUnlockTarget } from "./app-unlock";

// The person closed the system's prompt: nothing to report.
export class AppUnlockCancelled extends Error {}

const load = () => import("./app-unlock");

// The app's bridge is there (cheap, without loading anything).
const hasBridge = () =>
  typeof window !== "undefined" && !!(window as unknown as { FlowplanApp?: { biometricUnlock?: unknown } }).FlowplanApp?.biometricUnlock;

export function useAppUnlock(info: AppUnlockInfo | undefined) {
  const t = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const [device, setDevice] = useState<{ name: string; face: boolean; stored: boolean } | null>(null);
  const allowed = !!info?.allowed;
  useEffect(() => {
    if (!allowed || !hasBridge()) return setDevice(null);
    let live = true;
    void import("@/lib/app-biometric").then(async (m) => {
      const status = await m.appBiometricStatus("unlock");
      if (!live) return;
      setDevice(status ? { name: m.biometricName(status.kind, status.platform, tRef.current), face: status.kind === "face", stored: status.slots.includes("unlock") } : null);
    });
    return () => {
      live = false;
    };
  }, [allowed]);
  const stored = !!device?.stored;
  return {
    name: device?.name ?? "",
    face: !!device?.face,
    stored,
    canUnlock: !!device && !!info?.ready && stored,
    canOffer: !!device && !(info?.ready && stored),
  };
}

export async function unlockWithApp(target: AppUnlockTarget) {
  return (await load()).unlockWithApp(target);
}
export async function acceptAppUnlockOffer(...args: Parameters<typeof import("./app-unlock").acceptAppUnlockOffer>) {
  return (await load()).acceptAppUnlockOffer(...args);
}

// Rendered only where useAppUnlock found the app's biometrics.
export const AppUnlockButton = dynamic(() => loadView(() => load().then((m) => m.AppUnlockButton), { quiet: true }), { ssr: false });
export const AppUnlockOffer = dynamic(() => loadView(() => load().then((m) => m.AppUnlockOffer), { quiet: true }), { ssr: false });
