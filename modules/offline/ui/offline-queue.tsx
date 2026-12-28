"use client";
import { z } from "zod";
import type { InkDoc } from "@/modules/shared/ink/model";
import { useSubscription } from "@/modules/ui/ui/effects";
import { observeOfflineRead } from "./offline-read";
import { useDocumentListener, useWindowListener } from "@/modules/ui/ui/browser-effects";
import { serverMessage } from "@/modules/i18n/server-message";
import { tr } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { useCallback, useRef, useState } from "react";
import {
  mergeChange,
  recreatedCells,
  answerKind,
  alreadyApplied,
  queueableActions,
  queuedChange,
  retryLater,
  sendingKey,
  takeOver,
  withoutConflict,
  type Conflict,
  type OfflinePageChange,
  type OfflineUploadChange,
  type QueueCommand,
  type QueuedChange,
} from "@/modules/offline/offline-queue";
import {
  afterCreate,
  createCommand,
  discardPage,
  discardUpload,
  failChange,
  failedPageOf,
  pendingPageIds,
  pendingRows,
  pendingUploads,
  renamePending,
  retryFailed,
  uploadRoom,
  type FailedChange,
} from "@/modules/offline/offline-create";
import { setKick, setPending, setPreview, setUploader } from "@/modules/ui/offline-pending";
import { OFFLINE_MARKER, SETTINGS_CACHE, offlineStore } from "@/modules/ui/offline-store";
import { cellText } from "@/modules/shared/cell-text";
import { browserZone } from "@/modules/shared/date-values";
import { endedSession, friendlyError, Modal, sessionEnded } from "@/modules/ui/ui/ui";
import { IDEMPOTENCY_HEADER, idempotencyKeyOf, newIdempotencyKey } from "@/modules/platform/idempotency-key";
import { primePlaceholder } from "@/modules/files/ui/image-placeholder";
import { boardStore, documentStore, dropInk, dropStore, dropUpload, keepUpload, keptInk, keptUpload, keptUploads, rowDocumentStore } from "./offline-uploads";
import { alone, isListKey, openList, tabLocks, whenFree } from "@/modules/offline/offline-lists";
import { offlineRowGeneration } from "@/modules/shared/offline-generation";
import { rowChanges } from "@/modules/databases/row-queue";
import { forgetUnsent } from "@/modules/unsent/ui/unsent-store";
import type { Field, Row } from "@/modules/shared/types";

class HttpFailure extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
  }
}
// Without an answer, or while the server still works on the same key: sent
// again on the next flush (the change stays in the queue).
class NotYet extends Error {}
async function answer(response: Response, url: string) {
  const result = await response.json().catch(() => {
    console.warn("Offline response was not JSON");
    return null;
  });
  // Signed out: the change waits for the next sign-in instead of being
  // discarded.
  if (response.status === 401) {
    endedSession(url, 401);
    throw new NotYet();
  }
  const kind = answerKind(response.status, result);
  // Sent again later, not discarded.
  if (kind === "wait") throw new NotYet();
  if (kind !== "ok")
    throw new HttpFailure(serverMessage(result?.error) || tr("Fehler", "Error"), response.status, result?.code);
  return result ?? {};
}
type SyncRequest =
  | ReturnType<typeof createCommand>
  | NonNullable<ReturnType<typeof afterCreate>>
  | { action: "document.sync" | "whiteboard.sync" | "row.document.sync"; pageId: string; rowId?: string; generation: string; update: string }
  | { action: "row.create"; pageId: string; rowId?: string; cells: Row["cells"]; templateId: null; createdAt?: number; timeZone?: string; documentGeneration?: string }
  | { action: "row.update"; pageId: string; rowId: string; version: number; cells: Row["cells"] }
  | { action: "row.delete"; pageId: string; rowId: string }
  | { action: "capture.record"; pageId: string; rowId: string; title: string; text: string }
  | { base: number; doc: InkDoc; knows: string[] };

