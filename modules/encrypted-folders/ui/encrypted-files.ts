"use client";
// The files of encrypted folders on this device (#1662): their names, content
// and pictures decrypted with the keys of the open space
// (modules/auth/ui/e2ee-store.ts), and everything that sends or fetches several
// files as one job with its progress (modules/encrypted-folders/ui/encrypted-transfers.tsx):
// uploading, moving to and from other spaces, a ZIP. What leaves the device
// for an encrypted space is ciphertext (modules/auth/e2ee.ts).
import { useSyncExternalStore } from "react";
import { z } from "zod";
import { api, ApiError } from "@/modules/ui/ui/ui";
import { encryptTitle, openSpace, spaceKey, stayUnlocked } from "@/modules/auth/ui/e2ee-store";
import * as e2ee from "@/modules/auth/e2ee";
import type { EncryptedFolderListing } from "@/modules/encrypted-folders/e2ee-folders";
import { drawable, secretKind, secretMime, SECRET_FILE_MAX, SECRET_ZIP_MAX, type SecretFile } from "@/modules/encrypted-folders/encrypted-folder";
import { sanitizeFileName } from "@/modules/shared/file-name";
import { fileTransfer, OriginalLeft } from "@/modules/files/file-transfer";
import { folderChanged, SECRET_TRANSFER_EVENT, type Transfer } from "@/modules/folders/folder-client";
import { freeFileName } from "@/modules/folders/folder-names";
import { folderKey, zipNames } from "@/modules/folders/folder-paths";
import { idempotencyHeaders } from "@/modules/platform/idempotency-key";
import { tr as t } from "@/modules/i18n/locale-tag";
import { serverMessage } from "@/modules/i18n/server-message";
import { errorMessage } from "@/modules/platform/error-message";
import type { TreeFile } from "@/modules/folders/tree-files";
import { ensureReadable } from "@/modules/ui/unreadable-file";
import { sendWithProgress } from "@/modules/ui/upload-progress";

type Bytes = Uint8Array<ArrayBuffer>;
const keysOf = (spaceId: string) => (version: number) => spaceKey(spaceId, version);
const noConnection = () => t("Keine Verbindung.", "No connection.");
const noKey = () => new Error(t("Dir fehlt der Schlüssel dieses Bereichs.", "You do not have the key of this space."));
export const tooLargeText = () => t("Maximal 50 MB pro Datei.", "At most 50 MB per file.");

async function openKeys(spaceId: string) {
  if (!(await openSpace(spaceId))) throw noKey();
}
// Written with the space's current key. When the server says it was renewed
// meanwhile (someone left the space), once more with the new one.
async function withKey<T>(spaceId: string, run: (key: e2ee.SpaceKey) => Promise<T>): Promise<T> {
  await openKeys(spaceId);
  const key = spaceKey(spaceId);
  if (!key) throw noKey();
  try {
    return await run(key);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
    await openSpace(spaceId, true);
    const next = spaceKey(spaceId);
    if (!next || next.version === key.version) throw error;
    return await run(next);
  }
}

// ---- Reading ----

