import { useSyncExternalStore } from "react";

// "Kleine Schrift" in the page menu's "Darstellung & Layout": the page's text
// a size smaller (app/globals.css, .page-content.small-text). A choice of
// this device, kept per page in the browser – nothing is sent to the server.
const KEY = "flowplan:small-text";
const listeners = new Set<() => void>();
const none: ReadonlySet<string> = new Set();
let pages: ReadonlySet<string> | null = null;

function read(): ReadonlySet<string> {
  if (pages) return pages;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) || "[]");
    pages = new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : []);
  } catch {
    pages = new Set();
  }
  return pages;
}

export function setSmallText(pageId: string, on: boolean) {
  const next = new Set(read());
  if (on) next.add(pageId);
  else next.delete(pageId);
  pages = next;
  try {
    localStorage.setItem(KEY, JSON.stringify([...next]));
  } catch {}
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The pages shown in small text on this device (none on the server, so
 *  the first paint matches). */
export function useSmallTextPages(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, read, () => none);
}