async function post(body: SyncRequest, key?: string, url = "/api/command") {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(!!key && { [IDEMPOTENCY_HEADER]: key }) },
    body: JSON.stringify(body),
  });
  return await answer(response, url);
}
async function currentDatabase(pageId: string): Promise<{ rows: Row[]; fields?: Field[]; readOnlyFields: string[] }> {
  const response = await fetch(`/api/pages/${pageId}`, { cache: "no-store" });
  if (retryLater(response.status)) throw new NotYet();
  const body = await response.json().catch(() => {
    console.warn("Offline response was not JSON");
    return null;
  });
  if (body === null && !response.ok) throw new NotYet(); // a proxy's page (#284)
  if (!response.ok) throw new HttpFailure(tr("Seite fehlt.", "Page missing."), response.status);
  return { rows: body?.rows || [], fields: body?.database?.fields, readOnlyFields: body?.readOnlyFields || [] };
}
async function keepsCopies(): Promise<boolean> {
  try {
    const store = offlineStore();
    return !!store && !!(await (await store.open(SETTINGS_CACHE)).match(OFFLINE_MARKER));
  } catch {
    return true;
  }
}
async function currentRow(pageId: string, rowId: string): Promise<Row | undefined> {
  if (!(await keepsCopies())) {
    const response = await fetch(`/api/pages/${pageId}/rows?row=${rowId}`, { cache: "no-store" });
    if (retryLater(response.status)) throw new NotYet();
    const body: { rows?: Row[] } | null = !response.ok ? null : await response.json().catch(() => {
      console.warn("Offline response was not JSON");
      return null;
    });
    const found = Array.isArray(body?.rows) ? body.rows.find((r) => r.id === rowId) : undefined;
    if (found) return found;
  }
  return (await currentDatabase(pageId)).rows.find((r) => r.id === rowId);
}
// A record as the device's offline copy of its database still has it
// (public/sw.js keeps the full answer as `?rows=slim`); null without one.
async function offlineCopyCells(pageId: string, rowId: string): Promise<Row["cells"] | null> {
  if (typeof caches === "undefined") return null;
  for (const key of [`/api/pages/${pageId}?rows=slim`, `/api/pages/${pageId}`])
    try {
      const response = await caches.match(key);
      const body: { rows?: Row[] } | null = response ? await response.json() : null;
      const row = body?.rows?.find((r) => r.id === rowId);
      if (row?.cells) return row.cells;
    } catch {}
  return null;
}
// The content an editor or a board kept in IndexedDB (y-indexeddb), as one
// update; null when it holds nothing.
async function storedUpdate(name: string): Promise<Uint8Array | null> {
  const [Y, { IndexeddbPersistence }] = await Promise.all([import("yjs"), import("y-indexeddb")]);
  const doc = new Y.Doc();
  const persistence = new IndexeddbPersistence(name, doc);
  try {
    // A store the device refuses to open (no room, #370) holds nothing:
    // the open editor sends what it has in memory instead.
    const opened = await Promise.race([
      persistence.whenSynced.then(() => true),
      persistence._db.then(
        () => new Promise<boolean>(() => {}),
        () => false,
      ),
    ]);
    return opened && doc.store.clients.size ? Y.encodeStateAsUpdate(doc) : null;
  } finally {
    await persistence.destroy().catch(() => console.warn("Offline document cleanup failed"));
    doc.destroy();
  }
}
const base64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};
const read = <T,>(key: string): T[] => {
  try {
    const list = JSON.parse(localStorage.getItem(key) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
};
const loadInkModel = () => import("@/modules/shared/ink/model");
const offline = (cause: unknown) => !(cause instanceof HttpFailure);
const identifier = z.string();
// The lists before the browser has any (rendered on the server).
const lists = (userId: string) => ({
  queue: openList(localStorage, userId, "queue"),
  failed: openList(localStorage, userId, "failed"),
  conflicts: openList(localStorage, userId, "conflicts"),
});
type Waiting = { queue: QueuedChange[]; failed: FailedChange[] };
const sameItems = <T,>(a: T[], b: T[]) => a.length === b.length && a.every((item, i) => item === b[i]);
const applied = (cause: unknown) => cause instanceof HttpFailure && alreadyApplied(cause.code);
// Applied by an earlier attempt: done.
const once = (sent: ReturnType<typeof post>) =>
  sent.catch((e) => {
    if (!applied(e)) throw e;
  });
// A field that saves when it is left (a table cell, a record's title) saves
// now: told what the browser tells it when the window loses the focus –
// which it does not when the page goes, nor on every phone.
function leaveField() {
  const field = document.activeElement;
  if (!field?.matches("input, textarea") && !field?.closest(".rich-text-field")) return;
  field.dispatchEvent(new FocusEvent("blur"));
  field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
}

// Waiting changes of this person on this device – record changes (see
// modules/offline/offline-queue.ts) and pages, pictures and files made offline
// (modules/offline/offline-create.ts) – with sending, conflicts and failed changes.
export function useOfflineQueue<SyncResult>({
  userId,
  onSynced,
  notify,
}: {
  userId: string;
  onSynced: () => Promise<SyncResult>;
  // `error`: a page or file the server refused (shown as an error).
  notify: (message: string, error?: boolean) => void;
}) {
  const [queue, setQueue] = useState<QueuedChange[]>([]),
    [conflicts, setConflicts] = useState<Conflict[]>([]),
    [failed, setFailed] = useState<FailedChange[]>([]),
    [syncing, setSyncing] = useState(false);
  const queueRef = useRef<QueuedChange[]>([]),
    failedRef = useRef<FailedChange[]>([]),
    conflictsRef = useRef<Conflict[]>([]),
    stored = useRef<ReturnType<typeof lists> | null>(null),
    running = useRef(false),
    // This window's own changes on their way (see the leaving below).
    ownKey = useRef(""),
    holding = useRef(false),
    // The left changes of other windows this one waits for (adopt below).
    awaited = useRef(new Set<string>()),
    kickRef = useRef(() => {}),
    // The device had no room at the last write.
    full = useRef(false),
    later = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Pages made offline that the server does not have (waiting or failed)
  // and the uploads that wait, for the editor, board and notebook.
  const publish = useCallback(() => {
    const failedPages = failedRef.current.flatMap((f) => (f.change.kind === "page" && !f.change.created ? [f.change.pageId] : []));
    setPending([...pendingPageIds(queueRef.current), ...failedPages], pendingUploads(queueRef.current), pendingRows(queueRef.current, failedRef.current));
  }, []);
  // As the lists are stored now, with what other tabs did.
  const reload = useCallback(() => {
    const now = stored.current;
    if (!now) return;
    const queue = now.queue.read(),
      failed = now.failed.read(),
      conflicts = now.conflicts.read();
    if (!sameItems(queue, queueRef.current)) setQueue((queueRef.current = queue));
    if (!sameItems(failed, failedRef.current)) setFailed((failedRef.current = failed));
    if (!sameItems(conflicts, conflictsRef.current)) setConflicts((conflictsRef.current = conflicts));
    publish();
  }, [publish]);
  // `next` is made of the list as this tab knows it; only what differs is
  // written (modules/offline/offline-lists.ts).
  const noted = useCallback((kept: boolean) => {
      // Said once, until the device has room again: the queue tries on.
      if (!kept && !full.current)
        notify(
          tr("Offline-Änderungen konnten auf diesem Gerät nicht gesichert werden.", "Offline changes could not be stored on this device."),
        );
      full.current = !kept;
      reload();
      return kept;
    }, [notify, reload]);
  const store = useCallback((next: QueuedChange[]) => noted(!stored.current || stored.current.queue.write(queueRef.current, next)), [noted]);
  const storeFailed = useCallback((next: FailedChange[]) => {
      stored.current?.failed.write(failedRef.current, next);
      reload();
    }, [reload]);
  // Both lists, made of what this tab knows now. No reload in between: what
  // another tab added meanwhile would count as removed here.
  const storeBoth = useCallback((next: Waiting) => {
      const known = { queue: queueRef.current, failed: failedRef.current };
      stored.current?.failed.write(known.failed, next.failed);
      noted(!stored.current || stored.current.queue.write(known.queue, next.queue));
    }, [noted]);
  // The same for changes that go from one list to the other: in the new list
  // before they leave the old one. False: no room there, they stay.
  const handOver = useCallback((next: Waiting, to: "queue" | "failed") => {
      const now = stored.current;
      if (!now) return false;
      const known = { queue: queueRef.current, failed: failedRef.current };
      const queue = (from: Waiting, into: Waiting) => now.queue.write(from.queue, into.queue),
        failed = (from: Waiting, into: Waiting) => now.failed.write(from.failed, into.failed);
      const [arrive, leaveOld] = to === "queue" ? [queue, failed] : [failed, queue];
      const kept = arrive(known, next);
      if (kept) leaveOld(known, next);
      else arrive(next, known);
      return noted(kept);
    }, [noted]);
  // Kept by a window that went, or that is only hidden: taken over once that
  // window is done with them or gone – until then its own requests are under
  // way, and it tells the person when one is refused.
  const adopt = useCallback(() => {
    for (const name of Object.keys(localStorage)) {
      if (!name.startsWith(sendingKey(userId)) || name === ownKey.current || awaited.current.has(name)) continue;
      const take = async () => {
        awaited.current.delete(name);
        const left = read<QueuedChange>(name);
        if (!left.length) return;
        reload();
        const known = queueRef.current,
          next = takeOver(known, left);
        // No room: they stay where that window left them, for the next look.
        if (!store(next)) {
          stored.current?.queue.write(next, known);
          return reload();
        }
        localStorage.removeItem(name);
        kickRef.current();
      };
      awaited.current.add(name);
      whenFree(tabLocks(), name, take).catch(() => awaited.current.delete(name));
    }
  }, [userId, reload, store]);
  useWindowListener("storage", (e) => {
    if (!isListKey(e.key, userId)) return;
    const before = queueRef.current.length;
    reload();
    adopt();
    // Sent by another tab: the views get the server's rows.
    if (queueRef.current.length < before) {
      clearTimeout(later.current);
      later.current = setTimeout(() => onSynced().catch(() => console.warn("Offline reload failed")), 300);
    }
  });
  useSubscription(() => {
    ownKey.current = sendingKey(userId, newIdempotencyKey());
    stored.current = lists(userId);
    reload();
    adopt();
    // The local copies of pictures that wait, for the editor to show.
    return observeOfflineRead(keptUploads(userId), (list) => {
      for (const kept of list) setPreview(kept.fileId, URL.createObjectURL(kept.blob));
    });
  }, [userId, reload, adopt]);
  useSubscription(() => () => clearTimeout(later.current), []);
  // Takes the list or a function of the current one, like setState: a long
  // flush must not overwrite conflicts resolved while it ran.
  const storeConflicts = useCallback((next: Conflict[] | ((current: Conflict[]) => Conflict[])) => {
      stored.current?.conflicts.write(conflictsRef.current, Array.isArray(next) ? next : next(conflictsRef.current));
      reload();
    }, [reload]);
  // False: no room for it, the change has to stay in the queue.
  const addConflict = useCallback((conflict: Conflict) => {
      const known = conflictsRef.current,
        next = [...known, conflict],
        list = stored.current?.conflicts;
      const kept = !!list?.write(known, next);
      if (!kept) list?.write(next, known);
      return noted(kept);
    }, [noted]);
  // The window goes (or a phone's app into the background, where it may end
  // without another word): what a cell's request carries would go with it.
  const leave = () => {
    const mine = ownKey.current;
    const unsent = () => rowChanges.unsent().filter((u) => isQueueable(u.body));
    const write = () => {
      const left = unsent().map((u) => queuedChange(u.body, [], Date.now(), idempotencyKeyOf(u.body, true) ?? newIdempotencyKey()));
      try {
        if (left.length) localStorage.setItem(mine, JSON.stringify(left));
        else localStorage.removeItem(mine);
      } catch {}
    };
    // Still here: each is answered (or in the queue) before it is let go.
    const settle = async () => {
      for (let open = unsent(); open.length; open = unsent()) {
        await Promise.race(open.map((u) => u.done));
        write();
      }
    };
    leaveField();
    if (!holding.current && unsent().length) {
      holding.current = true;
      // Held as long as this window lives and works on them: no other tab
      // takes them over (adopt above).
      const over = () => { holding.current = false; };
      whenFree(tabLocks(), mine, settle).then(over, over);
    }
    write();
  };
  useWindowListener("beforeunload", leave);
  useWindowListener("pagehide", leave);
  useDocumentListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") leave();
  });
  // Something new to send. Each one that finds no room is told.
  const add = useCallback((change: QueuedChange) => {
      full.current = false;
      store([...queueRef.current, change]);
    }, [store]);
  // Takes a command instead of sending it; returns what the server would.
  const enqueue = useCallback(
    (b: QueueCommand, rows: Row[]) => {
      // The key of the attempt that failed (api() put it on the body).
      const change = queuedChange(b, rows, Date.now(), idempotencyKeyOf(b, true) ?? newIdempotencyKey());
      add(change);
      return { id: change.rowId, offline: true };
    },
    [add],
  );
  // A page made offline (modules/offline/offline-create.ts pageChange).
  const addPage = useCallback((change: OfflinePageChange) => { add(change); }, [add]);
  // A new title or icon of a page that waits.
  const renamePage = useCallback(
    (pageId: string, patch: { title?: unknown; icon?: unknown }) => {
      storeBoth(renamePending(queueRef.current, failedRef.current, pageId, patch));
    },
    [storeBoth],
  );
  // A picture or file for later: kept in IndexedDB, uploaded in its turn.
  const addUpload = useCallback(async (pageId: string, file: File) => {
      const room = uploadRoom(queueRef.current, failedRef.current, file.size);
      if (room !== "ok") return { refused: room } as const;
      const fileId = crypto.randomUUID();
      if (!(await keepUpload(userId, fileId, file, file.name, file.type))) return { refused: "storage" } as const;
      const change: OfflineUploadChange = {
        id: crypto.randomUUID(),
        kind: "upload",
        pageId,
        fileId,
        name: file.name,
        type: file.type,
        size: file.size,
        at: Date.now(),
        key: newIdempotencyKey(),
      };
      setPreview(fileId, URL.createObjectURL(file));
      add(change);
      return { fileId, url: `/api/files/${fileId}` };
    }, [add, userId]);
  // Leaves the device: stored content and blobs too.
  const cleanUp = useCallback(
    (removed: QueuedChange[]) => {
      for (const c of removed) {
        if (c.kind === "upload") dropUpload(c.fileId).catch(() => console.warn("Offline upload cleanup failed"));
        if (c.kind === "create") {
          forgetUnsent(userId, c.pageId, c.rowId);
          dropStore(rowDocumentStore(userId, c.pageId, c.rowId));
        }
        if (c.kind === "page") {
          forgetUnsent(userId, c.pageId);
          dropStore(documentStore(userId, c.pageId));
          dropStore(boardStore(userId, c.pageId));
          dropInk(c.pageId);
        }
      }
    },
    [userId],
  );
  const discard = useCallback(
    (pageId: string) => {
      const next = discardPage(queueRef.current, failedRef.current, pageId);
      storeBoth(next);
      cleanUp(next.removed);
      return next.removed.length > 0;
    },
    [storeBoth, cleanUp],
  );
  const discardFile = useCallback(
    (fileId: string) => {
      storeFailed(discardUpload(failedRef.current, fileId));
      dropUpload(fileId).catch(() => console.warn("Offline upload cleanup failed"));
    },
    [storeFailed],
  );
  const removeById = useCallback((id: string) => store(queueRef.current.filter((c) => c.id !== id)), [store]);
  // A refused change moves to the failed ones (a page with what depends on
  // it). False: the device has no room for that, it waits on.
  const failById = useCallback((id: string, reason: string) => {
      const index = queueRef.current.findIndex((c) => c.id === id);
      if (index < 0) return true;
      const change = queueRef.current[index];
      if (!handOver(failChange(queueRef.current, failedRef.current, index, reason, Date.now()), "failed")) return false;
      const what = change.kind === "page" ? change.title : change.kind === "upload" ? change.name : "";
      notify(
        tr(
          `„${what}“ konnte nicht synchronisiert werden: ${reason} Der Inhalt bleibt auf diesem Gerät.`,
          `“${what}” could not be synced: ${reason} The content stays on this device.`,
        ),
        true,
      );
      return true;
    }, [handOver, notify]);
  const sendUpload = useCallback(async (change: OfflineUploadChange) => {
    const kept = await keptUpload(change.fileId);
    if (!kept) throw new HttpFailure(tr("Die Datei ist nicht mehr auf diesem Gerät.", "The file is no longer on this device."), 410);
    const form = new FormData();
    form.set("pageId", change.pageId);
    form.set("fileId", change.fileId);
    form.set("file", new File([kept.blob], kept.name || "file", { type: kept.type || kept.blob.type }));
    const response = await fetch("/api/upload", { method: "POST", body: form, headers: { [IDEMPOTENCY_HEADER]: change.key || change.id } });
    const result = await answer(response, "/api/upload");
    primePlaceholder(result.url, result.placeholder);
    await dropUpload(change.fileId);
  }, []);
  // The page, its uploads (the content refers to them) and then its
  // content, kept on the device.
  const sendPage = useCallback(async (change: OfflinePageChange) => {
      const key = change.key || change.id;
      const docStore = documentStore(userId, change.pageId);
      if (!change.created) {
        const content = change.pageKind === "document" ? await storedUpdate(docStore) : null;
        await once(post(createCommand(change, !!content), key));
        const after = afterCreate(change, !!content);
        if (after) await once(post(after, `${key.slice(0, 110)}-after`));
        store(queueRef.current.map((c) => (c.id === change.id ? { ...change, created: true } : c)));
      }
      for (const upload of queueRef.current.filter((c): c is OfflineUploadChange => c.kind === "upload" && c.pageId === change.pageId)) {
        try {
          await sendUpload(upload);
          removeById(upload.id);
        } catch (e) {
          if (offline(e)) throw e;
          failById(upload.id, friendlyError(e));
        }
      }
      if (change.pageKind === "document") {
        const update = await storedUpdate(docStore);
        // Without a key: CRDT updates merge, sent twice they change nothing.
        if (update) await post({ action: "document.sync", pageId: change.pageId, generation: "1", update: base64(update) });
      } else if (change.pageKind === "whiteboard") {
        const name = boardStore(userId, change.pageId);
        const update = await storedUpdate(name);
        if (update) {
          const response = await fetch(`/api/pages/${change.pageId}`, { cache: "no-store" });
          const page: { whiteboard?: { generation?: string } } = await answer(response, `/api/pages/${change.pageId}`);
          const generation = page.whiteboard?.generation;
          if (!generation) throw new NotYet();
          await post({ action: "whiteboard.sync", pageId: change.pageId, generation, update: base64(update) });
        }
        dropStore(name);
      } else if (change.pageKind === "notebook") {
        for (const [surface, items] of Object.entries(keptInk(change.pageId))) {
          if (!items.length) continue;
          // The ink model loads with the first notebook to send (keeps it out of the shell).
          const { emptyInk } = await loadInkModel();
          const doc = emptyInk();
          doc.pages[surface] = items;
          await post({ base: 0, doc, knows: ["image"] }, `${key.slice(0, 100)}-ink-${surface}`.slice(0, 128).replace(/[^A-Za-z0-9_-]/g, "-"), `/api/pages/${change.pageId}/ink?surface=${encodeURIComponent(surface)}`);
        }
        dropInk(change.pageId);
      }
    }, [userId, store, removeById, failById, sendUpload]);
  // The document of a record made offline (#370), written in its editor
  // (modules/databases/ui/row-document.tsx) and kept in IndexedDB: sent right after
  // the record is created. The record's document has the generation the
  // device chose; one the server gave otherwise (an older server, a
  // template) is asked for, and the content merges into it.
  const sendRowDocument = useCallback(async (pageId: string, rowId: string) => {
      const name = rowDocumentStore(userId, pageId, rowId);
      const update = await storedUpdate(name).catch(() => {
        console.warn("Offline row document read failed");
        return null;
      });
      if (!update) return;
      const sync = (generation: string) => post({ action: "row.document.sync", pageId, rowId, generation, update: base64(update) });
      try {
        await sync(offlineRowGeneration(rowId));
      } catch (e) {
        if (!(e instanceof HttpFailure && e.status === 409)) throw e;
        const response = await fetch(`/api/pages/${pageId}/rows/${rowId}`, { cache: "no-store" });
        const document: { generation?: string } = await answer(response, `/api/pages/${pageId}/rows/${rowId}`);
        if (!document.generation) throw new NotYet();
        await sync(document.generation);
      }
    }, [userId]);
  const sendAll = useCallback(async () => {
    reload();
    if (!queueRef.current.length) return;
    setSyncing(true);
    // A record that was created stays in the queue, marked `sent`, until
    // the views have the server's rows (onSynced below): otherwise it
    // would leave the view – and its open record, with an editor that
    // still sends its text – for a moment in between.
    const waiting = (c: QueuedChange) => !(c.kind === "create" && c.sent);
    const work = async () => {
        for (reload(); queueRef.current.some(waiting); reload()) {
          const index = queueRef.current.findIndex(waiting);
          const change = queueRef.current[index];
          // Made in a page that failed: it fails along, unsent.
          const lost = failedPageOf(change, failedRef.current);
          if (lost) {
            const reason = failedRef.current.find((f) => f.change.kind === "page" && f.change.pageId === lost)?.reason || "";
            const before = failedRef.current.length;
            const next = failChange(queueRef.current, failedRef.current, index, reason, Date.now());
            if (!handOver({ queue: next.queue, failed: next.failed.map((f, i) => (i >= before ? { ...f, cause: lost } : f)) }, "failed")) break;
            continue;
          }
          // Changes queued before keys existed: their id is a UUID too.
          const key = change.key || change.id;
          try {
            if (change.kind === "page") await sendPage(change);
            else if (change.kind === "upload") await sendUpload(change);
            else if (change.kind === "create") {
              await once(post({
                action: "row.create",
                pageId: change.pageId,
                rowId: change.rowId,
                cells: change.cells,
                templateId: null,
                // Defaults "Heute"/"Jetzt" as of when the record was made (#411).
                createdAt: change.at,
                timeZone: browserZone(),
                // The document written offline goes on in the same store.
                documentGeneration: offlineRowGeneration(change.rowId),
              }, key));
              await sendRowDocument(change.pageId, change.rowId).catch((e) => {
                if (offline(e)) throw e;
                // The record is there; its text stays on this device (the
                // record's editor sends it again when opened).
                notify(
                  tr(
                    `Der offline geschriebene Inhalt eines Eintrags konnte nicht gespeichert werden: ${friendlyError(e)}`,
                    `The content written offline for a record could not be saved: ${friendlyError(e)}`,
                  ),
                  true,
                );
              });
              store(queueRef.current.map((c) => (c.id === change.id ? { ...change, sent: true } : c)));
              continue;
            }
            else if (change.kind === "capture")
              await once(post({
                action: "capture.record",
                pageId: change.pageId,
                rowId: change.rowId,
                title: change.title,
                text: change.text,
              }, key));
            else if (change.kind === "delete") {
              await once(post({
                action: "row.delete",
                pageId: change.pageId,
                rowId: change.rowId,
              }, key)).catch((e) => {
                if (!(e instanceof HttpFailure && e.status === 404)) throw e;
              });
            } else {
              await post({
                action: "row.update",
                pageId: change.pageId,
                rowId: change.rowId,
                version: change.version,
                cells: change.cells,
              }, key).catch(async (e) => {
                // Applied already: nothing is left to send, unless somebody
                // changed it since.
                if (!(e instanceof HttpFailure) || !(applied(e) || [404, 409].includes(e.status)))
                  throw e;
                const current = await currentRow(change.pageId, change.rowId);
                const merged = mergeChange(change, current);
                // Kept before the change leaves the queue: the window may go.
                if ("conflict" in merged) {
                  if (!addConflict(merged.conflict)) throw new NotYet();
                } else if ("send" in merged)
                  // Another request than the first: a key of its own.
                  await once(post({
                    action: "row.update",
                    pageId: change.pageId,
                    rowId: change.rowId,
                    version: merged.version,
                    cells: merged.send,
                  }, `${key.slice(0, 120)}-merged`));
              });
            }
          } catch (e) {
            if (offline(e)) break;
            const reason = friendlyError(e);
            // Pages and files are kept with the reason (nothing is lost);
            // a refused record change is discarded as before.
            if (change.kind === "page" || change.kind === "upload") {
              if (!failById(change.id, reason)) break;
              continue;
            }
            notify(tr(`Offline-Änderung verworfen: ${reason}`, `Offline change discarded: ${reason}`));
            if (change.kind === "create") dropStore(rowDocumentStore(userId, change.pageId, change.rowId));
          }
          removeById(change.id);
        }
    };
    await work().finally(async () => {
      setSyncing(false);
      const synced = await onSynced().then(
        () => true,
        () => false,
      );
      // The views have the created records now (else: after the next flush).
      if (synced && !queueRef.current.every(waiting)) store(queueRef.current.filter(waiting));
    });
  }, [reload, store, handOver, addConflict, notify, onSynced, sendPage, sendUpload, sendRowDocument, failById, removeById, userId]);
  const flush = useCallback(async () => {
    if (running.current || !queueRef.current.length || !navigator.onLine || sessionEnded())
      return;
    running.current = true;
    // One tab at a time: the next one finds what is left.
    await alone(tabLocks(), `flowplan:offline-queue:${userId}`, sendAll).finally(() => { running.current = false; });
  }, [userId, sendAll]);
  const requestFlush = useCallback(() => {
    flush().catch(() => console.warn("Offline queue sync failed"));
  }, [flush]);
  useWindowListener("online", requestFlush);
  const retry = useCallback(
    (id: string) => {
      if (handOver(retryFailed(queueRef.current, failedRef.current, id), "queue")) requestFlush();
    },
    [handOver, requestFlush],
  );
  useSubscription(() => {
    kickRef.current = requestFlush;
    const timer = setInterval(() => {
      // What another window left and this device had no room for.
      adopt();
      if (queueRef.current.length) requestFlush();
    }, 30000);
    requestFlush();
    return () => {
      clearInterval(timer);
    };
  }, [requestFlush, adopt]);
  // The editor hands files to this queue; open views ask it to send.
  useSubscription(() => {
    setUploader(addUpload);
    setKick(requestFlush);
    return () => {
      setUploader(null);
      setKick(null);
    };
  }, [addUpload, requestFlush]);
  const resolve = useCallback(
    async (conflict: Conflict, keepMine: boolean) => {
      if (keepMine) {
        const { change } = conflict;
        const database = await currentDatabase(change.pageId);
        const current = database.rows.find((r) => r.id === change.rowId);
        if (current)
          await post({
            action: "row.update",
            pageId: change.pageId,
            rowId: change.rowId,
            version: current.version,
            cells: change.cells,
          }, newIdempotencyKey());
        // Deleted elsewhere: the own version comes back as a new record –
        // whole, as it was on this device (#1412).
        else {
          const copy = change.snapshot ? null : await offlineCopyCells(change.pageId, change.rowId);
          const create = (plain: boolean) =>
            post({
              action: "row.create",
              pageId: change.pageId,
              cells: recreatedCells(change, copy, database.fields, database.readOnlyFields, plain),
              templateId: null,
            }, newIdempotencyKey());
          try {
            await create(false);
          } catch (error) {
            // A link to a record or file that is gone as well: the values
            // that stand on their own still come back.
            if (!(error instanceof HttpFailure) || error.status !== 400) throw error;
            await create(true);
          }
        }
      }
      // From the list as it is now: a flush may have added conflicts.
      storeConflicts((current) => withoutConflict(current, conflict));
      await onSynced();
    },
    [storeConflicts, onSynced],
  );
  // The lists as they are now (before React shows them).
  const current = useCallback(() => ({ queue: queueRef.current, failed: failedRef.current }), []);
  return { queue, conflicts, failed, syncing, enqueue, flush, resolve, addPage, renamePage, addUpload, discard, discardFile, retry, current };
}
export const isQueueable = (b: QueueCommand) =>
  queueableActions.has(String(b.action)) && identifier.safeParse(b.pageId).success;

