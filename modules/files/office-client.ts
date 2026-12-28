// Editing office files (#1664) in the browser: what the instance's office
// server opens (from the bootstrap, set by modules/app-shell/ui/workspace-app.tsx –
// nothing on public pages), how it would open one file for this person, and
// the page with the editor (/office/<id>), always in a tab of its own.
import { useCallback, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import { fileIdOf } from "@/modules/shared/file-cells";
import { OFFICE_MODES, officeHash, officeModeFor, officePageUrl, type OfficeKind, type OfficeMode, type OfficeStart } from "@/modules/files/office-edit";
import { type OfficeOffer } from "@/modules/shared/office-formats";
import { PAGE_LOCALE } from "@/modules/i18n/locale-tag";
import { loadServerMessages, serverMessage } from "@/modules/i18n/server-message";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";

let current: OfficeOffer | null = null;
const listeners = new Set<() => void>();
export function setOfficeOffer(offer: OfficeOffer | null) {
  if (JSON.stringify(offer) === JSON.stringify(current)) return;
  current = offer;
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export const useOfficeOffer = () => useSyncExternalStore(subscribe, () => current, () => null);

const fileAnswer = z.object({ office: z.enum(OFFICE_MODES).nullish().catch(null) });
// "edit", "view" or null for the file at `src`; the server knows the rights,
// so it is asked, but only about files the office server opens at all.
export function useOfficeMode(src: string, name: string): OfficeMode | null {
  const offer = useOfficeOffer();
  const id = fileIdOf(src),
    asked = id && officeModeFor(offer, name) ? id : null;
  const [known, setKnown] = useState<{ id: string; mode: OfficeMode | null } | null>(null);
  const ask = useCallback(
    async (signal: AbortSignal) => {
      if (!asked || !offer) return null;
      const r = await fetch(`/api/files/${asked}/name`, { credentials: "same-origin", cache: "no-store", signal });
      return { id: asked, mode: (r.ok ? fileAnswer.parse(await r.json()).office : null) ?? null };
    },
    [asked, offer],
  );
  // Offline: no button that leads nowhere.
  useAbortableTask(ask, { onSuccess: setKnown, onError: () => console.debug("Office mode not loaded") });
  return asked && known?.id === asked ? known.mode : null;
}

// false: the browser did not let a tab open (too long after the click).
export function openOfficePage(fileId: string): boolean {
  // Flowplan's own editors open in the app itself.
  if (current?.own) {
    location.hash = officeHash(fileId);
    return true;
  }
  const tab = window.open(officePageUrl(fileId), "_blank");
  if (!tab) return false;
  // The page shows a frame of another server: it gets no way back here.
  tab.opener = null;
  return true;
}

type NewFilePlace = { pageId: string } | { spaceId: string };
type OfficeRequest = { fileId: string; dark: boolean } | { url?: string } | (NewFilePlace & { kind: OfficeKind; name: string; start?: OfficeStart; today?: string });
const refusal = z.object({ error: z.string().optional() }).catch({});
export async function postOffice<T>(action: "open" | "test" | "new", body: OfficeRequest, answer: z.ZodType<T>): Promise<T> {
  const r = await fetch(`/api/office/${action}`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (r.ok) return answer.parse(data);
  // The editor's page asks as soon as it is there, before the messages in
  // the page's language are loaded; its refusal stays on the screen.
  if (PAGE_LOCALE !== "de") await loadServerMessages().catch(() => console.debug("Server messages not loaded"));
  throw new Error(serverMessage(refusal.parse(data).error) || `HTTP ${r.status}`);
}
const madeFile = z.object({ id: z.string(), name: z.string(), pageId: z.string() });
// A template with a date in it means the day it is here, not in UTC.
const dayHere = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
// Into a folder, or into the folder "Office" of a space.
export const newOfficeFile = (where: NewFilePlace, kind: OfficeKind, name: string, start?: OfficeStart | null) =>
  postOffice("new", { ...where, kind, name, ...(!!start && { start, today: dayHere(new Date()) }) }, madeFile);