export type SecretListing = Omit<EncryptedFolderListing, "files"> & { files: SecretFile[] };
export async function loadSecretFolder(folderId: string, spaceId: string, signal?: AbortSignal): Promise<SecretListing> {
  await openKeys(spaceId);
  const listing = await api<EncryptedFolderListing>(`/api/e2ee/pages/${folderId}/folder`, undefined, {}, signal);
  const files = await Promise.all(
    listing.files.map(async ({ cipher, ...file }): Promise<SecretFile> => {
      try {
        const meta = await e2ee.decryptFileMeta(keysOf(spaceId), spaceId, file.id, cipher);
        const name = sanitizeFileName(String(meta.name));
        return { ...file, name, mime: secretMime(name, String(meta.mime || "")), size: Number(meta.size) || 0, kind: secretKind(name, String(meta.mime || "")) };
      } catch {
        return { ...file, name: t("Nicht lesbar", "Not readable"), mime: "", kind: "other", broken: true };
      }
    }),
  );
  return { ...listing, files };
}
export async function readSecretFile(spaceId: string, fileId: string, options: { versionId?: string | null; signal?: AbortSignal } = {}): Promise<Bytes> {
  await openKeys(spaceId);
  const answer = await fetch(`/api/files/${fileId}${options.versionId ? `?fileVersion=${options.versionId}` : ""}`, { cache: "no-store", signal: options.signal });
  if (!answer.ok) throw new ApiError(answer.status === 404 ? t("Die Datei gibt es nicht mehr.", "The file no longer exists.") : t("Die Datei konnte nicht geladen werden.", "The file could not be loaded."), answer.status);
  try {
    return await e2ee.decryptFolderFile(keysOf(spaceId), spaceId, fileId, new Uint8Array(await answer.arrayBuffer()));
  } catch {
    throw new Error(t("Die Datei lässt sich mit deinen Schlüsseln nicht öffnen.", "The file can't be opened with your keys."));
  }
}
// Never opened as a page of its own: an HTML file or an SVG would run as
// Flowplan. Saved under its name, whatever is in it.
export function saveBlob(blob: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name || "file";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
}

// ---- Pictures ----

const THUMB_WIDTH = 360;
// As text at most 60,000 characters on the server (modules/encrypted-folders/e2ee-folders.ts).
const THUMB_BYTES = 40_000;
async function drawThumb(bytes: Bytes, mime: string): Promise<Bytes | null> {
  const canvas = document.createElement("canvas");
  if (mime === "application/pdf") {
    const { loadPdfFile, renderPage } = await import("@/modules/ui/ui/pdf-loader");
    const doc = await loadPdfFile(new Blob([bytes]));
    try {
      await renderPage(doc, 1, canvas, THUMB_WIDTH, 1);
    } finally {
      doc.loadingTask?.destroy().catch(console.error);
    }
  } else if (drawable(mime)) {
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      const width = image.naturalWidth || THUMB_WIDTH,
        height = image.naturalHeight || THUMB_WIDTH;
      const scale = Math.min(1, THUMB_WIDTH / Math.max(width, height));
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    } finally {
      URL.revokeObjectURL(url);
    }
  } else return null;
  // Browsers that cannot write WebP write PNG: small enough or not kept.
  for (const quality of [0.8, 0.6, 0.35]) {
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/webp", quality));
    if (blob && blob.size <= THUMB_BYTES) return new Uint8Array(await blob.arrayBuffer());
  }
  return null;
}
// Drawn once by whoever uploads it, kept encrypted beside the file. A picture
// that cannot be drawn is no reason to refuse the file.
async function storeThumb(spaceId: string, folderId: string, fileId: string, version: number, bytes: Bytes, mime: string) {
  try {
    const picture = await drawThumb(bytes, mime);
    if (picture) await withKey(spaceId, async (key) => api("/api/command", { action: "e2ee.file.meta", pageId: folderId, fileId, version, thumb: await e2ee.encryptThumb(key, spaceId, fileId, picture) }));
  } catch {}
}
// Pictures shown in this tab, by file and version; forgotten when it locks.
const pictures = new Map<string, string>();
if (typeof window !== "undefined")
  window.addEventListener("flowplan:e2ee-locked", () => {
    for (const url of pictures.values()) URL.revokeObjectURL(url);
    pictures.clear();
  });
const pictureKey = (file: Pick<SecretFile, "id" | "version">) => `${file.id}:${file.version}`;
export const pictureOf = (file: Pick<SecretFile, "id" | "version">) => pictures.get(pictureKey(file));
export async function loadPictures(folderId: string, spaceId: string, files: readonly SecretFile[], signal: AbortSignal, onLoaded: () => void) {
  const missing = files.filter((f) => f.thumb && !pictures.has(pictureKey(f)));
  for (let i = 0; i < missing.length && !signal.aborted; i += 60) {
    const group = missing.slice(i, i + 60);
    const { thumbs } = await api<{ thumbs: Record<string, string> }>(`/api/e2ee/pages/${folderId}/thumbs?ids=${group.map((f) => f.id).join(",")}`, undefined, {}, signal);
    for (const file of group) {
      if (!thumbs[file.id]) continue;
      try {
        const bytes = await e2ee.decryptThumb(keysOf(spaceId), spaceId, file.id, thumbs[file.id]);
        if (signal.aborted) return;
        pictures.set(pictureKey(file), URL.createObjectURL(new Blob([bytes])));
      } catch {}
    }
    onLoaded();
  }
}