// A cell of the conflict's table: your change beside the current value.
const CELL = "border-b border-b-border p-1.5 text-left wrap-anywhere";

export function OfflineConflicts({
  conflicts,
  fields,
  row,
  resolve,
}: {
  conflicts: Conflict[];
  fields: (pageId: string) => Field[];
  row: (pageId: string, id: string) => Row | undefined;
  resolve: (conflict: Conflict, keepMine: boolean) => Promise<void>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const conflict = conflicts[0];
  if (!conflict) return null;
  const names = fields(conflict.change.pageId);
  const name = (id: string) => names.find((f) => f.id === id)?.name || id;
  const { change } = conflict;
  const titleField = names[0]?.id;
  const title = cellText(
    change.cells[titleField] ?? change.base[titleField] ?? row(change.pageId, change.rowId)?.cells[titleField] ?? conflict.change.snapshot?.[names[0]?.id],
  ) || t("Dieser Eintrag", "This record");
  const act = async (keepMine: boolean) => {
    setBusy(true);
    const work = async () => {
      await resolve(conflict, keepMine);
    };
    await work().finally(() => {
      setBusy(false);
    });
  };
  return (
    <Modal
      open
      onClose={() => undefined}
      // It opens by itself, maybe while someone types: the dialog takes the
      // focus, not ✕ and neither choice, so no key press decides (#1611).
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus({ preventScroll: true });
      }}
      title={t("Konflikt mit Offline-Änderungen", "Conflict with offline changes")}
    >
      <p className="wrap-anywhere">
        {t(`„${title}“ wurde geändert, während du offline warst`, `“${title}” was changed while you were offline`)}
        {conflicts.length > 1 ? t(` (1 von ${conflicts.length} Konflikten)`, ` (1 of ${conflicts.length} conflicts)`) : ""}.
      </p>
      {conflict.current ? (
        <table className="mx-0 mt-2 mb-3 w-full table-fixed border-collapse text-md">
          <thead className="at-sheet:text-sm">
            <tr>
              <th className={CELL}>{t("Eigenschaft", "Property")}</th>
              <th className={CELL}>{t("Deine Änderung", "Your change")}</th>
              <th className={CELL}>{t("Aktueller Wert", "Current value")}</th>
            </tr>
          </thead>
          <tbody>
            {conflict.fields.map((f) => (
              <tr key={f}>
                <th scope="row" className={CELL}>
                  {name(f)}
                </th>
                <td className={CELL}>{cellText(conflict.change.cells[f]) || t("leer", "empty")}</td>
                <td className={CELL}>{cellText(conflict.current![f]) || t("leer", "empty")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>{t("Der Eintrag wurde inzwischen gelöscht.", "The record has been deleted in the meantime.")}</p>
      )}
      <div className="modal-actions flex-wrap at-sheet:[&>button]:grow">
        <button className="button" disabled={busy} onClick={() => act(false)}>
          {conflict.current ? t("Aktuellen Wert behalten", "Keep current value") : t("Änderung verwerfen", "Discard change")}
        </button>
        <button
          className="button primary"
          disabled={busy}
          onClick={() => act(true)}
        >
          {conflict.current
            ? t("Meine Änderung übernehmen", "Apply my change")
            : t("Als neuen Eintrag erstellen", "Create as a new record")}
        </button>
      </div>
    </Modal>
  );
}
