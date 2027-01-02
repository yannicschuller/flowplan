"use client";
import { formatHeaders } from "@/lib/document-format";
import { serverMessage } from "@/lib/server-message";
import { tr } from "@/lib/locale-tag";
import { useT } from "./i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  mergeChange,
  recreatedCells,
  alreadyApplied,
  answerKind,
  isSent,
  queueableActions,
  queuedChange,
  retryLater,
  sendingKey,
  takeOver,
  titleOutcome,
  withoutConflict,
  withTitle,
  type Conflict,
  type OfflinePageChange,
  type OfflineTitleChange,
  type OfflineUploadChange,
  type QueuedChange,
} from "@/lib/offline-queue";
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
} from "@/lib/offline-create";
import { setKick, setPending, setPreview, setUploader } from "@/lib/offline-pending";
import { cellLabel, linkedTitle } from "@/lib/cell-label";
import { cellText } from "@/lib/cell-text";
import { browserZone } from "@/lib/date-values";
import { endedSession, friendlyError, Modal, reportError, sessionEnded } from "./ui";
import { dismissToast, showToast } from "./toast";
import { IDEMPOTENCY_HEADER, idempotencyKeyOf, newIdempotencyKey } from "@/lib/idempotency-key";
import { primePlaceholder } from "./image-placeholder";
import { boardStore, documentStores, dropInk, dropStore, dropUpload, keepUpload, keptInk, keptUpload, keptUploads, offlineRowGeneration, rowDocumentStores } from "./offline-uploads";
import { alone, isListKey, openList, tabLocks, whenFree } from "@/lib/offline-lists";
import { answeredVersion, rowChanges } from "@/lib/row-queue";
import { forgetUnsent } from "./unsent-store";
import type { Field, Row } from "@/lib/types";