// ---- Writing ----

type Report = (share: number) => void;
const storedSchema = z.object({ id: z.string(), version: z.number().optional() });
type Stored = z.infer<typeof storedSchema>;
// `size`: of what is sent, for the progress.
async function send(form: FormData, size: number, signal?: AbortSignal, onShare?: Report): Promise<Stored> {
  signal?.throwIfAborted();
  let status = 0;
  const request = sendWithProgress("/api/upload", form, { headers: idempotencyHeaders(), size, onStatus: (now) => (status = now), onProgress: ({ loaded, total }) => onShare?.(total ? loaded / total : 0) });
  const stop = () => request.cancel();
  signal?.addEventListener("abort", stop);
  try {
    return storedSchema.parse(await request.done);
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof TypeError) throw new Error(noConnection());
    throw status && error instanceof Error ? new ApiError(error.message, status) : error;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
}
const sealedForm = (sealed: Bytes, fields: Record<string, string>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  form.set("purpose", fields.purpose ?? "e2ee");
  form.set("file", new Blob([sealed], { type: "application/octet-stream" }), "encrypted.bin");
  return form;
};
const checkSize = (size: number) => {
  if (size > SECRET_FILE_MAX) throw new Error(tooLargeText());
};
// `fileId`: chosen by the caller and the same when it is sent again, so the
// server recognises a file that arrived although its answer was lost.
async function putSecretFile(spaceId: string, folderId: string, fileId: string, file: { name: string; mime: string; bytes: Bytes }, signal?: AbortSignal, onShare?: Report) {
  checkSize(file.bytes.length);
  const mime = secretMime(file.name, file.mime);
  const stored = await withKey(spaceId, async (key) => {
    const sealed = await e2ee.encryptFolderFile(key, spaceId, fileId, file.bytes);
    const cipher = await e2ee.encryptFileMeta(key, spaceId, fileId, { name: file.name, mime, size: file.bytes.length });
    return await send(sealedForm(sealed, { pageId: folderId, fileId, cipher }), sealed.length, signal, onShare);
  });
  await storeThumb(spaceId, folderId, stored.id, 1, file.bytes, mime);
  return stored.id;
}
export async function putSecretVersion(spaceId: string, folderId: string, file: Pick<SecretFile, "id" | "name" | "version">, chosen: File, signal?: AbortSignal, onShare?: Report) {
  checkSize(chosen.size);
  await ensureReadable(chosen);
  const bytes = new Uint8Array(await chosen.arrayBuffer());
  const mime = secretMime(file.name, chosen.type);
  const stored = await withKey(spaceId, async (key) => {
    const sealed = await e2ee.encryptFolderFile(key, spaceId, file.id, bytes);
    const cipher = await e2ee.encryptFileMeta(key, spaceId, file.id, { name: file.name, mime, size: bytes.length });
    return await send(sealedForm(sealed, { purpose: "version", fileId: file.id, expectedVersion: String(file.version), cipher }), sealed.length, signal, onShare);
  });
  await storeThumb(spaceId, folderId, file.id, stored.version ?? file.version + 1, bytes, mime);
}
// The version's own name and type; the file keeps the name it has now.
export async function versionMeta(spaceId: string, fileId: string, cipher: string) {
  return await e2ee.decryptFileMeta(keysOf(spaceId), spaceId, fileId, cipher);
}
// The name of a file in the trash; null while this tab is locked or without its key.
export async function trashedName(spaceId: string, fileId: string, cipher: string) {
  try {
    if (!(await openSpace(spaceId))) return null;
    const { name, mime } = await versionMeta(spaceId, fileId, cipher);
    return { name, mime };
  } catch {
    return null;
  }
}
export async function restoreSecretVersion(spaceId: string, folderId: string, file: Pick<SecretFile, "id" | "name">, version: { id: string; cipher: string }, expectedVersion: number) {
  const meta = await versionMeta(spaceId, file.id, version.cipher);
  const bytes = await readSecretFile(spaceId, file.id, { versionId: version.id });
  const mime = secretMime(file.name, meta.mime);
  const answer = await withKey(spaceId, async (key) =>
    api<{ version: number }>(`/api/files/${file.id}/versions/${version.id}/restore`, { expectedVersion, cipher: await e2ee.encryptFileMeta(key, spaceId, file.id, { name: file.name, mime, size: bytes.length }) }),
  );
  await storeThumb(spaceId, folderId, file.id, answer.version, bytes, mime);
}
export async function renameSecretFile(spaceId: string, folderId: string, file: SecretFile, name: string) {
  await withKey(spaceId, async (key) => api("/api/command", { action: "e2ee.file.meta", pageId: folderId, fileId: file.id, cipher: await e2ee.encryptFileMeta(key, spaceId, file.id, { name, mime: file.mime, size: file.size }) }));
}

