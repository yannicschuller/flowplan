// The parts of the catalogue that code loaded later (import()) needs, in
// the browser. The page's head registers the parts of its route and says
// where the others are (modules/i18n/catalog-parts-server.ts, catalogHead);
// each file of later-loaded code that has texts starts with
//   await loadCatalogParts(["settings", "shared"]);
// (added by scripts/i18n-parts-loader.cjs in the build), so it runs only once
// its texts are registered – the screen waits for them like for its code,
// and never shows them in English first. German and British pages, the
// server and the development server have nothing to load.
import { z } from "zod";
import { registerCatalog, registeredCatalog, type Catalog } from "./i18n-catalogs";

export const PARTS_GLOBAL = "flowplanCatalogParts";
// The page's address as proxy.ts saw it (after a custom domain's rewrite),
// for the head parts of its route.
export const PATH_HEADER = "x-flowplan-path";
// lazy: part → address; all: every part's address (the offline copy).
export type PartsConfig = { locale: string; lazy: Record<string, string>; all: string[] };
const host: typeof globalThis & { [PARTS_GLOBAL]?: PartsConfig } = globalThis;
const config = () => host[PARTS_GLOBAL];

const loading = new Map<string, Promise<void>>();
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Each attempt – the answer and its body – ends after ATTEMPT_MS: a request
// that stalls must not keep the screen waiting for good.
const ATTEMPT_MS = 15_000;
export async function fetchPart(url: string, { timeoutMs = ATTEMPT_MS, delays = [0, 500, 2000] } = {}): Promise<Catalog> {
  let failure: Error | undefined;
  // A short hiccup is tried again; the offline copy's service worker answers
  // from its cache (public/sw.js).
  for (const delay of delays) {
    if (delay) await wait(delay);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`no answer within ${timeoutMs} ms`)), timeoutMs);
    try {
      const response = await fetch(url, { credentials: "same-origin", signal: controller.signal });
      if (response.ok) return z.record(z.string(), z.string()).parse(await response.json());
      failure = new Error(`HTTP ${response.status}`);
    } catch (error) {
      failure = error instanceof Error ? error : new Error(String(error));
    } finally {
      clearTimeout(timer);
    }
  }
  throw failure;
}
function loadPart(locale: string, name: string, url: string): Promise<void> {
  let pending = loading.get(name);
  if (!pending) {
    pending = fetchPart(url).then(
      (part) => registerCatalog(locale, Object.assign(registeredCatalog(locale) ?? {}, part)),
      (cause: unknown) => {
        // Never stuck: the texts show in English, the next screen tries again.
        loading.delete(name);
        console.error(`[i18n] Could not load the catalogue part "${name}":`, cause);
      },
    );
    loading.set(name, pending);
  }
  return pending;
}
export function loadCatalogParts(names: readonly string[]): Promise<void> | undefined {
  const parts = typeof window === "undefined" ? undefined : config();
  if (!parts) return undefined;
  const pending = names.filter((name) => Object.hasOwn(parts.lazy, name)).map((name) => loadPart(parts.locale, name, parts.lazy[name]));
  return pending.length ? Promise.all(pending).then(() => undefined) : undefined;
}
// Every part's address a page's HTML names (its head scripts and the
// config's "all"), for the offline copy of that page; [] without parts. Read
// from the HTML itself: after a release the open tab's addresses are those
// of the older build.
export function catalogPartAddresses(html: string): string[] {
  const found = [...html.matchAll(/src="(\/i18n\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
  // The first copy is the head's script; the page's data repeats it escaped.
  for (const match of html.matchAll(new RegExp(`globalThis\\.${PARTS_GLOBAL}=(\\{[^<]*?\\});`, "g"))) {
    try {
      const all = z.object({ all: z.array(z.unknown()).optional() }).parse(JSON.parse(match[1])).all;
      if (Array.isArray(all)) found.push(...all.filter((address): address is string => typeof address === "string" && address.startsWith("/i18n/")));
      break;
    } catch {
      // The escaped copy: not JSON as it stands.
    }
  }
  return [...new Set(found)];
}
