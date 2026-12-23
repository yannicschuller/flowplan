"use client";
// What the lock screens of a journal with a PIN and of protected pages load
// at once for Face ID / fingerprint in the app (modules/auth/ui/app-unlock.tsx):
// only a hook that asks the app's bridge, and loaders. The rest – the
// buttons, the setup, modules/ui/app-biometric.ts – comes in a chunk of its own,
// and only inside the iPhone, iPad and Android app, so a browser's document
// page carries none of it.
import { useCallback, useState } from "react";
import dynamic from "@/modules/ui/ui/lazy-view";
import { useT } from "@/modules/i18n/ui/i18n";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { AppUnlockInfo, AppUnlockTarget } from "./app-unlock";

export type { AppUnlockInfo, AppUnlockTarget } from "./app-unlock";

// The person closed the system's prompt: nothing to report.
export { AppUnlockCancelled } from "./app-unlock-cancelled";

const load = () => import("./app-unlock");

// The app's bridge is there (cheap, without loading anything).
const hasBridge = () => typeof window !== "undefined" && !!window.FlowplanApp?.biometricUnlock;

export function useAppUnlock(info: AppUnlockInfo | undefined) {
  const t = useT();
  const [found, setDevice] = useState<{ name: string; face: boolean; stored: boolean } | null>(null);
  const allowed = !!info?.allowed;
  const readDevice = useCallback(async () => {
    if (!allowed || !hasBridge()) return null;
    const m = await import("@/modules/ui/app-biometric");
    const status = await m.appBiometricStatus("unlock");
    return status ? { status, name: (translate: typeof t) => m.biometricName(status.kind, status.platform, translate) } : null;
  }, [allowed]);
  useAbortableTask(readDevice, {
    onSuccess: (read) => setDevice(read ? { name: read.name(t), face: read.status.kind === "face", stored: read.status.slots.includes("unlock") } : null),
    onError: (error) => console.warn("App biometrics could not be read", error),
  });
  const device = allowed ? found : null;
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
export const AppUnlockButton = dynamic(() => load().then((m) => m.AppUnlockButton), { ssr: false });
export const AppUnlockOffer = dynamic(() => load().then((m) => m.AppUnlockOffer), { ssr: false });