// ---- Jobs ----

export type SecretJob = {
  id: number;
  label: string;
  state: "running" | "done" | "cancelled";
  total: number;
  done: number;
  // 0 to 1, of all files.
  share: number;
  current: string;
  // `arrived`: only its original was left where it was.
  failed: { name: string; error: string; arrived: boolean }[];
  finished: string;
};
type Item = { name: string; size: number; run: (signal: AbortSignal, onShare: Report) => Promise<void> };
let jobs: SecretJob[] = [];
const aborts = new Map<number, AbortController>();
const retries = new Map<number, () => void>();
const listeners = new Set<() => void>();
let serial = 0;
const NONE: SecretJob[] = [];
const change = (id: number, patch: Partial<SecretJob>) => {
  jobs = jobs.map((job) => (job.id === id ? { ...job, ...patch } : job));
  for (const listener of listeners) listener();
};
export const useSecretJobs = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => jobs,
    () => NONE,
  );
export const cancelJob = (id: number) => aborts.get(id)?.abort();
export const retryJob = (id: number) => retries.get(id)?.();
export function closeJob(id: number) {
  aborts.delete(id);
  retries.delete(id);
  jobs = jobs.filter((job) => job.id !== id);
  for (const listener of listeners) listener();
}
const AT_ONCE = 3;
const errorText = (cause: unknown) => ((cause instanceof OriginalLeft ? cause.cause : cause) instanceof TypeError ? noConnection() : serverMessage(errorMessage(cause)) || t("Das hat nicht geklappt.", "That didn't work."));

