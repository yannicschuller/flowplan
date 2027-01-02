// The whole catalogue on a page that started with the public texts
// (lib/public-texts.ts): loaded with the first part that comes on demand
// (components/load-view.tsx), before a message of the server, or when a text
// is missing. Everywhere else there is nothing to wait for.
import { registerCatalog, registeredCatalog, setCatalogMissingHandler } from "./i18n-catalogs";

const page = globalThis as unknown as { flowplanWholeCatalog?: { locale: string; src: string } };
const listeners = new Set<() => void>();
let loading: Promise<void> | null = null;

export const hasPublicTextsOnly = () => typeof document !== "undefined" && !!page.flowplanWholeCatalog;

// Never rejects: without a connection the texts show in English, and the
// next part tries again.
export function wholeCatalog(): Promise<void> {
  const whole = page.flowplanWholeCatalog;
  if (!whole || typeof document === "undefined") return Promise.resolve();
  return (loading ??= new Promise<void>((resolve) => {
    const script = document.createElement("script");
    script.src = whole.src;
    script.onload = () => {
      // The script put the catalogue in place; registering it again drops
      // what was prepared from the smaller one.
      registerCatalog(whole.locale, registeredCatalog(whole.locale) ?? {});
      page.flowplanWholeCatalog = undefined;
      listeners.forEach((listener) => listener());
      resolve();
    };
    script.onerror = () => {
      loading = null;
      script.remove();
      resolve();
    };
    document.head.append(script);
  }));
}
export function onWholeCatalog(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

if (hasPublicTextsOnly()) setCatalogMissingHandler(() => void wholeCatalog());
