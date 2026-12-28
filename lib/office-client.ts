// Editing office files (#1664) in the browser: what the instance's office
// server opens (from the bootstrap, set by components/workspace-app.tsx –
// nothing on public pages), how it would open one file for this person, and
// the page with the editor (/office/<id>), always in a tab of its own.
import { useEffect, useState, useSyncExternalStore } from "react";
import { fileIdOf } from "./file-cells";
import { officeHash, officeModeFor, officePageFrom, type OfficeKind, type OfficeMode, type OfficeOffer, type OfficeStart } from "./office-edit";
import { PAGE_LOCALE } from "./locale-tag";
import { loadServerMessages, serverMessage } from "./server-message";

let current: OfficeOffer | null = null;
const listeners = new Set<() => void>();
export function setOfficeOffer(offer: OfficeOffer | null) {
  if (JSON.stringify(offer) === JSON.stringify(current)) return;
  current = offer;
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useOfficeOffer = () => useSyncExternalStore(subscribe, () => current, () => null);

// "edit", "view" or null for the file at `src`; the server knows the rights,
// so it is asked, but only about files the office server opens at all.
export function useOfficeMode(src: string, name: string): OfficeMode | null {
  const offer = useOfficeOffer();
  const id = fileIdOf(src),
    asked = id && officeModeFor(offer, name) ? id : null;
  const [known, setKnown] = useState<{ id: string; mode: OfficeMode | null } | null>(null);
  useEffect(() => {
    if (!asked) return;
    const controller = new AbortController();
    fetch(`/api/files/${asked}/name`, { credentials: "same-origin", cache: "no-store", signal: controller.signal })
      .then(async (r) => (r.ok ? ((await r.json()) as { office?: OfficeMode }).office : null))
      .then((mode) => setKnown({ id: asked, mode: mode ?? null }))
      // Offline: no button that leads nowhere.
      .catch(() => {});
    return () => controller.abort();
  }, [asked, offer]);
  return asked && known?.id === asked ? known.mode : null;
}

// false: the browser did not let a tab open (too long after the click).
export function openOfficePage(fileId: string): boolean {
  // Flowplan's own editors open in the app itself.
  if (current?.own) {
    location.hash = officeHash(fileId);
    return true;
  }
  const tab = window.open(officePageFrom(fileId, location.hash), "_blank");
  if (!tab) return false;
  // The page shows a frame of another server: it gets no way back here.
  tab.opener = null;
  return true;
}

async function post<T>(action: string, body: unknown): Promise<T> {
  const r = await fetch(`/api/office/${action}`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const answer = (await r.json().catch(() => ({}))) as T & { error?: string };
  // The editor's page asks as soon as it is there, before the messages in
  // the page's language are loaded; its refusal stays on the screen.
  if (!r.ok && PAGE_LOCALE !== "de") await loadServerMessages().catch(() => {});
  if (!r.ok) throw new Error(serverMessage(answer.error) || `HTTP ${r.status}`);
  return answer;
}
// A template with a date in it means the day it is here, not in UTC.
const dayHere = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
// Into a folder, or into the folder "Office" of a space.
export const newOfficeFile = (where: { pageId: string } | { spaceId: string }, kind: OfficeKind, name: string, start?: OfficeStart | null) => post<{ id: string; name: string; pageId: string }>("new", { ...where, kind, name, ...(start ? { start, today: dayHere(new Date()) } : {}) });
export const openOfficeFile = (fileId: string, dark: boolean) => post<import("./office-sessions").OfficeSession>("open", { fileId, dark });
export const testOfficeServer = (url?: string) => post<import("./office-server").OfficeCheck>("test", url === undefined ? {} : { url });
