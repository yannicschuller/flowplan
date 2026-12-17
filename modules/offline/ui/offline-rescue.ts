"use client";
// "Export the offline copy" (#795) in the browser and the apps: reads what
// this device keeps – the offline copy (modules/ui/offline-store.ts), the
// waiting changes, the files added offline and the documents kept in
// IndexedDB – and writes it as a ZIP, without asking the server (it may be
// gone). What goes in: modules/offline/offline-rescue-plan.ts.
//
// Where it goes:
// - Chromium (showSaveFilePicker): one file, written as it is produced.
// - Other browsers: Blobs downloaded in parts of at most 500 MB.
// - The iPhone, iPad and Android app (FlowplanApp.saveFile): parts of at
//   most 100 MB, each handed to the app – the bridge carries a part as one
//   base64 string (modules/ui/native-app.ts nativeSaveFile), and the app does
//   not say whether it was saved.
import { z } from "zod";
import { exportName } from "@/modules/shared/export-name";
import { fileOfKey } from "@/modules/shared/offline-keys";
import { nativeApp, nativeSaveFile } from "@/modules/ui/native-app";
import { offlineMarker, offlineSupported, store } from "@/modules/ui/offline-marker";
import { DATA_CACHE, type OfflineCache } from "@/modules/ui/offline-store";
import { downloadBlob } from "@/modules/ui/ui/ui";
import { queueKeys } from "../offline-queue";
import { fileUrl, isFileKey, isStudyKey, pageUrl, rowUrl } from "../offline-plan";
import {
  listOf,
  offlineNotebook,
  parseStoreName,
  planRescue,
  rescueParts,
  rescueReadme,
  rescueRefusal,
  type KeptStore,
  type RescueEntry,
  type RescueRefusal,
  type RescueStoreData,
  type RescueT,
} from "../offline-rescue-plan";
import { RescueZip, type ZipSink } from "../offline-rescue-zip";
import { keptInk, keptUpload, keptUploads } from "./offline-uploads";

declare global {
  interface Window {
    showSaveFilePicker?: (options: { suggestedName?: string; types?: { description?: string; accept: Record<string, string[]> }[] }) => Promise<FileSystemFileHandle>;
  }
}

// The cached answers as far as this file reads them; the rest is parsed in
// modules/offline/offline-rescue-plan.ts.
const listedId = z.object({ id: z.string() }).catch({ id: "" });
const cachedOwner = z.object({
  user: listedId.optional().catch(undefined),
  workspace: listedId.optional().catch(undefined),
  pages: z.array(listedId).catch([]),
});
const cachedRows = z.object({ rows: z.array(listedId).catch([]) }).catch({ rows: [] });

const MB = 1024 * 1024;
export const BROWSER_PART = 500 * MB;
export const APP_PART = 100 * MB;
// Room in every part for its README and index.
const README_ROOM = 256 * 1024;
// The mark the editor sets on a store while it holds changes the server
// has not confirmed (modules/documents/ui/unsent-rescue.ts markUnsent).
const UNSENT = "unsent";
const STORE_WAIT = 10_000;
// A classic ZIP (fflate) counts at most 65,535 entries and 4 GiB of
// offsets: a part stays below both, with room for its README and index.
const ZIP_BYTES = 4 * 1024 * MB - 64 * MB;
export const ZIP_ENTRIES = 65_535 - 2;

export type RescueWay = "picker" | "app" | "download";
// How this device saves the export; null in an app that cannot take a file
// (no action then).
export function rescueWay(): RescueWay | null {
  if (!offlineSupported()) return null;
  const app = nativeApp();
  if (app) return app.saveFile ? "app" : null;
  return typeof window.showSaveFilePicker === "function" ? "picker" : "download";
}
export const rescueFileName = (workspace: string, day: string, part?: number) =>
  `${exportName(workspace || "Flowplan")}-offline-${day}${part ? `-part${part}` : ""}.zip`;

// Chromium: the place to save, asked right away (the click's permission
// ends after a few seconds). null: the person cancelled.
export async function pickRescueFile(name: string): Promise<FileSystemFileHandle | null> {
  try {
    return (await window.showSaveFilePicker?.({ suggestedName: name, types: [{ description: "ZIP", accept: { "application/zip": [".zip"] } }] })) ?? null;
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") return null;
    throw cause;
  }
}

export type RescueProgress = { phase: "pages" | "write"; done: number; total: number };
export type RescueJob = {
  userId: string;
  workspaceId: string;
  way: RescueWay;
  // The interface language (lang of the HTML files).
  lang: string;
  // The file chosen with the picker ("picker").
  handle?: FileSystemFileHandle;
  t: RescueT;
  onProgress: (progress: RescueProgress) => void;
};
export type RescueOutcome =
  | { status: "saved" | "handed" | "downloaded"; parts: number; tooLarge: number }
  | { status: "app-refused"; parts: number; handed: number; tooLarge: number }
  | { status: "refused"; reason: RescueRefusal };