// `prepare` finds out what there is to do; `after` runs once everything has
// arrived. The space stays unlocked while a job runs.
function startJob(label: string, prepare: (signal: AbortSignal) => Promise<Item[]>, { finished, after }: { finished: (done: number, failed: boolean) => string; after?: () => Promise<void> | void }) {
  const id = ++serial;
  jobs = [...jobs, { id, label, state: "running", total: 0, done: 0, share: 0, current: "", failed: [], finished: "" }];
  window.dispatchEvent(new Event(SECRET_TRANSFER_EVENT));
  let done = 0;
  const work = async (find: (signal: AbortSignal) => Promise<Item[]>) => {
    const controller = new AbortController();
    const { signal } = controller;
    aborts.set(id, controller);
    const release = stayUnlocked();
    const failed: { item: Item | null; name: string; error: string; arrived: boolean }[] = [];
    let items: Item[] = [];
    change(id, { state: "running", failed: [], current: "" });
    try {
      items = await find(signal);
      const bytes = items.reduce((sum, item) => sum + item.size + 1, 0);
      const shares = new Map<Item, number>();
      const show = () => change(id, { share: bytes ? [...shares].reduce((sum, [item, share]) => sum + (item.size + 1) * share, 0) / bytes : 1 });
      change(id, { total: items.length + done, done });
      const queue = [...items];
      const worker = async () => {
        for (let item = queue.shift(); item && !signal.aborted; item = queue.shift()) {
          const mine = item;
          change(id, { current: mine.name });
          try {
            await mine.run(signal, (share) => {
              shares.set(mine, Math.min(1, share));
              show();
            });
            done++;
          } catch (error) {
            if (signal.aborted) return;
            failed.push({ item: mine, name: mine.name, error: errorText(error), arrived: error instanceof OriginalLeft });
          }
          shares.set(mine, 1);
          change(id, { done });
          show();
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, worker));
      if (!signal.aborted && !failed.length) await after?.();
    } catch (error) {
      if (!signal.aborted) failed.push({ item: null, name: label, error: errorText(error), arrived: false });
    } finally {
      release();
    }
    const again = failed.flatMap((f) => (f.item ? [f.item] : []));
    retries.set(id, () => {
      work(failed.some((f) => !f.item) && !again.length ? find : async () => again).catch(console.error);
    });
    change(id, { state: signal.aborted ? "cancelled" : "done", current: "", failed: failed.map(({ name, error, arrived }) => ({ name, error, arrived })), finished: finished(done, failed.length > 0) });
  };
  work(prepare).catch(console.error);
  return id;
}

const filesText = (n: number) => (n === 1 ? t("1 Datei", "1 file") : t(`${n} Dateien`, `${n} files`));

// Free names in a folder, for several files on their way at once.
async function namesIn(folderId: string, spaceId: string) {
  const taken = new Set((await loadSecretFolder(folderId, spaceId)).files.map((f) => f.name.toLowerCase()));
  return async (wanted: string) => {
    const name = await freeFileName(sanitizeFileName(wanted), (n) => taken.has(n.toLowerCase()));
    taken.add(name.toLowerCase());
    return name;
  };
}

// ---- Uploading ----

export type FolderNode = { id: string; parent_id: string | null; space_id: string; title: string; kind: string };
// A folder in an encrypted space, its title encrypted where the space says so.
async function makeFolder(workspaceId: string, spaceId: string, parentId: string | null, title: string, encryptTitles: boolean) {
  const made = await api<{ id: string }>("/api/command", { action: "page.create", workspaceId, spaceId, parentId, kind: "folder", title: encryptTitles ? e2ee.ENCRYPTED_TITLE : title });
  if (encryptTitles) await api("/api/command", { action: "e2ee.title", pageId: made.id, cipher: await encryptTitle(spaceId, made.id, title) });
  return made.id;
}
// Files, or whole folders with everything in them (`tree`), into a folder or
// – folders only – the top of the space.
export function uploadSecretFiles({
  workspaceId,
  spaceId,
  folderId,
  encryptTitles,
  pages,
  read,
}: {
  workspaceId: string;
  spaceId: string;
  folderId: string | null;
  encryptTitles: boolean;
  pages: readonly FolderNode[];
  read: (signal: AbortSignal) => Promise<{ folders: string[]; files: TreeFile[] }>;
}) {
  startJob(
    t("Verschlüsselt hochladen", "Uploading encrypted"),
    async (signal) => {
      await openKeys(spaceId);
      const { folders, files } = await read(signal);
      const ids = new Map<string, string | null>([["", folderId]]);
      for (const path of folders) {
        signal.throwIfAborted();
        const at = path.lastIndexOf("/"),
          parent = ids.get(path.slice(0, Math.max(0, at))) ?? null,
          name = path.slice(at + 1);
        // One of that name that is there already takes the files.
        const there = pages.find((p) => p.kind === "folder" && p.space_id === spaceId && p.parent_id === parent && folderKey(p.title) === folderKey(name));
        ids.set(path, there?.id ?? (await makeFolder(workspaceId, spaceId, parent, name, encryptTitles)));
      }
      if (folders.length) window.dispatchEvent(new Event("flowplan:pages-changed"));
      const naming = new Map<string, Promise<(name: string) => Promise<string>>>();
      const namesOf = (id: string) => {
        if (!naming.has(id)) naming.set(id, namesIn(id, spaceId));
        return naming.get(id)!;
      };
      return files.flatMap((file): Item[] => {
        const target = ids.get(file.path);
        if (!target) return [];
        const id = crypto.randomUUID();
        let name: string | null = null;
        return [
          {
            name: file.path ? `${file.path}/${file.name}` : file.name,
            size: file.size ?? 0,
            run: async (stop, onShare) => {
              if (file.size !== null) checkSize(file.size);
              const chosen = await file.load();
              checkSize(chosen.size);
              await ensureReadable(chosen);
              const bytes = new Uint8Array(await chosen.arrayBuffer());
              name ??= await (await namesOf(target))(file.name);
              await putSecretFile(spaceId, target, id, { name, mime: file.type, bytes }, stop, onShare);
              folderChanged(target);
            },
          },
        ];
      });
    },
    { finished: (n) => t(`${filesText(n)} verschlüsselt hochgeladen`, `${filesText(n)} uploaded encrypted`) },
  );
}
export const asTreeFiles = (files: readonly File[]): TreeFile[] => files.map((file) => ({ path: "", name: file.name, size: file.size, type: file.type, load: async () => file }));
export function uploadSecretVersion(spaceId: string, folderId: string, file: Pick<SecretFile, "id" | "name" | "version">, chosen: File, onDone?: () => void) {
  startJob(t("Neue Version verschlüsselt hochladen", "Uploading a new encrypted version"), async () => [{ name: file.name, size: chosen.size, run: (signal, onShare) => putSecretVersion(spaceId, folderId, file, chosen, signal, onShare) }], {
    finished: () => t(`Neue Version von „${file.name}“ hochgeladen`, `New version of “${file.name}” uploaded`),
    after: () => {
      folderChanged(folderId);
      onDone?.();
    },
  });
}

