// Whether offline use is on for this device: the marker the offline copy
// (modules/offline/ui/offline.ts) writes, read without loading the copy's
// refresh, e.g. by the draw.io editor (modules/drawio/ui/drawio-editor.tsx).
import { z } from "zod";
import { OFFLINE_MARKER, SETTINGS_CACHE, appOfflineBridge, offlineStore, type OfflineStore } from "@/modules/ui/offline-store";
import type { KeepItem, SpaceUsage } from "@/modules/shared/offline-keep";
import type { OfflineFailed } from "@/modules/shared/offline-keys";

export type OfflineMarker = {
  user: string;
  // When offline use was switched on.
  since?: number;
  workspace?: string;
  // Last refresh that brought the copy up to date (device time; a few items
  // may have failed) and the server time to ask from.
  lastRefresh?: number;
  cursor?: string;
  // What the last refresh could not store (#1741): asked for again by the
  // next one, named in Settings → Offline & devices.
  failed?: OfflineFailed[];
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
export function store(): OfflineStore {
  const available = offlineStore();
  if (!available) throw new Error("Offline storage is unavailable");
  return available;
}
const keepItems = z.array(z.object({ kind: z.custom<KeepItem["kind"]>((value) => z.string().safeParse(value).success), id: z.string() }));
// A reason this version does not know is asked for again like the others.
const failedItems = z.array(z.object({ url: z.string(), reason: z.enum(["server", "failed", "storage", "size"]).catch("failed"), status: z.number().optional(), page: z.string().optional() }));
const markerData = z.looseObject({
  user: z.union([z.string().min(1), z.number().refine((id) => id !== 0)]).transform(String), since: z.number().optional(),
  workspace: z.string().optional(), lastRefresh: z.number().optional(), cursor: z.string().optional(), failed: failedItems.optional(), pages: z.number().optional(),
  bytes: z.number().optional(), includeRecords: z.boolean().optional(),
  app: z.object({ build: z.string(), version: z.string(), stored: z.number(), total: z.number(), bytes: z.number(), complete: z.boolean(), shell: z.boolean().optional(), space: z.boolean().optional() }).optional(),
  budget: z.number().optional(), keep: keepItems.optional(), released: keepItems.optional(), budgetUsed: z.number().optional(),
  spaces: z.record(z.string(), z.object({ pages: z.number(), records: z.number(), files: z.number() })).optional(),
  trim: z.boolean().optional(), desktopLimit: z.number().optional(), desktopPages: z.array(z.string()).optional(), pageBytes: z.record(z.string(), z.number()).optional(),
});
export async function offlineMarker(): Promise<OfflineMarker | null> {
  if (!offlineSupported()) return null;
  const marker = await (await store().open(SETTINGS_CACHE)).match(OFFLINE_MARKER);
  if (!marker) return null;
  try {
    return markerData.safeParse(await marker.json()).data ?? null;
  } catch {
    return null;
  }
}