async function json(data: OfflineCache, key: string): Promise<z.JSONType | undefined> {
  try {
    const answer = await data.match(key);
    return answer ? await answer.json() : undefined;
  } catch {
    return undefined;
  }
}
const stored = <T extends z.JSONType>(key: string, fallback: T): z.JSONType => {
  try {
    return JSON.parse(localStorage.getItem(key) || "null") ?? fallback;
  } catch {
    return fallback;
  }
};

// The documents and boards this person keeps in IndexedDB, with their
// content as one Yjs update and whether the editor marked them unsent.
type KeptStores = { stores: RescueStoreData[]; unreadable: KeptStore[]; unknown: boolean };
async function keptStores(userId: string): Promise<KeptStores> {
  if (globalThis.indexedDB === undefined || typeof indexedDB.databases !== "function") return { stores: [], unreadable: [], unknown: true };
  let names: string[];
  try {
    names = (await indexedDB.databases()).map((d) => d.name || "");
  } catch {
    return { stores: [], unreadable: [], unknown: true };
  }
  const found = names.map((name) => parseStoreName(name, userId)).filter((s) => !!s);
  if (!found.length) return { stores: [], unreadable: [], unknown: false };
  const [Y, { IndexeddbPersistence }] = await Promise.all([import("yjs"), import("y-indexeddb")]);
  const stores: RescueStoreData[] = [];
  const unreadable: KeptStore[] = [];
  for (const store of found) {
    const doc = new Y.Doc();
    const persistence = new IndexeddbPersistence(store.name, doc);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let opened = false;
    try {
      // A failed or blocked read never settles whenSynced: it ends after
      // STORE_WAIT and the store is listed as unreadable.
      opened = await Promise.race([
        persistence.whenSynced.then(() => true),
        persistence._db.then(
          () => new Promise<boolean>(() => {}),
          () => false,
        ),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), STORE_WAIT);
        }),
      ]);
      if (!opened) unreadable.push(store);
      else if (doc.store.clients.size) stores.push({ store, bytes: Y.encodeStateAsUpdate(doc), unsent: (await persistence.get(UNSENT)) === 1 });
    } catch {
      console.warn("Offline export could not read a kept document");
      unreadable.push(store);
    } finally {
      clearTimeout(timer);
      // destroy() waits for the open: after a blocked or failed one the
      // export goes on without waiting.
      const cleanup = persistence.destroy().catch(() => console.warn("Offline export document cleanup failed"));
      if (opened) await cleanup;
      doc.destroy();
    }
  }
  return { stores, unreadable, unknown: false };
}

