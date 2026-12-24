"use client";
// The device's side of modules/unsent/unsent.ts (#1561): the notes in localStorage, and
// the parts store (IndexedDB) with changes that no editor store holds – of
// a whiteboard or workflow, of handwriting and, only as ciphertext, of an encrypted
// page. Never fails the editor: without storage it works as before.
import { ACCOUNT_HEADER } from "@/modules/shared/account-header";
import { dropIfUnchanged, noteChange, unsentEntries, unsentKey, type UnsentEntry, type UnsentNote, type WaitingPage } from "@/modules/unsent/unsent";

export const UNSENT_EVENT = "flowplan:unsent";
const DB = "flowplan-unsent",
  STORE = "parts";
type NoteOf = Omit<UnsentNote, "since" | "at" | "reason" | "tried" | "title">;
// `rev`: which state of the content it is; also the idempotency key of encrypted changes.
export type Part<T = unknown> = { key: string; userId: string; rev: string; at: number; note: NoteOf; content: T };
export type BoardPart = { update: Uint8Array };
export type InkPart = { base: number; before: unknown[]; items: unknown[] };
export type SealedPart = { version: number; data: string };

let account: { userId: string; titleOf: (pageId: string) => string | undefined } | null = null;
// The signed-in person of this window; without one (guests of a link,
// published pages) nothing is kept.
export function setUnsentAccount(userId: string, titleOf: (pageId: string) => string | undefined) {
  if (account?.userId === userId) account.titleOf = titleOf;
  else account = { userId, titleOf };
}
// On every save of written content: refused when another account signed in
// meanwhile (modules/shared/account-header.ts). `userId`: the person an open
// view belongs to – what it sends while closing after a switch in this
// window must not count as the next person's.
export const accountHeaders = (userId?: string): Record<string, string> => (account ? { [ACCOUNT_HEADER]: userId || account.userId } : {});

const random = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
};
export const unsentStorage = () => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};
const changed = () => window.dispatchEvent(new Event(UNSENT_EVENT));

// ---- Writers of this window (the sender leaves their notes to them) ----

const writers = new Set<string>();
const documents = new Map<string, number>();
export const heldHere = (entry: UnsentEntry) => writers.has(entry.key) || (entry.kind === "document" && documents.has(entry.name));

export type Writer = {
  key: string;
  // Something was written that the server does not have.
  mark: () => void;
  // The server has everything this writer wrote.
  clear: () => void;
  close: () => void;
};
// One open editor. Null without an account.
export function openWriter(note: NoteOf): Writer | null {
  const owner = account;
  if (!owner) return null;
  const key = unsentKey(owner.userId, note.name, random());
  writers.add(key);
  if (note.kind === "document") documents.set(note.name, (documents.get(note.name) ?? 0) + 1);
  // Notes of earlier windows of the same document: its editor loads what
  // they wrote and sends it with the first save, unless they went on writing.
  const store = unsentStorage();
  const earlier = note.kind === "document" && store ? unsentEntries(store, owner.userId).filter((e) => e.name === note.name) : [];
  let closed = false;
  return {
    key,
    mark: () => {
      try {
        noteChange(localStorage, key, { ...note, ...(note.kind !== "e2ee" && { title: owner.titleOf(note.pageId)?.slice(0, 200) }) }, Date.now());
        changed();
      } catch {}
    },
    clear: () => {
      try {
        const had = localStorage.getItem(key) !== null || earlier.length > 0;
        localStorage.removeItem(key);
        for (const e of earlier.splice(0)) dropIfUnchanged(localStorage, e);
        if (had) changed();
      } catch {}
    },
    close: () => {
      if (closed) return;
      closed = true;
      writers.delete(key);
      if (note.kind === "document") {
        const left = (documents.get(note.name) ?? 1) - 1;
        if (left > 0) documents.set(note.name, left);
        else documents.delete(note.name);
      }
      changed();
    },
  };
}
export const otherNotes = (name: string) => {
  const store = unsentStorage();
  return account && store ? unsentEntries(store, account.userId).some((e) => e.name === name) : false;
};

// ---- Parts ----

function open(): Promise<IDBDatabase | null> {
  return new Promise((done) => {
    try {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: "key" });
      };
      request.onsuccess = () => done(request.result);
      request.onerror = () => done(null);
      request.onblocked = () => done(null);
    } catch {
      done(null);
    }
  });
}
async function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<{ value: T } | null> {
  const db = await open();
  if (!db) return null;
  try {
    return await new Promise((done) => {
      const tx = db.transaction(STORE, mode);
      const request = act(tx.objectStore(STORE));
      tx.oncomplete = () => done({ value: request.result });
      tx.onerror = () => done(null);
      tx.onabort = () => done(null);
    });
  } catch {
    return null;
  } finally {
    db.close();
  }
}
// Null when the store could not be read – not the same as no such part.
export const readPart = async <T = unknown>(key: string): Promise<{ part: Part<T> | null } | null> => {
  const read = await run<Part<T> | undefined>("readonly", (s) => s.get(key));
  return read && { part: read.value ?? null };
};
export const putPart = async (part: Part) => (await run("readwrite", (s) => s.put(part))) !== null;
export const deletePart = async (key: string) => {
  await run("readwrite", (s) => s.delete(key));
};
export const allParts = async (userId: string) => ((await run<Part[]>("readonly", (s) => s.getAll()))?.value ?? []).filter((p) => p.userId === userId);

