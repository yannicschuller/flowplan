// Switching offline use off on this device: the marker, the stored copy, the
// app's files and the periodic sync go (disableOffline). In ui, not in
// modules/offline/ui/offline.ts, so signing out (modules/auth/ui/sign-out.ts)
// removes the copy without importing the offline module. The refresh of the
// copy (offline.ts) reads the generation below to stop when a copy is
// removed while it runs, so there is one counter, here.
import { DATA_CACHE, OFFLINE_CHANGED, OFFLINE_MARKER, SETTINGS_CACHE, isDrawioCache, isStaticCache } from "@/modules/ui/offline-store";
import { browserSupported, offlineSupported, store } from "@/modules/ui/offline-marker";
import { desktopApp } from "@/modules/ui/native-app";

export const PERIODIC_SYNC_TAG = "flowplan-offline";

export async function notifyWorker() {
  if (!browserSupported()) return;
  const registration = await navigator.serviceWorker.getRegistration();
  registration?.active?.postMessage({ type: "flowplan-offline" });
  navigator.serviceWorker.controller?.postMessage({ type: "flowplan-offline" });
}

// Periodic Background Sync (installed apps in Chromium browsers): the
// service worker refreshes the copy now and then while the app is closed.
export type PeriodicSyncRegistration = ServiceWorkerRegistration & {
  periodicSync?: {
    register(tag: string, options: { minInterval: number }): Promise<void>;
    unregister(tag: string): Promise<void>;
  };
};
async function unregisterPeriodicSync() {
  if (!browserSupported()) return;
  const registration: PeriodicSyncRegistration | undefined = await navigator.serviceWorker.getRegistration();
  await registration?.periodicSync?.unregister(PERIODIC_SYNC_TAG);
}

// Cancels running refreshes: nothing they fetch is stored any more.
let generation = 0;
export const offlineGeneration = () => generation;
export async function disableOffline() {
  if (!offlineSupported()) return;
  generation++;
  const copies = store();
  await (await copies.open(SETTINGS_CACHE)).delete(OFFLINE_MARKER);
  await copies.remove(DATA_CACHE);
  // The app's files are of no use without the copy: their room is freed.
  // So are the shipped draw.io's (#454, modules/drawio/drawio-offline.ts).
  for (const name of await copies.names()) if (isStaticCache(name) || isDrawioCache(name)) await copies.remove(name);
  await Promise.allSettled([unregisterPeriodicSync()]);
  await notifyWorker();
  window.dispatchEvent(new Event(OFFLINE_CHANGED));
  reportDesktopOff();
}
// The desktop app's "Available offline" (desktop 1.5.0) hears that the copy
// is gone, as reportDesktopOffline(null) in modules/offline/ui/offline.ts
// would say it; nothing in a browser or an older app.
function reportDesktopOff() {
  const bridge = desktopApp()?.offline;
  if (bridge?.version !== 1 || typeof bridge.report !== "function") return;
  try {
    bridge.report({ enabled: false, keep: [] });
  } catch (error) {
    console.warn("Desktop offline report failed", error);
  }
}
