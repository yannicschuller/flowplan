"use client";
import { z } from "zod";
import type { InkDoc } from "@/modules/shared/ink/model";
import { useSubscription } from "@/modules/ui/ui/effects";
import { observeOfflineRead } from "./offline-read";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { serverMessage } from "@/modules/i18n/server-message";
import { tr } from "@/modules/i18n/locale-tag";
import { useT } from "@/modules/i18n/ui/i18n";
import { useCallback, useRef, useState } from "react";
import {
  mergeChange,
  recreatedCells,
  queueKeys,
  queueableActions,
  retryLater,
  withoutConflict,
  type Conflict,
  type OfflinePageChange,
  type OfflineUploadChange,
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
import { offlineMarker } from "@/modules/ui/offline-marker";
import { cellText } from "@/modules/shared/cell-text";
import { browserZone } from "@/modules/shared/date-values";
import { endedSession, friendlyError, Modal, sessionEnded } from "@/modules/ui/ui/ui";
import { IDEMPOTENCY_CODES, IDEMPOTENCY_HEADER, idempotencyKeyOf, newIdempotencyKey } from "@/modules/platform/idempotency-key";
import { primePlaceholder } from "@/modules/files/ui/image-placeholder";
import { boardStore, documentStore, dropInk, dropStore, dropUpload, keepUpload, keptInk, keptUpload, keptUploads, offlineRowGeneration, rowDocumentStore } from "./offline-uploads";
import { forgetUnsent } from "@/modules/unsent/ui/unsent-store";
import type { Field, Row } from "@/modules/shared/types";

class HttpFailure extends Error {
  constructor(
    message: string,
    public status: number,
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
  // No JSON: a proxy answered while the server restarts (#284) – even its
  // "404 page not found" says nothing about the change, which stays queued.
  if (result === null && !response.ok) throw new NotYet();
  if (result?.code === IDEMPOTENCY_CODES.processing) throw new NotYet();
  // Signed out: the change waits for the next sign-in instead of being
  // discarded.
  if (response.status === 401) {
    endedSession(url, 401);
    throw new NotYet();
  }
  // The server briefly unreachable: sent again later, not discarded.
  if (retryLater(response.status)) throw new NotYet();
  if (!response.ok)
    throw new HttpFailure(serverMessage(result?.error) || tr("Fehler", "Error"), response.status);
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
const stampOf = ({ headers }: Response) => (headers.get("date") ? `${headers.get("date")} ${headers.get("etag")}` : null);
async function currentDatabase(pageId: string): Promise<{ rows: Row[]; fields?: Field[]; readOnlyFields: string[]; stamp: string | null }> {
  const response = await fetch(`/api/pages/${pageId}`, { cache: "no-store" });
  if (retryLater(response.status)) throw new NotYet();
  const body = await response.json().catch(() => {
    console.warn("Offline response was not JSON");
    return null;
  });
  if (body === null && !response.ok) throw new NotYet(); // a proxy's page (#284)
  if (!response.ok) throw new HttpFailure(tr("Seite fehlt.", "Page missing."), response.status);
  return { rows: body?.rows || [], fields: body?.database?.fields, readOnlyFields: body?.readOnlyFields || [], stamp: stampOf(response) };
}
type StaleCopies = { pages: Map<string, symbol>; running: boolean };
async function downloadDatabase(pageId: string, { pages }: StaleCopies): Promise<Row[]> {
  const mark = pages.get(pageId);
  const kept = typeof caches === "undefined" ? undefined : await caches.match(`/api/pages/${pageId}`).catch(() => {
    console.warn("Offline copy read failed");
    return undefined;
  });
  const { rows, stamp } = await currentDatabase(pageId);
  const fromCopy = !!kept && !!stamp && stampOf(kept) === stamp;
  if (!fromCopy && pages.get(pageId) === mark) pages.delete(pageId);
  return rows;
}
async function currentRow(pageId: string, rowId: string, stale: StaleCopies): Promise<Row | undefined> {
  const response = await fetch(`/api/pages/${pageId}/rows?row=${rowId}`, { cache: "no-store" });
  if (retryLater(response.status)) throw new NotYet();
  const body: { rows?: Row[] } | null = !response.ok ? null : await response.json().catch(() => {
    console.warn("Offline response was not JSON");
    return null;
  });
  const found = Array.isArray(body?.rows) ? body.rows.find((r) => r.id === rowId) : undefined;
  if (!found) return (await downloadDatabase(pageId, stale)).find((r) => r.id === rowId);
  stale.pages.set(pageId, Symbol());
  return found;
}
async function refreshCopies(stale: StaleCopies) {
  if (stale.running || !stale.pages.size || !navigator.onLine) return;
  stale.running = true;
  try {
    if (!(await offlineMarker())) stale.pages.clear();
    for (const pageId of stale.pages.keys())
      await downloadDatabase(pageId, stale).catch((e) => {
        if (e instanceof HttpFailure && [403, 404].includes(e.status)) stale.pages.delete(pageId);
        else console.warn("Offline copy refresh failed");
      });
  } finally {
    stale.running = false;
  }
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
type QueueCommand = {
  action?: unknown;
  pageId?: unknown;
  rowId?: unknown;
  version?: unknown;
  cells?: Row["cells"];
  title?: unknown;
  text?: unknown;
};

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
  const { queue: key, failed: failedKey, conflicts: conflictsKey } = queueKeys(userId);
  const [queue, setQueue] = useState<QueuedChange[]>([]),
    [conflicts, setConflicts] = useState<Conflict[]>([]),
    [failed, setFailed] = useState<FailedChange[]>([]),
    [syncing, setSyncing] = useState(false);
  const queueRef = useRef<QueuedChange[]>([]),
    failedRef = useRef<FailedChange[]>([]),
    running = useRef(false),
    staleCopies = useRef<StaleCopies>({ pages: new Map(), running: false });
  // Pages made offline that the server does not have (waiting or failed)
  // and the uploads that wait, for the editor, board and notebook.
  const publish = useCallback(() => {
    const failedPages = failedRef.current.flatMap((f) => (f.change.kind === "page" && !f.change.created ? [f.change.pageId] : []));
    setPending([...pendingPageIds(queueRef.current), ...failedPages], pendingUploads(queueRef.current), pendingRows(queueRef.current, failedRef.current));
  }, []);
  const store = useCallback((next: QueuedChange[]) => {
      queueRef.current = next;
      setQueue(next);
      publish();
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        notify(
          tr("Offline-Änderungen konnten auf diesem Gerät nicht gesichert werden.", "Offline changes could not be stored on this device."),
        );
      }
    }, [key, notify, publish]);
  const storeFailed = useCallback((next: FailedChange[]) => {
      failedRef.current = next;
      setFailed(next);
      publish();
      try {
        if (next.length) localStorage.setItem(failedKey, JSON.stringify(next));
        else localStorage.removeItem(failedKey);
      } catch {}
    }, [failedKey, publish]);
  useSubscription(() => {
    queueRef.current = read<QueuedChange>(key);
    failedRef.current = read<FailedChange>(failedKey);
    setQueue(queueRef.current);
    setFailed(failedRef.current);
    publish();
    // Not read(): an entry that is no list must not read as "no conflicts",
    // or the next conflict would overwrite the only stored copy of an edit.
    try {
      setConflicts(JSON.parse(localStorage.getItem(conflictsKey) || "[]"));
    } catch {}
    // The local copies of pictures that wait, for the editor to show.
    return observeOfflineRead(keptUploads(userId), (list) => {
      for (const kept of list) setPreview(kept.fileId, URL.createObjectURL(kept.blob));
    });
  }, [key, failedKey, conflictsKey, userId, publish]);
  // Takes the list or a function of the current one, like setState: a long
  // flush must not overwrite conflicts resolved while it ran.
  const storeConflicts = useCallback((next: Conflict[] | ((current: Conflict[]) => Conflict[])) => {
      setConflicts((current) => {
        const list = Array.isArray(next) ? next : next(current);
        try {
          localStorage.setItem(conflictsKey, JSON.stringify(list));
        } catch {}
        return list;
      });
    }, [conflictsKey]);
  // Takes a command instead of sending it; returns what the server would.
  const enqueue = useCallback(
    (b: QueueCommand, rows: Row[]) => {
      const pageId = String(b.pageId),
        at = Date.now(),
        id = crypto.randomUUID(),
        // The key of the attempt that failed (api() put it on the body).
        key = idempotencyKeyOf(b, true);
      let change: QueuedChange;
      if (b.action === "row.create") {
        change = {
          id,
          kind: "create",
          pageId,
          rowId: identifier.safeParse(b.rowId).data ?? crypto.randomUUID(),
          cells: b.cells || {},
          at,
        };
      } else if (b.action === "capture.record")
        change = {
          id,
          kind: "capture",
          pageId,
          rowId: identifier.safeParse(b.rowId).data ?? crypto.randomUUID(),
          title: String(b.title || ""),
          text: String(b.text || ""),
          at,
        };
      else if (b.action === "row.delete")
        change = { id, kind: "delete", pageId, rowId: String(b.rowId), at };
      else {
        const row = rows.find((r) => r.id === b.rowId);
        const cells = b.cells || {};
        change = {
          id,
          kind: "update",
          pageId,
          rowId: String(b.rowId),
          version: Number(b.version),
          cells,
          base: Object.fromEntries(
            Object.keys(cells).map((f) => [f, row?.cells[f] ?? null]),
          ),
          // The whole record, to bring it back if it is deleted elsewhere (#1412).
          ...(!!row && { snapshot: { ...row.cells } }),
          at,
        };
      }
      store([...queueRef.current, { ...change, key }]);
      return { id: change.rowId, offline: true };
    },
    [store],
  );
  // A page made offline (modules/offline/offline-create.ts pageChange).
  const addPage = useCallback((change: OfflinePageChange) => store([...queueRef.current, change]), [store]);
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
      store([...queueRef.current, change]);
      return { fileId, url: `/api/files/${fileId}` };
    }, [store, userId]);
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
      dropUpload(fileId).catch(() => console.warn("Offline upload cleanup failed"));
    },
    [storeFailed],
  );
  const removeById = useCallback((id: string) => store(queueRef.current.filter((c) => c.id !== id)), [store]);
  // A refused change moves to the failed ones (a page with what depends on it).
  const failById = useCallback((id: string, reason: string) => {
      const index = queueRef.current.findIndex((c) => c.id === id);
      if (index < 0) return;
      const change = queueRef.current[index];
      const next = failChange(queueRef.current, failedRef.current, index, reason, Date.now());
      store(next.queue);
      storeFailed(next.failed);
      const what = change.kind === "page" ? change.title : change.kind === "upload" ? change.name : "";
      notify(
        tr(
          `„${what}“ konnte nicht synchronisiert werden: ${reason} Der Inhalt bleibt auf diesem Gerät.`,
          `“${what}” could not be synced: ${reason} The content stays on this device.`,
        ),
        true,
      );
    }, [store, storeFailed, notify]);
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
        await post(createCommand(change, !!content), key);
        const after = afterCreate(change, !!content);
        if (after) await post(after, `${key.slice(0, 110)}-after`);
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
  const requestCopies = useCallback(() => {
    refreshCopies(staleCopies.current).catch(() => console.warn("Offline copy refresh failed"));
  }, []);
  const flush = useCallback(async () => {
    if (running.current || !queueRef.current.length || !navigator.onLine || sessionEnded())
      return;
    running.current = true;
    setSyncing(true);
    const found: Conflict[] = [];
    // A record that was created stays in the queue, marked `sent`, until
    // the views have the server's rows (onSynced below): otherwise it
    // would leave the view – and its open record, with an editor that
    // still sends its text – for a moment in between.
    const waiting = (c: QueuedChange) => !(c.kind === "create" && c.sent);
    const work = async () => {
        while (queueRef.current.some(waiting)) {
          const index = queueRef.current.findIndex(waiting);
          const change = queueRef.current[index];
          // Made in a page that failed: it fails along, unsent.
          const lost = failedPageOf(change, failedRef.current);
          if (lost) {
            const reason = failedRef.current.find((f) => f.change.kind === "page" && f.change.pageId === lost)?.reason || "";
            const before = failedRef.current.length;
            const next = failChange(queueRef.current, failedRef.current, index, reason, Date.now());
            store(next.queue);
            storeFailed(next.failed.map((f, i) => (i >= before ? { ...f, cause: lost } : f)));
            continue;
          }
          // Changes queued before keys existed: their id is a UUID too.
          const key = change.key || change.id;
          try {
            if (change.kind === "page") await sendPage(change);
            else if (change.kind === "upload") await sendUpload(change);
            else if (change.kind === "create") {
              await post({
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
              }, key);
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
              await post({
                action: "capture.record",
                pageId: change.pageId,
                rowId: change.rowId,
                title: change.title,
                text: change.text,
              }, key);
            else if (change.kind === "delete") {
              await post({
                action: "row.delete",
                pageId: change.pageId,
                rowId: change.rowId,
              }, key).catch((e) => {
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
                if (!(e instanceof HttpFailure) || ![404, 409].includes(e.status))
                  throw e;
                const current = await currentRow(change.pageId, change.rowId, staleCopies.current);
                const merged = mergeChange(change, current);
                if ("conflict" in merged) found.push(merged.conflict);
                else if ("send" in merged)
                  // Another request than the first: a key of its own.
                  await post({
                    action: "row.update",
                    pageId: change.pageId,
                    rowId: change.rowId,
                    version: merged.version,
                    cells: merged.send,
                  }, `${key.slice(0, 120)}-merged`);
              });
            }
          } catch (e) {
            if (offline(e)) break;
            const reason = friendlyError(e);
            // Pages and files are kept with the reason (nothing is lost);
            // a refused record change is discarded as before.
            if (change.kind === "page" || change.kind === "upload") {
              failById(change.id, reason);
              continue;
            }
            notify(tr(`Offline-Änderung verworfen: ${reason}`, `Offline change discarded: ${reason}`));
            if (change.kind === "create") dropStore(rowDocumentStore(userId, change.pageId, change.rowId));
          }
          removeById(change.id);
        }
    };
    await work().finally(async () => {
      running.current = false;
      setSyncing(false);
      if (found.length) storeConflicts((current) => [...current, ...found]);
      const synced = await onSynced().then(
        () => true,
        () => false,
      );
      // The views have the created records now (else: after the next flush).
      if (synced && !queueRef.current.every(waiting)) store(queueRef.current.filter(waiting));
      requestCopies();
    });
  }, [store, storeFailed, storeConflicts, notify, onSynced, sendPage, sendUpload, sendRowDocument, failById, removeById, userId, requestCopies]);
  const requestFlush = useCallback(() => {
    flush().catch(() => console.warn("Offline queue sync failed"));
  }, [flush]);
  useWindowListener("online", requestFlush);
  const retry = useCallback(
    (id: string) => {
      const next = retryFailed(queueRef.current, failedRef.current, id);
      storeFailed(next.failed);
      store(next.queue);
      requestFlush();
    },
    [store, storeFailed, requestFlush],
  );
  useSubscription(() => {
    const timer = setInterval(() => {
      if (queueRef.current.length) requestFlush();
      else requestCopies();
    }, 30000);
    requestFlush();
    return () => {
      clearInterval(timer);
    };
  }, [requestFlush, requestCopies]);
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
