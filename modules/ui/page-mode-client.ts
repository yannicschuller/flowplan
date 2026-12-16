import { z } from "zod";
import { useSyncExternalStore } from "react";
import { DEFAULT_PAGE_MODE, pageModeOf, resolvePageMode, spacePageModeOf, type PageMode } from "@/modules/shared/page-mode";
import { pageModeOverrides, usePageModeOverrides, type PageModeOverrides } from "./read-mode";

// "Seiten öffnen zum" (#938, modules/shared/page-mode.ts) in the browser: the personal
// setting and the spaces' defaults, set from the bootstrap (modules/app-shell/ui/
// workspace-app.tsx) and by the settings; the page, the split view and the
// records of a database read them through useOpenMode().
export type PageModeDefaults = { personal: PageMode; spaces: Readonly<Record<string, PageMode>> };
const START: PageModeDefaults = Object.freeze({ personal: DEFAULT_PAGE_MODE, spaces: Object.freeze({}) });
let current: PageModeDefaults = START;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
export function pageModeDefaults(): PageModeDefaults {
  return current;
}
export function setPageModeLocal(value: z.JSONType | undefined) {
  const personal = pageModeOf(value);
  if (personal === current.personal) return;
  current = { ...current, personal };
  notify();
}
export function setSpacePageModes(spaces: readonly { id: string; page_mode?: string | null }[]) {
  const next: Record<string, PageMode> = {};
  for (const space of spaces) {
    const mode = spacePageModeOf(space.page_mode);
    if (mode) next[space.id] = mode;
  }
  const before = current.spaces;
  if (Object.keys(next).length === Object.keys(before).length && Object.entries(next).every(([id, mode]) => before[id] === mode)) return;
  current = { ...current, spaces: next };
  notify();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function usePageModeDefaults(): PageModeDefaults {
  return useSyncExternalStore(subscribe, pageModeDefaults, () => START);
}

// Pages and records the person created in this tab (marked when the
// command answers, modules/ui/ui/ui.tsx api()): they open for editing. Kept in
// sessionStorage, so a reload while writing keeps them so; a new tab or
// the next visit follows the defaults again.
export const CREATED_KEY = "flowplan-created-here";
const MAX_CREATED = 200;
let createdIds: string[] | null = null;
function session(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}
function created(): string[] {
  if (!createdIds) {
    try {
      const stored = JSON.parse(session()?.getItem(CREATED_KEY) || "[]");
      createdIds = Array.isArray(stored) ? stored.filter((x): x is string => typeof x === "string").slice(-MAX_CREATED) : [];
    } catch {
      createdIds = [];
    }
  }
  return createdIds;
}
export function markCreated(id: string) {
  if (created().includes(id)) return;
  createdIds = [...created(), id].slice(-MAX_CREATED);
  try {
    session()?.setItem(CREATED_KEY, JSON.stringify(createdIds));
  } catch {}
  // A record shown before the answer came: open it for editing now.
  current = { ...current };
  notify();
}
// After a command: what it created (a page or a record), marked.
const creating = z.object({ action: z.enum(["page.create", "row.create"]) });
const createdAnswer = z.object({ id: z.string() });
export function noteCreated<A>(body: z.core.$loose["in"], answer: A) {
  const id = createdAnswer.safeParse(answer).data?.id;
  if (id !== undefined && creating.safeParse(body).success) markCreated(id);
}
// Made in this tab, or made offline on this device and not yet sent.
export function createdHere(target: { id: string; offline?: string | null }): boolean {
  return target.offline === "pending" || created().includes(target.id);
}
// For tests.
export function forgetCreated() {
  createdIds = null;
}

export type OpenTarget = { id: string; spaceId?: string | null; offline?: string | null };
// The mode a page or record opens in, with the given defaults and switches.
export function openModeOf(target: OpenTarget, defaults: PageModeDefaults = pageModeDefaults(), overrides: PageModeOverrides = pageModeOverrides()): PageMode {
  const explicit = overrides[target.id];
  if (explicit) return explicit;
  return resolvePageMode({
    space: target.spaceId ? (defaults.spaces[target.spaceId] ?? null) : null,
    personal: defaults.personal,
    justCreated: createdHere(target),
  });
}
// The same for components: re-renders when a default or a switch changes.
export function useOpenMode(): (target: OpenTarget) => PageMode {
  const defaults = usePageModeDefaults(),
    overrides = usePageModeOverrides();
  return (target) => openModeOf(target, defaults, overrides);
}