class HttpFailure extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: unknown,
  ) {
    super(message);
  }
}
// Without an answer, or while the server still works on the same key: sent
// again on the next flush (the change stays in the queue).
class NotYet extends Error {}
async function answer(response: Response, url: string) {
  const result = await response.json().catch(() => null);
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
async function post(body: Record<string, unknown>, key?: string, url = "/api/command") {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...formatHeaders, ...(key ? { [IDEMPOTENCY_HEADER]: key } : {}) },
    body: JSON.stringify(body),
  });
  return await answer(response, url);
}
async function currentDatabase(pageId: string): Promise<{ rows: Row[]; fields?: Field[]; readOnlyFields: string[] }> {
  const response = await fetch(`/api/pages/${pageId}`, { cache: "no-store", headers: formatHeaders });
  if (retryLater(response.status)) throw new NotYet();
  const body = await response.json().catch(() => null);
  if (body === null && !response.ok) throw new NotYet(); // a proxy's page (#284)
  if (!response.ok) throw new HttpFailure(tr("Seite fehlt.", "Page missing."), response.status);
  return { rows: body?.rows || [], fields: body?.database?.fields, readOnlyFields: body?.readOnlyFields || [] };
}
async function currentRows(pageId: string): Promise<Row[]> {
  return (await currentDatabase(pageId)).rows;
}
// A record as the device's offline copy of its database still has it
// (public/sw.js keeps the full answer as `?rows=slim`); null without one.
async function offlineCopyCells(pageId: string, rowId: string): Promise<Record<string, unknown> | null> {
  if (typeof caches === "undefined") return null;
  for (const key of [`/api/pages/${pageId}?rows=slim`, `/api/pages/${pageId}`])
    try {
      const response = await caches.match(key);
      const body = response ? ((await response.json()) as { rows?: Row[] }) : null;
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
      (persistence as unknown as { _db: Promise<unknown> })._db.then(
        () => new Promise<boolean>(() => {}),
        () => false,
      ),
    ]);
    return opened && doc.store.clients.size ? Y.encodeStateAsUpdate(doc) : null;
  } finally {
    await persistence.destroy().catch(() => {});
    doc.destroy();
  }
}
// This editor's store, else the one an older one kept (lib/document-format.ts).
async function firstUpdate(names: string[]) {
  for (const name of names) {
    const update = await storedUpdate(name);
    if (update) return update;
  }
  return null;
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
const offline = (e: unknown) => !(e instanceof HttpFailure);
// The lists before the browser has any (rendered on the server).
const lists = (userId: string) => ({
  queue: openList(localStorage, userId, "queue"),
  failed: openList(localStorage, userId, "failed"),
  conflicts: openList(localStorage, userId, "conflicts"),
});
const sameItems = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((item, i) => item === b[i]);
const applied = (e: unknown) => e instanceof HttpFailure && alreadyApplied(e.code);
// Applied by an earlier attempt: done.
const once = (sent: Promise<unknown>) =>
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
// lib/offline-queue.ts) and pages, pictures and files made offline
// (lib/offline-create.ts) – with sending, conflicts and failed changes.
export function useOfflineQueue({
  userId,
  onSynced,
  notify,
}: {
  userId: string;
  onSynced: () => Promise<unknown>;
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
    running = useRef(false);
  // Pages made offline that the server does not have (waiting or failed)
  // and the uploads that wait, for the editor, board and notebook.
  // This window's own changes on their way (see the leaving below).
  const ownKey = useRef("");
  const kickRef = useRef(() => {});
  const syncedRef = useRef(onSynced);
  syncedRef.current = onSynced;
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
  // written (lib/offline-lists.ts).
  const store = useCallback(
    (next: QueuedChange[]) => {
      if (stored.current && !stored.current.queue.write(queueRef.current, next))
        notify(
          tr("Offline-Änderungen konnten auf diesem Gerät nicht gesichert werden.", "Offline changes could not be stored on this device."),
        );
      reload();
    },
    [notify, reload],
  );
  const storeFailed = useCallback(
    (next: FailedChange[]) => {
      stored.current?.failed.write(failedRef.current, next);
      reload();
    },
    [reload],
  );
  // Kept by a window that went, or that is only hidden: taken over once that
  // window is done with them or gone – until then its own requests are under
  // way, and it tells the person when one is refused.
  const awaited = useRef(new Set<string>());
  const adopt = useCallback(() => {
    for (const name of Object.keys(localStorage)) {
      if (!name.startsWith(sendingKey(userId)) || name === ownKey.current || awaited.current.has(name)) continue;
      const take = async () => {
        awaited.current.delete(name);
        const left = read<QueuedChange>(name);
        if (!left.length) return;
        reload();
        store(takeOver(queueRef.current, left));
        localStorage.removeItem(name);
        kickRef.current();
      };
      awaited.current.add(name);
      void whenFree(tabLocks(), name, take).catch(() => awaited.current.delete(name));
    }
  }, [userId, reload, store]);
  useEffect(() => {
    stored.current = lists(userId);
    reload();
    adopt();
    let later: ReturnType<typeof setTimeout> | undefined;
    const other = (e: StorageEvent) => {
      if (!isListKey(e.key, userId)) return;
      const before = queueRef.current.length;
      reload();
      adopt();
      // Sent by another tab: the views get the server's rows.
      if (queueRef.current.length < before) {
        clearTimeout(later);
        later = setTimeout(() => void syncedRef.current().catch(() => {}), 300);
      }
    };
    window.addEventListener("storage", other);
    // The local copies of pictures that wait, for the editor to show.
    let alive = true;
    void keptUploads(userId).then((list) => {
      if (!alive) return;
      for (const kept of list) setPreview(kept.fileId, URL.createObjectURL(kept.blob));
    });
    return () => {
      alive = false;
      clearTimeout(later);
      window.removeEventListener("storage", other);
    };
  }, [userId, reload, adopt]);
  // Takes the list or a function of the current one, like setState: a long
  // flush must not overwrite conflicts resolved while it ran.
  const storeConflicts = useCallback(
    (next: Conflict[] | ((current: Conflict[]) => Conflict[])) => {
      stored.current?.conflicts.write(conflictsRef.current, typeof next === "function" ? next(conflictsRef.current) : next);
      reload();
    },
    [reload],
  );
  // The window goes (or a phone's app into the background, where it may end
  // without another word): what a cell's request carries would go with it.
  useEffect(() => {
    const mine = (ownKey.current = sendingKey(userId, crypto.randomUUID()));
    const unsent = () => rowChanges.unsent().filter((u) => isQueueable(u.body));
    const write = () => {
      const left = unsent().map((u) => queuedChange(u.body, [], Date.now(), idempotencyKeyOf(u.body, true)!));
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
    let holding = false;
    const leave = () => {
      leaveField();
      if (!holding && unsent().length) {
        holding = true;
        // Held as long as this window lives and works on them: no other tab
        // takes them over (adopt above).
        const over = () => void (holding = false);
        void whenFree(tabLocks(), mine, settle).then(over, over);
      }
      write();
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") leave();
    };
    window.addEventListener("beforeunload", leave);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [userId]);
  // Takes a command instead of sending it; returns what the server would.
  const enqueue = useCallback(
    (b: Record<string, unknown>, rows: Row[]) => {
      // The key of the attempt that failed (api() put it on the body).
      const change = queuedChange(b, rows, Date.now(), idempotencyKeyOf(b, true)!);
      store([...queueRef.current, change]);
      return { id: change.rowId, offline: true };
    },
    [store],
  );
  // A page made offline (lib/offline-create.ts pageChange).
  const addPage = useCallback((change: OfflinePageChange) => store([...queueRef.current, change]), [store]);
  // A page's new title the server did not take: sent once it answers again.
  const keepTitle = useCallback(
    (b: Record<string, unknown>, title: string, before: string) =>
      store(withTitle(queueRef.current, String(b.pageId), title, before, Date.now(), idempotencyKeyOf(b, true)!)),
    [store],
  );
  // A newer title arrived: the waiting one is out of date.
  const dropTitle = useCallback(
    (pageId: string) => {
      if (queueRef.current.some((c) => c.kind === "title" && c.pageId === pageId)) store(queueRef.current.filter((c) => !(c.kind === "title" && c.pageId === pageId)));
    },
    [store],
  );
  // A new title or icon of a page that waits.
  const renamePage = useCallback(
    (pageId: string, patch: { title?: unknown; icon?: unknown }) => {
      const next = renamePending(queueRef.current, failedRef.current, pageId, patch);
      store(next.queue);
      storeFailed(next.failed);
    },
    [store, storeFailed],
  );
  // A picture or file for later: kept in IndexedDB, uploaded in its turn.
  const addUpload = useCallback(
    async (pageId: string, file: File) => {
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
      store([...queueRef.current, change]);
      return { fileId, url: `/api/files/${fileId}` };
    },
    [store, userId],
  );
  // Leaves the device: stored content and blobs too.
  const cleanUp = useCallback(
    (removed: QueuedChange[]) => {
      for (const c of removed) {
        if (c.kind === "upload") void dropUpload(c.fileId);
        if (c.kind === "create") {
          forgetUnsent(userId, c.pageId, c.rowId);
          for (const name of rowDocumentStores(userId, c.pageId, c.rowId)) dropStore(name);
        }
        if (c.kind === "page") {
          forgetUnsent(userId, c.pageId);
          for (const name of documentStores(userId, c.pageId)) dropStore(name);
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
      store(next.queue);
      storeFailed(next.failed);
      cleanUp(next.removed);
      return next.removed.length > 0;
    },
    [store, storeFailed, cleanUp],
  );
  const discardFile = useCallback(
    (fileId: string) => {
      storeFailed(discardUpload(failedRef.current, fileId));
      void dropUpload(fileId);
    },
    [storeFailed],
  );
  const removeById = useCallback((id: string) => store(queueRef.current.filter((c) => c.id !== id)), [store]);
  // A refused change moves to the failed ones (a page with what depends on it).
  const failById = useCallback(
    (id: string, reason: string) => {
      const index = queueRef.current.findIndex((c) => c.id === id);
      if (index < 0) return;
      const change = queueRef.current[index];
      const next = failChange(queueRef.current, failedRef.current, index, reason, Date.now());
      // In the new list before it leaves the old one.
      storeFailed(next.failed);
      store(next.queue);
      const what = change.kind === "page" ? change.title : change.kind === "upload" ? change.name : "";
      notify(
        tr(
          `„${what}“ konnte nicht synchronisiert werden: ${reason} Der Inhalt bleibt auf diesem Gerät.`,
          `“${what}” could not be synced: ${reason} The content stays on this device.`,
        ),
        true,
      );
    },
    [store, storeFailed, notify],
  );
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
  const sendPage = useCallback(
    async (change: OfflinePageChange) => {
      const key = change.key || change.id;
      const docStores = documentStores(userId, change.pageId);
      if (!change.created) {
        const content = change.pageKind === "document" ? await firstUpdate(docStores) : null;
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
        const update = await firstUpdate(docStores);
        // Without a key: CRDT updates merge, sent twice they change nothing.
        if (update) await post({ action: "document.sync", pageId: change.pageId, generation: "1", update: base64(update) });
      } else if (change.pageKind === "whiteboard") {
        const name = boardStore(userId, change.pageId);
        const update = await storedUpdate(name);
        if (update) {
          const response = await fetch(`/api/pages/${change.pageId}`, { cache: "no-store", headers: formatHeaders });
          const page = await answer(response, `/api/pages/${change.pageId}`);
          const generation = (page as { whiteboard?: { generation?: string } }).whiteboard?.generation;
          if (!generation) throw new NotYet();
          await post({ action: "whiteboard.sync", pageId: change.pageId, generation, update: base64(update) });
        }
        dropStore(name);
      } else if (change.pageKind === "notebook") {
        for (const [surface, items] of Object.entries(keptInk(change.pageId))) {
          if (!items.length) continue;
          // The ink model loads with the first notebook to send (keeps it out of the shell).
          const { emptyInk } = await import("@/lib/ink/model");
          const doc = emptyInk();
          doc.pages[surface] = items;
          await post({ base: 0, doc, knows: ["image"] }, `${key.slice(0, 100)}-ink-${surface}`.slice(0, 128).replace(/[^A-Za-z0-9_-]/g, "-"), `/api/pages/${change.pageId}/ink?surface=${encodeURIComponent(surface)}`);
        }
        dropInk(change.pageId);
      }
    },
    [userId, store, removeById, failById, sendUpload],
  );
  const sendTitle = useCallback(
    async (change: OfflineTitleChange) => {
      const url = `/api/pages/${change.pageId}`;
      const { page } = (await answer(await fetch(url, { cache: "no-store", headers: formatHeaders }), url)) as { page?: { title?: string } };
      const current = page?.title ?? "";
      const outcome = titleOutcome(change, current);
      if (outcome === "send") await once(post({ action: "page.update", pageId: change.pageId, patch: { title: change.title } }, change.key || change.id));
      else if (outcome === "changed")
        notify(
          tr(
            `Die Seite heißt inzwischen „${current}“. Dein Titel „${change.title}“ wurde nicht übernommen.`,
            `The page is now called “${current}”. Your title “${change.title}” was not used.`,
          ),
          true,
        );
    },
    [notify],
  );
  // The document of a record made offline (#370), written in its editor
  // (components/row-document.tsx) and kept in IndexedDB: sent right after
  // the record is created. The record's document has the generation the
  // device chose; one the server gave otherwise (an older server, a
  // template) is asked for, and the content merges into it.
  const sendRowDocument = useCallback(
    async (pageId: string, rowId: string) => {
      const update = await firstUpdate(rowDocumentStores(userId, pageId, rowId)).catch(() => null);
      if (!update) return;
      const sync = (generation: string) => post({ action: "row.document.sync", pageId, rowId, generation, update: base64(update) });
      try {
        await sync(offlineRowGeneration(rowId));
      } catch (e) {
        if (!(e instanceof HttpFailure && e.status === 409)) throw e;
        const response = await fetch(`/api/pages/${pageId}/rows/${rowId}`, { cache: "no-store", headers: formatHeaders });
        const document = (await answer(response, `/api/pages/${pageId}/rows/${rowId}`)) as { generation?: string };
        if (!document.generation) throw new NotYet();
        await sync(document.generation);
      }
    },
    [userId],
  );
  const sendAll = useCallback(async () => {
    reload();
    if (!queueRef.current.length) return;
    setSyncing(true);
    // A change of a record stays in the queue, marked `sent`, until the views
    // have the server's rows (onSynced below). Otherwise a created record
    // would leave the view – and its open record, with an editor that still
    // sends its text – for a moment in between, a deleted one come back and a
    // value jump to the one before, on which the next change would be made.
    const waiting = (c: QueuedChange) => !isSent(c);
    const keepSent = (sent: QueuedChange) => store(queueRef.current.map((c) => (c.id === sent.id ? sent : c)));
    // Titles the server could not take this time; the others go on.
    const later = new Set<string>();
    const due = (c: QueuedChange) => waiting(c) && !later.has(c.id);
    try {
      for (reload(); queueRef.current.some(due); reload()) {
        const index = queueRef.current.findIndex(due);
        const change = queueRef.current[index];
        // Made in a page that failed: it fails along, unsent.
        const lost = failedPageOf(change, failedRef.current);
        if (lost) {
          const reason = failedRef.current.find((f) => f.change.kind === "page" && f.change.pageId === lost)?.reason || "";
          const before = failedRef.current.length;
          const next = failChange(queueRef.current, failedRef.current, index, reason, Date.now());
          storeFailed(next.failed.map((f, i) => (i >= before ? { ...f, cause: lost } : f)));
          store(next.queue);
          continue;
        }
        // Changes queued before keys existed: their id is a UUID too.
        const key = change.key || change.id;
        try {
          if (change.kind === "page") await sendPage(change);
          else if (change.kind === "upload") await sendUpload(change);
          else if (change.kind === "title") await sendTitle(change);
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
            try {
              await sendRowDocument(change.pageId, change.rowId);
            } catch (e) {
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
            }
            keepSent({ ...change, sent: true });
            continue;
          }
          else if (change.kind === "capture")
            await once(post({
              action: "capture.record",
              pageId: change.pageId,
              rowId: change.rowId,
              title: change.title,
              text: change.text,
              ...(change.fields ? { fields: change.fields, timeZone: change.timeZone } : {}),
              ...(change.templateId !== undefined ? { templateId: change.templateId } : {}),
            }, key));
          else if (change.kind === "delete") {
            try {
              await once(post({
                action: "row.delete",
                pageId: change.pageId,
                rowId: change.rowId,
              }, key));
            } catch (e) {
              if (!(e instanceof HttpFailure && e.status === 404)) throw e;
            }
            keepSent({ ...change, sent: true });
            continue;
          } else {
            let version: number | undefined;
            try {
              version = answeredVersion(await post({
                action: "row.update",
                pageId: change.pageId,
                rowId: change.rowId,
                version: change.version,
                cells: change.cells,
              }, key));
            } catch (e) {
              // Applied already: nothing is left to send, unless somebody
              // changed it since.
              if (!(e instanceof HttpFailure) || !(applied(e) || [404, 409].includes(e.status)))
                throw e;
              const current = (await currentRows(change.pageId)).find(
                (r) => r.id === change.rowId,
              );
              const merged = mergeChange(change, current);
              // Kept before the change leaves the queue: the window may go.
              if ("conflict" in merged) storeConflicts((current) => [...current, merged.conflict]);
              else if ("send" in merged)
                // Another request than the first: a key of its own.
                version = answeredVersion(await once(post({
                  action: "row.update",
                  pageId: change.pageId,
                  rowId: change.rowId,
                  version: merged.version,
                  cells: merged.send,
                }, `${key.slice(0, 120)}-merged`))) ?? merged.version + 1;
              else version = current?.version;
            }
            if (version !== undefined) {
              keepSent({ ...change, sent: version });
              continue;
            }
          }
        } catch (e) {
          if (offline(e)) break;
          if (change.kind === "title" && e instanceof HttpFailure && e.status >= 500) {
            later.add(change.id);
            continue;
          }
          const reason = friendlyError(e);
          // Pages and files are kept with the reason (nothing is lost);
          // a refused record change is discarded as before.
          if (change.kind === "page" || change.kind === "upload") {
            failById(change.id, reason);
            continue;
          }
          notify(tr(`Offline-Änderung verworfen: ${reason}`, `Offline change discarded: ${reason}`));
          if (change.kind === "create") for (const name of rowDocumentStores(userId, change.pageId, change.rowId)) dropStore(name);
        }
        removeById(change.id);
      }
    } finally {
      setSyncing(false);
      const synced = await onSynced().then(
        () => true,
        () => false,
      );
      // The views have the created records now (else: after the next flush).
      if (synced && !queueRef.current.every(waiting)) store(queueRef.current.filter(waiting));
    }
  }, [reload, store, storeFailed, storeConflicts, notify, onSynced, sendPage, sendUpload, sendTitle, sendRowDocument, failById, removeById, userId]);
  const flush = useCallback(async () => {
    if (running.current || !queueRef.current.length || !navigator.onLine || sessionEnded())
      return;
    running.current = true;
    // One tab at a time: the next one finds what is left.
    await alone(tabLocks(), `flowplan:offline-queue:${userId}`, sendAll).finally(() => void (running.current = false));
  }, [userId, sendAll]);
  const retry = useCallback(
    (id: string) => {
      const next = retryFailed(queueRef.current, failedRef.current, id);
      store(next.queue);
      storeFailed(next.failed);
      void flush();
    },
    [store, storeFailed, flush],
  );
  useEffect(() => {
    kickRef.current = () => void flush();
    const online = () => void flush();
    window.addEventListener("online", online);
    const timer = setInterval(() => {
      if (queueRef.current.length) void flush();
    }, 30000);
    void flush();
    return () => {
      window.removeEventListener("online", online);
      clearInterval(timer);
    };
  }, [flush]);
  // The editor hands files to this queue; open views ask it to send.
  useEffect(() => {
    setUploader(addUpload);
    setKick(() => void flush());
    return () => {
      setUploader(null);
      setKick(null);
    };
  }, [addUpload, flush]);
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
  return { queue, conflicts, failed, syncing, enqueue, flush, resolve, addPage, renamePage, keepTitle, dropTitle, addUpload, discard, discardFile, retry, current };
}
export const isQueueable = (b: Record<string, unknown>) =>
  queueableActions.has(String(b.action)) && typeof b.pageId === "string";

export function OfflineConflicts({
  conflicts,
  fields,
  members,
  resolve,
}: {
  conflicts: Conflict[];
  members: readonly { id: string; name: string }[];
  fields: (pageId: string) => Field[];
  resolve: (conflict: Conflict, keepMine: boolean) => Promise<void>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  // Closed without an answer: this list waits behind a message that stays;
  // another conflict, or the next visit, asks again.
  const [later, setLater] = useState<Conflict[] | null>(null);
  useEffect(() => {
    if (!later || later !== conflicts) return;
    const note = showToast({
      text: t("Der Konflikt mit deinen Offline-Änderungen ist noch offen.", "The conflict with your offline changes is still open."),
      tone: "note",
      duration: 24 * 3_600_000,
      stays: true,
      action: { label: t("Öffnen", "Open"), run: () => setLater(null) },
    });
    return () => dismissToast(note);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [later, conflicts]);
  const conflict = conflicts[0];
  if (!conflict || later === conflicts) return null;
  const names = fields(conflict.change.pageId);
  const name = (id: string) => names.find((f) => f.id === id)?.name || id;
  const named = { schemas: { [conflict.change.pageId]: names }, fields: names, members, t };
  const shown = (id: string, value: unknown) => {
    const field = names.find((f) => f.id === id);
    return field && ["person", "date"].includes(field.type) ? cellLabel(field, value, named) : cellText(value);
  };
  const titleId = names[0]?.id;
  const title =
    linkedTitle({ cells: { [titleId]: conflict.change.cells[titleId] ?? conflict.change.base[titleId] ?? conflict.change.snapshot?.[titleId] } }, conflict.change.pageId, named) ||
    t("Eintrag", "Record");
  const act = async (keepMine: boolean) => {
    setBusy(true);
    try {
      await resolve(conflict, keepMine);
    } catch (e) {
      reportError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={() => {
        if (!busy) setLater(conflicts);
      }}
      // It opens by itself, maybe while someone types: the dialog takes the
      // focus, not ✕ and neither choice, so no key press decides (#1611).
      onOpenAutoFocus={(e) => {
        e.preventDefault();
        (e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
      }}
      title={t("Konflikt mit Offline-Änderungen", "Conflict with offline changes")}
    >
      <p>
        {t(`„${title}“ wurde geändert, während du offline warst`, `“${title}” was changed while you were offline`)}
        {conflicts.length > 1 ? t(` (1 von ${conflicts.length} Konflikten)`, ` (1 of ${conflicts.length} conflicts)`) : ""}.
      </p>
      {conflict.current ? (
        <table className="offline-conflict">
          <thead>
            <tr>
              <th>{t("Eigenschaft", "Property")}</th>
              <th>{t("Deine Änderung", "Your change")}</th>
              <th>{t("Aktueller Wert", "Current value")}</th>
            </tr>
          </thead>
          <tbody>
            {conflict.fields.map((f) => (
              <tr key={f}>
                <th scope="row">{name(f)}</th>
                <td>{shown(f, conflict.change.cells[f]) || t("leer", "empty")}</td>
                <td>{shown(f, conflict.current![f]) || t("leer", "empty")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>{t("Der Eintrag wurde inzwischen gelöscht.", "The record has been deleted in the meantime.")}</p>
      )}
      <div className="modal-actions">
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