// A writer whose content goes into the parts store. Its writes run one
// after the other, the content always before its note.
export type PartWriter<T> = {
  key: string;
  // True once the device holds it.
  keep: (content: T) => Promise<boolean>;
  drop: () => Promise<void>;
  // The view is gone; what is still kept is the sender's now.
  close: () => void;
};
export function openPartWriter<T>(note: NoteOf): PartWriter<T> | null {
  const owner = account;
  const writer = openWriter(note);
  if (!owner || !writer) return null;
  let chain: Promise<unknown> = Promise.resolve();
  let kept = false;
  const queue = <R,>(act: () => Promise<R>) => {
    const next = chain.then(act, act);
    chain = Promise.allSettled([next]);
    return next;
  };
  return {
    key: writer.key,
    keep: (content) =>
      queue(async () => {
        const ok = await putPart({ key: writer.key, userId: owner.userId, rev: random(), at: Date.now(), note, content });
        if (ok) {
          kept = true;
          writer.mark();
        }
        return ok;
      }),
    drop: () =>
      queue(async () => {
        if (!kept) return;
        kept = false;
        writer.clear();
        await deletePart(writer.key);
      }),
    close: () => {
      queue(async () => writer.close()).catch(() => console.warn("Kept changes could not be closed"));
    },
  };
}
// What earlier windows (or tabs) wrote here and could not send.
export async function waitingParts<T>(name: string, except?: string): Promise<(Part<T> & { reason?: string })[]> {
  const store = unsentStorage();
  if (!account || !store) return [];
  const out: (Part<T> & { reason?: string })[] = [];
  for (const entry of unsentEntries(store, account.userId)) {
    if (entry.name !== name || entry.key === except || writers.has(entry.key)) continue;
    const part = (await readPart<T>(entry.key))?.part;
    if (part) out.push({ ...part, reason: entry.reason });
  }
  return out;
}
// Parts whose note is missing (the window closed between the two).
export async function restoreNotes(userId: string) {
  const store = unsentStorage();
  if (!store) return;
  for (const part of await allParts(userId))
    if (!writers.has(part.key) && store.getItem(part.key) === null && Date.now() - part.at > 60_000) {
      try {
        noteChange(store, part.key, part.note, part.at);
      } catch {}
    }
}
export async function dropEntry(entry: Pick<UnsentEntry, "key" | "kind">) {
  try {
    localStorage.removeItem(entry.key);
  } catch {}
  if (entry.kind !== "document") await deletePart(entry.key);
  changed();
}
// Given up by the person (modules/unsent/ui/unsent-panel.tsx).
export async function discardUnsent(userId: string, page: WaitingPage) {
  const notes = unsentStorage();
  if (!notes) return;
  for (const e of unsentEntries(notes, userId)) {
    if (!page.keys.includes(e.key) || heldHere(e)) continue;
    await dropEntry(e);
    if (e.kind === "document" && !otherNotes(e.name)) indexedDB.deleteDatabase(e.name);
  }
}
// A page or record made offline and thrown away.
export function forgetUnsent(userId: string, pageId: string, rowId?: string) {
  const store = unsentStorage();
  if (!store) return;
  for (const e of unsentEntries(store, userId)) if (e.pageId === pageId && (!rowId || e.rowId === rowId)) dropEntry(e).catch(() => console.warn("Kept changes could not be cleared"));
}
// Stores the editor marked before the notes existed (0.16.0): noted once
// per person and device.
export async function noteEarlierStores(userId: string) {
  const store = unsentStorage(),
    flag = `flowplan:unsent-scan:${userId}`;
  try {
    if (!store || store.getItem(flag) || typeof indexedDB.databases !== "function") return;
    const prefix = `flowplan:${userId}:`;
    for (const { name } of await indexedDB.databases()) {
      if (!name?.startsWith(prefix)) continue;
      const [pageId, part, ...generation] = name.slice(prefix.length).split(":");
      if (!pageId || !part || part === "whiteboard" || generation.length !== 1 || otherNotes(name)) continue;
      if (!(await markedUnsent(name))) continue;
      noteChange(store, unsentKey(userId, name, "earlier"), { kind: "document", name, pageId, ...(part !== "page" && { rowId: part }), generation: generation[0], title: account?.titleOf(pageId) }, Date.now() - 60_000);
    }
    store.setItem(flag, "1");
    changed();
  } catch {}
}
// y-indexeddb keeps the mark (modules/documents/ui/unsent-rescue.ts) in "custom".
function markedUnsent(name: string): Promise<boolean> {
  return new Promise((done) => {
    const request = indexedDB.open(name);
    request.onerror = () => done(false);
    request.onblocked = () => done(false);
    // Not there after all: nothing is created.
    request.onupgradeneeded = () => request.transaction?.abort();
    request.onsuccess = () => {
      const db = request.result;
      try {
        const get = db.transaction("custom", "readonly").objectStore("custom").get("unsent");
        get.onsuccess = () => (db.close(), done(get.result === 1));
        get.onerror = () => (db.close(), done(false));
      } catch {
        db.close();
        done(false);
      }
    };
  });
}
