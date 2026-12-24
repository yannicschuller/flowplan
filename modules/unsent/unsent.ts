// What this device wrote and the server does not have yet (#1561): one note
// per writer (an open editor, board, sheet) in localStorage, so tabs never
// overwrite each other's. The content itself is in IndexedDB: a document in
// its editor's store (modules/documents/ui/unsent-rescue.ts), changes of a whiteboard
// or a workflow's draft, handwriting and – only as ciphertext – encrypted pages in the parts store
// (modules/unsent/ui/unsent-store.ts). modules/unsent/unsent-sender.ts sends it, whether the
// page is open or not. Pure: the storage is handed in.

import { z } from "zod";

const KINDS = ["document", "board", "workflow", "ink", "e2ee"] as const;
export type UnsentKind = (typeof KINDS)[number];
// Why the server did not take it: the text stays on this device.
// "gone": deleted (or no longer visible to this person); "readonly": may
// only read, or the page is locked; "replaced": a board or draft of
// another generation; "locked": a PIN or protection to open first; "key": the
// encrypted space to unlock first; "large": beyond a limit; "other".
const REASONS = ["gone", "readonly", "replaced", "locked", "key", "large", "other"] as const;
export type UnsentReason = (typeof REASONS)[number];
export type UnsentNote = {
  kind: UnsentKind;
  // The document's IndexedDB store, or what the part belongs to.
  name: string;
  pageId: string;
  rowId?: string;
  generation?: string;
  surface?: string;
  spaceId?: string;
  // The page's title when it was written (never of an encrypted page).
  title?: string;
  // The first change not sent yet, and the last one.
  since: number;
  at: number;
  reason?: UnsentReason;
  tried?: number;
};
export type UnsentEntry = UnsentNote & { key: string; raw: string };
export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

const PREFIX = "flowplan:unsent:";
// A reason another version of the app wrote does not keep the text from being sent.
const storedNote = z.object({
  kind: z.enum(KINDS),
  name: z.string(),
  pageId: z.string(),
  rowId: z.string().optional(),
  generation: z.string().optional(),
  surface: z.string().optional(),
  spaceId: z.string().optional(),
  title: z.string().optional(),
  since: z.number(),
  at: z.number(),
  reason: z.enum(REASONS).optional().catch(undefined),
  tried: z.number().optional().catch(undefined),
});
const prefixOf = (userId: string) => `${PREFIX}${userId}:`;
export const unsentKey = (userId: string, name: string, writer: string) => `${prefixOf(userId)}${name}#${writer}`;
export const isUnsentKey = (key: string | null, userId: string) => !!key?.startsWith(prefixOf(userId));

export function readNote(raw: string | null): UnsentNote | null {
  try {
    return storedNote.safeParse(JSON.parse(raw || "null")).data ?? null;
  } catch {
    return null;
  }
}
// This person's notes only, oldest first.
export function unsentEntries(store: Store, userId: string): UnsentEntry[] {
  const out: UnsentEntry[] = [];
  for (let i = 0; i < store.length; i++) {
    const key = store.key(i);
    if (!key || !isUnsentKey(key, userId)) continue;
    const raw = store.getItem(key),
      note = readNote(raw);
    if (note) out.push({ ...note, key, raw: raw! });
  }
  return out.sort((a, b) => a.since - b.since || (a.key < b.key ? -1 : 1));
}
// A change: `since` stays the first unsent one's; an earlier refusal no
// longer holds (the page is open and being written in).
export function noteChange(store: Store, key: string, note: Omit<UnsentNote, "since" | "at" | "reason" | "tried">, now: number) {
  const before = readNote(store.getItem(key));
  store.setItem(key, JSON.stringify({ ...note, since: before?.since ?? now, at: Math.max(now, (before?.at ?? 0) + 1) } satisfies UnsentNote));
}
// Only while nothing was written since it was read.
export function dropIfUnchanged(store: Store, entry: Pick<UnsentEntry, "key" | "raw">) {
  if (store.getItem(entry.key) !== entry.raw) return false;
  store.removeItem(entry.key);
  return true;
}
export function refuse(store: Store, entry: UnsentEntry, reason: UnsentReason, now: number) {
  if (store.getItem(entry.key) !== entry.raw) return;
  const { key: _key, raw: _raw, ...note } = entry;
  store.setItem(entry.key, JSON.stringify({ ...note, reason, tried: now } satisfies UnsentNote));
}

// An open editor saves on its own a moment after typing: its note is left
// alone for this long after the last change.
export const SETTLE_MS = 5000;
// What needs the person (unlock) or was refused is asked again rarely.
export const LOCKED_RETRY_MS = 60_000;
export const REFUSED_RETRY_MS = 10 * 60_000;
export const waitsForUnlock = (reason: UnsentReason | undefined) => reason === "locked" || reason === "key";
export function isDue(note: UnsentNote, now: number) {
  if (note.reason) return now - (note.tried ?? 0) >= (waitsForUnlock(note.reason) ? LOCKED_RETRY_MS : REFUSED_RETRY_MS) || now < (note.tried ?? 0);
  return now - note.at >= SETTLE_MS || now < note.at - 60_000;
}

// Shown once it is more than the moment every save takes.
export const SHOW_ONLINE_MS = 15_000;
export const SHOW_OFFLINE_MS = 1000;
export type WaitingPage = { id: string; pageId: string; rowId?: string; kind: UnsentKind; title?: string; since: number; reason?: UnsentReason; keys: string[]; names: string[] };
// One line per page (or record), whatever wrote in it; `names`: the
// documents' stores, to copy their text from.
export function waitingPages(entries: UnsentEntry[], now: number, online: boolean): WaitingPage[] {
  const pages = new Map<string, WaitingPage>();
  for (const e of entries) {
    if (!e.reason && now - e.since < (online ? SHOW_ONLINE_MS : SHOW_OFFLINE_MS)) continue;
    const id = `${e.pageId}/${e.rowId || ""}`;
    const page = pages.get(id),
      name = e.kind === "document" ? [e.name] : [];
    if (!page) pages.set(id, { id, pageId: e.pageId, rowId: e.rowId, kind: e.kind, title: e.title, since: e.since, reason: e.reason, keys: [e.key], names: name });
    else {
      page.keys.push(e.key);
      page.names = [...new Set([...page.names, ...name])];
      page.reason ??= e.reason;
      page.title ??= e.title;
    }
  }
  return [...pages.values()];
}