async function entrySize(data: OfflineCache, entry: RescueEntry) {
  if (entry.source.kind !== "file") return entry.size;
  const answer = await data.match(fileUrl(entry.source.fileId)).catch(() => {
    console.warn("Offline export could not read a cached file");
    return undefined;
  });
  if (!answer) return 0;
  const length = Number(answer.headers.get("content-length"));
  if (Number.isFinite(length) && length > 0) {
    await answer.body?.cancel().catch(() => console.warn("Offline export size check left a body open"));
    return length;
  }
  return (await answer.blob()).size;
}
async function entryBytes(data: OfflineCache, entry: RescueEntry): Promise<Uint8Array | null> {
  const { source } = entry;
  if (source.kind === "text") return new TextEncoder().encode(source.text);
  if (source.kind === "bytes") return source.bytes;
  try {
    if (source.kind === "upload") {
      const kept = await keptUpload(source.fileId);
      return kept ? new Uint8Array(await kept.blob.arrayBuffer()) : null;
    }
    const answer = await data.match(fileUrl(source.fileId));
    return answer?.ok ? new Uint8Array(await answer.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

export async function exportOfflineCopy(job: RescueJob): Promise<RescueOutcome> {
  const { userId, workspaceId, way, lang, t, onProgress } = job;
  const marker = await offlineMarker();
  const data = await store().open(DATA_CACHE);
  const bootstrap = (await json(data, `/api/bootstrap?workspace=${workspaceId}`)) ?? null;
  const boot = cachedOwner.safeParse(bootstrap).data;
  const refusal = rescueRefusal({
    markerUser: marker?.user ?? null,
    markerWorkspace: marker?.workspace ?? null,
    userId,
    workspaceId,
    bootUser: boot?.user?.id || null,
    bootWorkspace: boot?.workspace?.id || null,
  });
  if (refusal) return { status: "refused", reason: refusal };

  // The cached answers, from the page tree.
  const ids = (boot?.pages || []).map((p) => p.id.toLowerCase()).filter(Boolean);
  const pages = new Map<string, z.JSONType>();
  const rows = new Map<string, z.JSONType>();
  for (const [i, pageId] of ids.entries()) {
    // As the app finds it offline (public/sw.js appRows): the full answer
    // of the offline copy first, then the app's kept answer of a database.
    const answer = (await json(data, pageUrl(pageId))) ?? (await json(data, `${pageUrl(pageId)}?rows=slim`));
    if (answer !== undefined) {
      pages.set(pageId, answer);
      for (const row of cachedRows.parse(answer).rows) {
        const rowId = row.id.toLowerCase();
        if (!rowId) continue;
        const doc = await json(data, rowUrl(pageId, rowId));
        if (doc !== undefined) rows.set(`${pageId}/${rowId}`, doc);
      }
    }
    onProgress({ phase: "pages", done: i + 1, total: ids.length });
  }
  const keys = await data.keys();
  const cachedFiles = new Set(keys.filter(isFileKey).map((k) => fileOfKey(k) ?? "").filter(Boolean));

  // This person's waiting work on this device.
  const lists = queueKeys(userId);
  const queue = stored(lists.queue, []);
  const uploads = (await keptUploads(userId)).map((u) => ({ fileId: u.fileId, name: u.name, size: u.blob.size }));
  const { stores, unreadable: unreadableStores, unknown } = await keptStores(userId);
  const failed = stored(lists.failed, []);
  const ink = new Map<string, string>();
  for (const item of [...listOf(queue), ...listOf(failed)]) {
    const notebook = offlineNotebook(item);
    if (!notebook) continue;
    const sheets = keptInk(notebook.pageId);
    if (Object.keys(sheets).length) ink.set(notebook.pageId, JSON.stringify(sheets));
  }

  const plan = planRescue({
    userId,
    workspaceId,
    bootstrap,
    pages,
    rows,
    cachedFiles,
    study: keys.some(isStudyKey),
    queue,
    failed,
    conflicts: stored(lists.conflicts, []),
    uploads,
    stores,
    ink,
    storesUnknown: unknown,
    unreadableStores,
    lang,
    t,
  });
  const entries: RescueEntry[] = [];
  for (const entry of plan.entries) entries.push({ ...entry, size: await entrySize(data, entry) });
  const index = new TextEncoder().encode(plan.index);
  const reserve = index.length + README_ROOM;
  const limit = way === "app" ? APP_PART : way === "download" ? BROWSER_PART : ZIP_BYTES;
  let { parts, tooLarge } = rescueParts(entries, limit, reserve, ZIP_ENTRIES);
  // More than one ZIP holds: part 1 goes to the chosen file, the rest is
  // downloaded in parts of at most BROWSER_PART.
  if (way === "picker" && parts.length > 1) {
    const rest = rescueParts(parts.slice(1).flat(), BROWSER_PART, reserve, ZIP_ENTRIES);
    parts = [parts[0], ...rest.parts.filter((part) => part.length)];
    tooLarge = [...tooLarge, ...rest.tooLarge];
  }

  const deviceTime = `${new Date().toISOString()} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`;
  const day = new Date().toISOString().slice(0, 10);
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  let done = 0;
  const writePart = async (part: RescueEntry[], number: number, sink: ZipSink) => {
    const zip = new RescueZip(sink);
    const unreadable: string[] = [];
    for (const entry of part) {
      const bytes = await entryBytes(data, entry);
      if (bytes) await zip.add(entry.path, bytes, entry.compress);
      else unreadable.push(entry.path);
      onProgress({ phase: "write", done: ++done, total });
    }
    await zip.add("index.html", index, true);
    const readme = rescueReadme(plan.report, { deviceTime, appVersion: marker?.app?.version ?? "", part: number, parts: parts.length, tooLarge, unreadable }, t);
    await zip.add("README.txt", new TextEncoder().encode(readme), true);
    await zip.end();
  };

  if (way === "picker") {
    if (!job.handle) throw new Error("No file chosen for the offline export");
    const writable = await job.handle.createWritable();
    try {
      await writePart(parts[0], 1, (chunk) => writable.write(new Uint8Array(chunk)));
      await writable.close();
    } catch (cause) {
      await writable.abort().catch(() => console.warn("Offline export file could not be discarded"));
      throw cause;
    }
    if (parts.length === 1) return { status: "saved", parts: 1, tooLarge: tooLarge.length };
  }
  for (const [i, part] of parts.entries()) {
    if (way === "picker" && i === 0) continue;
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    await writePart(part, i + 1, async (chunk) => {
      chunks.push(new Uint8Array(chunk));
    });
    const blob = new Blob(chunks, { type: "application/zip" });
    const name = rescueFileName(plan.report.workspace, day, parts.length > 1 ? i + 1 : undefined);
    if (way !== "app") downloadBlob(name, blob);
    // The app went away meanwhile: what was handed is said.
    else if (!(await nativeSaveFile(name, blob))) return { status: "app-refused", parts: parts.length, handed: i, tooLarge: tooLarge.length };
  }
  return { status: way === "app" ? "handed" : way === "picker" ? "saved" : "downloaded", parts: parts.length, tooLarge: tooLarge.length };
}