// ---- Between spaces ----

// Files into another folder where one side is encrypted, or a copy within
// an encrypted space: read here (decrypted, if need be), sent anew (encrypted,
// if need be). A move puts the original into the trash once its copy has
// arrived; `purge` deletes it for good.
export function transferFiles({ mode, files, from, to, title, purge }: Transfer) {
  startJob(
    to.encrypted ? t("Dateien verschlüsseln", "Encrypting files") : t("Dateien entschlüsseln", "Decrypting files"),
    async () => {
      if (to.encrypted) await openKeys(to.spaceId);
      const sources = from.encrypted ? new Map((await loadSecretFolder(from.folderId!, from.spaceId)).files.map((f) => [f.id, f])) : null;
      const free = to.encrypted ? await namesIn(to.folderId, to.spaceId) : null;
      return files.map((file): Item => {
        const known = sources?.get(file.id);
        const wanted = known?.name ?? file.name;
        let name: string | null = null;
        // One object each: a command sent again keeps its key.
        const trash = { action: "file.delete", fileIds: [file.id] },
          forGood = { action: "file.purge", fileId: file.id };
        const run = fileTransfer<{ bytes: Bytes; mime: string }>({
          read: async (signal) => {
            if (from.encrypted) {
              if (!known || known.broken) throw new Error(t("Die Datei lässt sich mit deinen Schlüsseln nicht öffnen.", "The file can't be opened with your keys."));
              return { bytes: await readSecretFile(from.spaceId, file.id, { signal }), mime: known.mime };
            }
            const answer = await fetch(`/api/files/${file.id}`, { cache: "no-store", signal });
            if (!answer.ok) throw new Error(t("Die Datei konnte nicht geladen werden.", "The file could not be loaded."));
            if (Number(answer.headers.get("Content-Length")) > SECRET_FILE_MAX) {
              answer.body?.cancel().catch(console.error);
              throw new Error(tooLargeText());
            }
            return { bytes: new Uint8Array(await answer.arrayBuffer()), mime: answer.headers.get("Content-Type") || "" };
          },
          send: async ({ bytes, mime }, id, signal, onShare) => {
            if (free) {
              name ??= await free(wanted);
              await putSecretFile(to.spaceId, to.folderId, id, { name, mime, bytes }, signal, onShare);
            } else {
              const form = new FormData();
              form.set("pageId", to.folderId);
              form.set("fileId", id);
              form.set("file", new File([bytes], wanted, { type: mime || "application/octet-stream" }), wanted);
              await send(form, bytes.length, signal, onShare);
            }
            folderChanged(to.folderId);
          },
          after:
            mode === "copy"
              ? []
              : [
                  async () => {
                    await api("/api/command", trash);
                    if (from.folderId) folderChanged(from.folderId);
                  },
                  ...(purge ? [() => api("/api/command", forGood)] : []),
                ],
        });
        return { name: file.name, size: known?.size ?? 0, run };
      });
    },
    { finished: (n) => (mode === "copy" ? t(`${filesText(n)} nach „${title}“ kopiert`, `${filesText(n)} copied to “${title}”`) : t(`${filesText(n)} nach „${title}“ verschoben`, `${filesText(n)} moved to “${title}”`)) },
  );
}

