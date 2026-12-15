// Whether offline use is on for this device: the marker the offline copy
// (modules/offline/ui/offline.ts) writes, read without loading the copy's
// refresh, e.g. by the draw.io editor (modules/drawio/ui/drawio-editor.tsx).
import { OFFLINE_MARKER, SETTINGS_CACHE, appOfflineBridge, offlineStore, type OfflineStore } from "@/modules/ui/offline-store";
import type { KeepItem, SpaceUsage } from "@/modules/shared/offline-keep";

export type OfflineMarker = {
  user: string;
  // When offline use was switched on.
  since: number;
  workspace?: string;
  // Last complete refresh (device time) and the server time to ask from.
  lastRefresh?: number;
  cursor?: string;
  pages?: number;
  bytes?: number;
  includeRecords?: boolean;
  // The app's own files (#47): build and version of the stored copy, how
  // many of its files are stored, and whether "/" (the app's page) belongs
  // to that build. "space": the device has no room for them.
  app?: OfflineApp;
  // #417 (modules/shared/offline-keep.ts): the budget chosen on this device for
  // record contents and files (bytes; the platform's default otherwise),
  // the items kept offline and those switched off since the last refresh,
  // the bytes counted against the budget and the storage per space.
  budget?: number;
  keep?: KeepItem[];
  released?: KeepItem[];
  budgetUsed?: number;
  spaces?: Record<string, SpaceUsage>;
  // The budget was lowered: the next refresh frees what is over it.
  trim?: boolean;
  // The desktop app's "Available offline" (desktop 1.5.0,
  // FlowplanDesktop.offline): its limit for record contents and files (the
  // budget while none was chosen here), the pages it wanted kept at the
  // last refresh, and the bytes of record contents and files per page
  // reported back to it.
  desktopLimit?: number;
  desktopPages?: string[];
  pageBytes?: Record<string, number>;
};
export type OfflineApp = {
  build: string;
  version: string;
  stored: number;
  total: number;
  bytes: number;
  complete: boolean;
  shell?: boolean;
  space?: boolean;
};

export const browserSupported = () =>
  typeof window !== "undefined" &&
  window.isSecureContext &&
  "serviceWorker" in navigator &&
  "caches" in window;
export const offlineSupported = () => !!appOfflineBridge() || browserSupported();
// The copy's storage; supported() first.
export const store = () => offlineStore() as OfflineStore;
export async function offlineMarker(): Promise<OfflineMarker | null> {
  if (!offlineSupported()) return null;
  const marker = await (await store().open(SETTINGS_CACHE)).match(OFFLINE_MARKER);
  if (!marker) return null;
  try {
    const value = (await marker.json()) as OfflineMarker;
    return value && value.user ? { ...value, user: String(value.user) } : null;
  } catch {
    return null;
  }
}
