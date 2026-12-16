import { z } from "zod";
import { DRAWIO_OFFLINE_LIST, type DrawioConfig } from "../document-model/drawio";
import { DRAWIO_CACHE_PREFIX, isDrawioCache } from "@/modules/ui/offline-store";

// The prefix and isDrawioCache are in modules/ui/offline-store.ts (switching
// offline use off removes these caches).
export { isDrawioCache };
export const drawioCacheName = (version: string) => `${DRAWIO_CACHE_PREFIX}${version}`;
// draw.io's texts in the editor's language (resources/dia_<lang>.txt;
// English is dia.txt).
export const drawioLanguageFile = (lang: string | undefined) =>
  !lang || /^en\b/i.test(lang) ? "resources/dia.txt" : `resources/dia_${lang.toLowerCase().replace(/[^a-z-]/g, "")}.txt`;

let warmed = "";
// Loads draw.io's start files once per page while online, through the
// service worker, which keeps them – only on a device with offline use on
// and only if they are not kept already.
export async function warmDrawio(config: DrawioConfig | null, lang: string | undefined) {
  if (!config?.bundled || warmed === config.bundled) return;
  if (typeof navigator === "undefined" || !navigator.onLine || !navigator.serviceWorker?.controller || typeof caches === "undefined") return;
  warmed = config.bundled;
  try {
    const { offlineMarker } = await import("@/modules/ui/offline-marker");
    if (!(await offlineMarker())) return;
    const base = new URL(config.url, location.origin).pathname;
    const cacheName = drawioCacheName(config.bundled);
    const list = await fetch(`${base}${DRAWIO_OFFLINE_LIST}`, { credentials: "same-origin" });
    if (!list.ok) return;
    const files = z.object({ files: z.array(z.unknown()) }).safeParse(await list.json()).data?.files;
    if (!Array.isArray(files)) return;
    for (const file of [...files.filter((f): f is string => typeof f === "string"), drawioLanguageFile(lang)]) {
      if (await caches.match(`${base}${file}`, { cacheName })) continue;
      // Answered and kept by public/sw.js.
      await Promise.allSettled([fetch(`${base}${file}`, { credentials: "same-origin" })]);
    }
  } catch {}
}

// Whether the editor can open without a connection on this device.
export async function drawioKeptOffline(config: DrawioConfig | null): Promise<boolean> {
  if (!config?.bundled || typeof caches === "undefined") return false;
  try {
    const base = new URL(config.url, location.origin).pathname;
    const cacheName = drawioCacheName(config.bundled);
    return !!(await caches.match(base, { cacheName })) && !!(await caches.match(`${base}js/app.min.js`, { cacheName }));
  } catch {
    return false;
  }
}