// ---- ZIP ----

// A folder with its subfolders, or files chosen in it, decrypted and packed
// here: the server could only pack ciphertext.
export function zipSecretFolder({ folderId, spaceId, title, pages, only }: { folderId: string; spaceId: string; title: string; pages: readonly FolderNode[]; only?: readonly SecretFile[] }) {
  const packed: { name: string; data: Bytes }[] = [];
  startJob(
    t("ZIP erstellen", "Creating the ZIP"),
    async (signal) => {
      packed.length = 0;
      const found: { path: string; file: SecretFile }[] = [];
      const walk = async (id: string, path: string, files: readonly SecretFile[] | null, seen: ReadonlySet<string>) => {
        signal.throwIfAborted();
        const free = zipNames();
        const below = files ? [] : pages.filter((p) => p.parent_id === id && p.kind === "folder" && !seen.has(p.id));
        const names = below.map((p) => free(p.title, t("Ordner", "Folder")));
        for (const file of files ?? (await loadSecretFolder(id, spaceId, signal)).files) found.push({ path: path + free(file.name, t("Datei", "File")), file });
        for (const [i, page] of below.entries()) await walk(page.id, `${path}${names[i]}/`, null, new Set([...seen, page.id]));
      };
      await walk(folderId, "", only ?? null, new Set([folderId]));
      if (!found.length) throw new Error(t("Hier gibt es keine Dateien zum Herunterladen.", "There are no files to download here."));
      if (found.reduce((sum, { file }) => sum + file.size, 0) > SECRET_ZIP_MAX)
        throw new Error(t("Das ist zu viel für einen Download: Aus verschlüsselten Ordnern gehen höchstens 500 MB auf einmal. Lade einzelne Unterordner herunter.", "That is too much for one download: at most 500 MB at a time from encrypted folders. Download single subfolders."));
      return found.map(({ path, file }) => ({
        name: path,
        size: file.size,
        run: async (stop, onShare) => {
          packed.push({ name: path, data: await readSecretFile(spaceId, file.id, { signal: stop }) });
          onShare(1);
        },
      }));
    },
    {
      finished: (_, failed) => (failed ? t("Das ZIP wurde nicht erstellt", "The ZIP was not created") : t("Das ZIP ist fertig", "The ZIP is ready")),
      after: async () => {
        const [{ storedZipParts }, { zipSafeName }] = await Promise.all([import("@/modules/shared/stored-zip"), import("@/modules/folders/folder-paths")]);
        packed.sort((a, b) => a.name.localeCompare(b.name));
        // As they are, not copied once more.
        const parts = storedZipParts(packed, { paths: true }).map((part) => (part.buffer instanceof ArrayBuffer && part.byteLength === part.buffer.byteLength ? part.buffer : part.slice()));
        saveBlob(new Blob(parts, { type: "application/zip" }), `${zipSafeName(title, t("Ordner", "Folder"))}.zip`);
        packed.length = 0;
      },
    },
  );
}
