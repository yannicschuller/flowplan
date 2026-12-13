// The template catalog in the browser, loaded on demand: the catalog
// (modules/templates/template-catalogs.ts, both languages) is about 22 KB of gzipped
// JavaScript that only the template gallery and the "new page from a
// template" flows need, so it stays out of the workspace shell (its
// JavaScript budget, scripts/quality-check.mjs). The server imports
// modules/templates/template-catalogs.ts directly. With offline use on, the offline copy
// holds its chunk like every other.
import type { Locale } from "@/modules/i18n/i18n";
import { tr } from "@/modules/i18n/locale-tag";
import { STALE_CHUNK_EVENT } from "@/modules/platform/stale-copy";
import type { CatalogTemplate } from "./template-catalog";

export type Catalog = Record<string, CatalogTemplate>;

const loaded = new Map<Locale, Catalog>();
const pending = new Map<Locale, Promise<Catalog>>();

// The catalog once loaded; undefined before. Code that runs after a
// template was chosen (which needs the catalog) can read it right away.
export const loadedCatalog = (locale: Locale): Catalog | undefined => loaded.get(locale);

const online = () => typeof navigator === "undefined" || navigator.onLine !== false;
const load = () => import("./template-catalogs");

// As modules/ui/ui/view-fallback.tsx's loadView: online, a failed import is
// tried once more (a short hiccup); still missing, the page may be of an
// older build than the server's (modules/platform/stale-copy.ts checks).
async function importCatalogs() {
  try {
    return await load();
  } catch {
    if (online()) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      try {
        return await load();
      } catch {
        window.dispatchEvent(new Event(STALE_CHUNK_EVENT));
      }
    }
    throw new Error(
      online()
        ? tr("Dieser Teil der App konnte nicht geladen werden.", "This part of the app could not be loaded.")
        : tr("Nicht offline verfügbar – versuche es wieder, wenn du online bist.", "Not available offline – try again when you're online."),
    );
  }
}

// Loads the catalog (once); a failed load (offline without the chunk) is
// tried again on the next call.
export function loadCatalog(locale: Locale): Promise<Catalog> {
  const done = loaded.get(locale);
  if (done) return Promise.resolve(done);
  let promise = pending.get(locale);
  if (!promise) {
    promise = importCatalogs().then(
      ({ catalogFor }) => {
        const catalog = catalogFor(locale);
        loaded.set(locale, catalog);
        pending.delete(locale);
        return catalog;
      },
      (error) => {
        pending.delete(locale);
        throw error;
      },
    );
    pending.set(locale, promise);
  }
  return promise;
}
