// Folders as a network drive (#1663): WebDAV, class 1 and 2 (RFC 4918), at
// /api/webdav/ – for Finder, the Windows Explorer, davfs2 and GNOME, rclone
// and whatever else speaks it. What it shows is in modules/webdav/webdav-tree.ts, who
// may come in in modules/webdav/webdav-passwords.ts, locks in modules/webdav/webdav-locks.ts.
//
// Nothing is changed here by itself: every change goes through the function
// the app uses for it (acceptUpload, moveFiles, renameFile, trashFiles,
// createTree, page.move …) with its rights, limits, checks and names. So
//   - PUT over a file is a new version of it, and so is a MOVE or COPY onto
//     one: the way most programs save. The saves under one lock are one version;
//   - DELETE is the trash, never the end of something;
//   - a refusal says why, in the person's language, where clients show it.
//
// How a request gets here: modules/webdav/webdav-install.ts and app/api/webdav. Bodies
// of files are streamed to disk, all others are small and limited.
//
// Known peculiarities, answered here on purpose:
//   - Explorer sends an empty PUT, then LOCK, then the content, and sets
//     times with PROPPATCH: the empty content is replaced, the times are
//     acknowledged and not kept.
//   - Finder sends without a Content-Length and puts "._" files beside
//     everything (modules/webdav/webdav-scratch.ts).
//   - Word and others move the original aside first (modules/webdav/webdav-aside.ts).
//   - A name that could not be kept as it is (a backslash, too long) is
//     refused: programs that compare both sides would copy it again and
//     again, or delete what they do not recognise.
import { copyFile, link, open, writeFile } from "node:fs/promises";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { z } from "zod";
import { appUrl } from "@/modules/platform/app-url";
import { registeredCommandRunner } from "@/modules/platform/command-runner";
import { errorText } from "@/modules/platform/error-message";
import { HttpError } from "@/modules/platform/http-error";
import { withContentLocale } from "@/modules/platform/content-locale";
import { all, id, one, run, transaction } from "@/modules/platform/db";
import { sanitizeDriveName } from "@/modules/shared/file-name";
import { fileResponse } from "@/modules/files/file-response";
import { extensionOf } from "@/modules/files/file-kinds";
import { fileKey, folderLockKey, officeLocked } from "@/modules/files/file-locks";
import { NAME_TAKEN, renameFile } from "@/modules/databases/file-rename-server";
import { purgeTrashedFile, trashFiles } from "@/modules/files/file-trash";
import { replaceFileContent } from "@/modules/file-versions/file-versions";
import { copyFiles, moveFiles } from "@/modules/folders/folders";
import { cleanFolderName, TREE_LIMITS } from "@/modules/folders/folder-paths";
import { createTree, treeLimits } from "@/modules/folders/folder-tree";
import { localizedMessage } from "@/modules/i18n/i18n-errors";
import { FILES_BULK_MAX } from "@/modules/shared/bulk-limits";
import { readOnlyRefusal } from "@/modules/instance/instance-read-only";
import { discardBody, HEAD_BYTES, incomingDir, receiveBody } from "@/modules/files/multipart-stream";
import { decodeHeaderText } from "@/modules/auth/proxy-auth-config";
import { withReadMemo } from "@/modules/platform/read-memo";
import { serverError } from "@/modules/platform/request-context";
import { contentSource, uploadsDir } from "@/modules/platform/storage";
import type { Identity } from "@/modules/shared/types";
import { acceptUpload, checkUploadStart, uploadTooLarge } from "@/modules/databases/upload-request";
import { uploadMime } from "@/modules/files/upload-safety";
import { userLocale } from "@/modules/platform/user-locale";
import { maxUploadMbFor } from "@/modules/admin/user-limits";
import { asideContent, asideNamed, asidesIn, endAside, isAsideName, setAside, type Aside } from "./webdav-aside";
import { WEBDAV_METHOD_HEADER } from "./webdav-install";
import {
  dropLock,
  dropLocksOf,
  lockSeconds,
  locksOn,
  locksOver,
  lockTokens,
  lockWithToken,
  parseIf,
  renewLock,
  scratchKey,
  takeLock,
  TOKEN_PREFIX,
  type DavLock,
  type IfList,
} from "./webdav-locks";
import { typeByName } from "@/modules/files/webdav-mime";
import { webdavAccess, webdavOn, type WebdavAccess } from "./webdav-passwords";
import { dropScratch, isScratchName, putScratch, SCRATCH_FILE_MAX, scratchAt, scratchBelow, scratchData, type Scratch } from "./webdav-scratch";
import { WEBDAV_PATH } from "./webdav-shared";
import { fileNamed, folderFilesOf, folderNamed, nameKey, namesOf, shownName, spaceFolders, subtree, webdavSpaces, type DavFile, type DavFolder, type DavFolders, type DavSpace } from "./webdav-tree";
import { childOf, DAV_NS, emptyElement, errorBody, multistatus, parseXml, XML_LIMITS, xmlDocument, XmlError, xmlText, type XmlElement } from "./webdav-xml";

export const WEBDAV_TEXTS = {
  readOnly: "Dieses App-Passwort darf nur lesen.",
  folderReadOnly: "In diesem Ordner darfst du nichts ändern.",
  onlyInFolders: "Dateien liegen in Ordnern. Lege zuerst einen Ordner an.",
  spaces: "Bereiche lassen sich nur in K-Note anlegen, umbenennen und löschen.",
  hiddenPages: "In diesem Ordner liegen auch Seiten, die hier nicht zu sehen sind. Lösche ihn in K-Note.",
  otherWorkspace: "Zwischen Arbeitsbereichen lässt sich hier nichts verschieben, nur kopieren.",
  office: "Diese Datei ist gerade im Office-Editor geöffnet.",
  locked: "Diese Datei oder dieser Ordner ist gerade gesperrt.",
  tooMany: "Der Ordner ist zu groß, um ihn auf einmal zu kopieren.",
  incomplete: "Die Datei ist nicht vollständig angekommen.",
  name: "Diesen Namen kann K-Note nicht speichern.",
  drive: "Diese Adresse ist ein Netzlaufwerk (WebDAV). Verbinde sie in deinem Dateimanager, mit einem App-Passwort aus den Einstellungen.",
} as const;

const READS = "OPTIONS, GET, HEAD, PROPFIND";
const WRITES = "PUT, DELETE, MKCOL, COPY, MOVE, PROPPATCH, LOCK, UNLOCK";
const BASE_HEADERS = { "Cache-Control": "private, no-store", "MS-Author-Via": "DAV" };
const COPY_FILES_MAX = 10_000;

class Refused extends Error {
  constructor(
    readonly status: number,
    message = "",
    readonly condition = "",
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
  }
}
const refuse = (status: number, message = "", condition = ""): never => {
  throw new Refused(status, message, condition);
};
const plain = (status: number, headers: Record<string, string> = {}, body: BodyInit | null = null) => new Response(body, { status, headers: { ...BASE_HEADERS, ...headers } });
const xml = (status: number, body: string, headers: Record<string, string> = {}) => plain(status, { "Content-Type": 'application/xml; charset="utf-8"', ...headers }, body);

// ---- Where something is ----

type InSpace = { space: DavSpace; folders: DavFolders };
// folder null: right in the space.
type Place = InSpace & { folder: DavFolder | null };
type Spot =
  | { kind: "root" }
  | ({ kind: "space" } & InSpace)
  | ({ kind: "folder"; folder: DavFolder } & InSpace)
  | ({ kind: "file"; folder: DavFolder; file: DavFile; aside?: Aside } & InSpace)
  // The content before a file that was moved aside (modules/webdav/webdav-aside.ts).
  | ({ kind: "former"; folder: DavFolder; file: DavFile; aside: Aside } & InSpace)
  | { kind: "scratch"; path: string; entry: Scratch | null }
  // Free, but its folder is there. waiting: the file that was moved aside
  // from this very name. place null: at the top, beside the spaces.
  | { kind: "missing"; place: Place | null; name: string; waiting?: DavFile }
  // Not even its folder.
  | { kind: "none" };

type Context = {
  req: Request;
  method: string;
  access: WebdavAccess;
  user: Identity;
  windows: boolean;
  segments: string[];
  lists: IfList[] | null;
  tokens: Set<string>;
  seen: { spaces?: DavSpace[]; folders: Map<string, DavFolders> };
};
const forget = (ctx: Context) => {
  ctx.seen = { folders: new Map() };
};
async function spacesOf(ctx: Context) {
  return (ctx.seen.spaces ??= await webdavSpaces(ctx.user, ctx.access.spaces));
}
async function foldersOf(ctx: Context, space: DavSpace) {
  let folders = ctx.seen.folders.get(space.id);
  if (!folders) ctx.seen.folders.set(space.id, (folders = await spaceFolders(ctx.user, space)));
  return folders;
}

// The names of an address below /api/webdav.
export function pathSegments(path: string): string[] {
  const rest = path.startsWith(`${WEBDAV_PATH}/`) ? path.slice(WEBDAV_PATH.length + 1) : "";
  const out: string[] = [];
  for (const part of rest.split("/")) {
    if (!part) continue;
    let name: string;
    try {
      name = decodeURIComponent(part);
    } catch {
      return refuse(400);
    }
    // A slash inside a name, "..", control characters: no name of anything here.
    // eslint-disable-next-line no-control-regex
    if (/[/\u0000-\u001f\u007f]/.test(name) || name === "." || name === "..") return refuse(400);
    out.push(name.normalize("NFC"));
  }
  return out.length > TREE_LIMITS.depth + 20 ? refuse(400) : out;
}
const hrefOf = (segments: string[], folder: boolean) => `${WEBDAV_PATH}/${segments.map((s) => encodeURIComponent(s)).join("/")}${folder && segments.length ? "/" : ""}`;
// "Destination": an address of this instance, whatever it calls itself (a
// reverse proxy may have changed the host).
function destinationOf(ctx: Context): string[] {
  const raw = ctx.req.headers.get("destination");
  if (!raw) return refuse(400);
  let url: URL;
  try {
    url = new URL(decodeHeaderText(raw), appUrl());
  } catch {
    return refuse(400);
  }
  if (!`${url.pathname}/`.startsWith(`${WEBDAV_PATH}/`)) return refuse(502);
  return pathSegments(url.pathname);
}

async function locate(ctx: Context, segments: string[]): Promise<Spot> {
  if (!segments.length) return { kind: "root" };
  const [first, ...rest] = segments;
  const space = (await spacesOf(ctx)).find((s) => nameKey(s.name) === nameKey(first)) ?? (await spacesOf(ctx)).find((s) => ctx.windows && nameKey(shownName(s.name, s.id, true)) === nameKey(first));
  const scratch = async (from: string, names: string[]): Promise<Spot> => {
    const path = `${from}/${names.map(nameKey).join("/")}`;
    return { kind: "scratch", path, entry: await scratchAt(ctx.user.id, path) };
  };
  if (!space) return isScratchName(first) ? await scratch("", segments) : rest.length ? { kind: "none" } : { kind: "missing", place: null, name: first };
  const at: Place = { space, folders: await foldersOf(ctx, space), folder: null };
  if (!rest.length) return { kind: "space", space, folders: at.folders };
  for (const [i, name] of rest.entries()) {
    const last = i === rest.length - 1;
    const children = at.folders.children.get(at.folder?.id ?? null) || [];
    const from = at.folder?.id ?? space.id;
    const stored = last && at.folder ? await fileNamed(at.folder.id, name) : undefined;
    if (isScratchName(name) && !stored && !folderNamed(namesOf([], children).folders, name)) return await scratch(from, rest.slice(i));
    if (last && at.folder) {
      const inFolder = { space, folders: at.folders, folder: at.folder };
      const asides = await asidesIn(ctx.user.id, at.folder.id);
      const aside = asideNamed(asides, name);
      if (aside) {
        const file = (await folderFilesOf([at.folder.id])).find((f) => f.id === aside.file_id)!;
        return { kind: aside.version === null ? "file" : "former", file, aside, ...inFolder };
      }
      const found = (file: DavFile): Spot => (asides.some((a) => a.file_id === file.id && a.version === null) ? { kind: "missing", place: at, name, waiting: file } : { kind: "file", file, ...inFolder });
      if (stored) return found(stored);
      const folder = folderNamed(namesOf([], children, ctx.windows).folders, name);
      if (folder) return { kind: "folder", folder, space, folders: at.folders };
    } else {
      const folder = folderNamed(namesOf([], children, ctx.windows).folders, name);
      if (folder) {
        if (last) return { kind: "folder", folder, space, folders: at.folders };
        at.folder = folder;
        continue;
      }
    }
    // Shown with a number or without what Windows cannot write.
    if (/\(\d+\)|_|\P{ASCII}/u.test(name)) {
      const names = namesOf(at.folder ? await folderFilesOf([at.folder.id]) : [], children, ctx.windows);
      const file = last ? names.files.find((f) => nameKey(f.name) === nameKey(name))?.item : undefined;
      if (file) return { kind: "file", file, folder: at.folder!, space, folders: at.folders };
      const folder = names.folders.find((f) => nameKey(f.name) === nameKey(name))?.item;
      if (folder) {
        if (last) return { kind: "folder", folder, space, folders: at.folders };
        at.folder = folder;
        continue;
      }
    }
    return last ? { kind: "missing", place: at, name } : { kind: "none" };
  }
  return { kind: "none" };
}

const etagOf = (file: Pick<DavFile, "id" | "content_key">) => `"${file.content_key || file.id}"`;
const storedAt = (text: string | null | undefined) => Date.parse(`${(text || "").replace(" ", "T").replace(/Z$/, "")}Z`) || 0;
const modifiedAt = (file: DavFile) => file.content_at || storedAt(file.created_at);
const etagAt = (spot: Spot) => (spot.kind === "file" ? etagOf(spot.file) : spot.kind === "scratch" && spot.entry && !spot.entry.folder ? `"s-${spot.entry.updated_at}"` : null);

// ---- Locks and conditions ----

const foldersUp = (folders: DavFolders, from: DavFolder | null | undefined) => {
  const out: string[] = [];
  for (let at = from ?? undefined; at; at = at.parent ? folders.byId.get(at.parent) : undefined) out.push(folderLockKey(at.id));
  return out;
};
// The resource a lock is on and the folders above it; null: none can be.
function lockPlace(ctx: Context, spot: Spot): { resource: string; above: string[] } | null {
  switch (spot.kind) {
    case "file":
    case "former":
      return { resource: fileKey(spot.file.id), above: foldersUp(spot.folders, spot.folder) };
    case "folder":
      return { resource: folderLockKey(spot.folder.id), above: foldersUp(spot.folders, spot.folder).slice(1) };
    case "missing":
      return spot.waiting ? { resource: fileKey(spot.waiting.id), above: foldersUp(spot.place!.folders, spot.place!.folder) } : spot.place ? { resource: "", above: foldersUp(spot.place.folders, spot.place.folder) } : null;
    case "scratch":
      return { resource: scratchKey(ctx.user.id, spot.path), above: [] };
    default:
      return null;
  }
}
const parentPlace = (spot: Spot) => {
  const at = spot.kind === "file" || spot.kind === "former" ? { folders: spot.folders, folder: spot.folder } : spot.kind === "folder" ? { folders: spot.folders, folder: spot.folder.parent ? spot.folders.byId.get(spot.folder.parent) : null } : spot.kind === "missing" && spot.place ? spot.place : null;
  return at?.folder ? { resource: folderLockKey(at.folder.id), above: foldersUp(at.folders, at.folder).slice(1) } : null;
};
const holds = (ctx: Context, lock: DavLock) => lock.user_id === ctx.user.id && ctx.tokens.has(lock.token);
const lockedBy = (locks: DavLock[]) => refuse(423, WEBDAV_TEXTS.locked, `<d:lock-token-submitted><d:href>${xmlText(locks[0].href)}</d:href></d:lock-token-submitted>`);
// Everything a change touches is unlocked or locked by this person with the
// token sent along. `parent`: a name comes or goes. `below`: a folder with
// all in it.
async function requireFree(ctx: Context, spot: Spot, { parent = false, below = false }: { parent?: boolean; below?: boolean } = {}) {
  for (const place of [lockPlace(ctx, spot), parent ? parentPlace(spot) : null]) {
    if (!place) continue;
    const locks = await locksOver(place.resource, place.above);
    if (locks.length && !locks.some((l) => holds(ctx, l))) lockedBy(locks);
  }
  const files = spot.kind === "file" || spot.kind === "former" ? [spot.file.id] : spot.kind === "missing" && spot.waiting ? [spot.waiting.id] : [];
  if (below && spot.kind === "folder") {
    const all = await everythingIn(spot);
    files.push(...all.files);
    const foreign = (await locksOn(all.resources)).filter((l) => !holds(ctx, l));
    if (foreign.length) lockedBy(foreign);
  }
  if ((await officeLocked(files)).size) refuse(423, WEBDAV_TEXTS.office, `<d:lock-token-submitted><d:href>${xmlText(hrefOf(ctx.segments, false))}</d:href></d:lock-token-submitted>`);
}
async function everythingIn(spot: Extract<Spot, { kind: "folder" }>) {
  const folders = subtree(spot.folders, spot.folder.id).map((f) => f.id);
  const files = (await folderFilesOf(folders)).map((f) => f.id);
  return { folders, files, resources: [...folders.map(folderLockKey), ...files.map(fileKey)] };
}

const named = (header: string, etag: string | null) =>
  header.split(",").some((part) => {
    const tag = part.trim();
    return etag !== null && (tag === "*" || tag.replace(/^W\//, "") === etag);
  });
async function requireConditions(ctx: Context, spot: Spot) {
  const exists = !["missing", "none"].includes(spot.kind) && !(spot.kind === "scratch" && !spot.entry);
  const tag = etagAt(spot) ?? (exists ? "" : null);
  const match = ctx.req.headers.get("if-match"),
    none = ctx.req.headers.get("if-none-match");
  if (match && !named(match, tag)) refuse(412);
  if (none && !["GET", "HEAD"].includes(ctx.method) && named(none, tag)) refuse(412);
  if (!ctx.lists) return;
  const known = new Map<string | null, { etag: string | null; tokens: Set<string> }>();
  const stateOf = async (resource: string | null) => {
    let state = known.get(resource);
    if (!state) {
      let at: Spot = spot;
      if (resource !== null) {
        try {
          const url = new URL(resource, appUrl());
          at = `${url.pathname}/`.startsWith(`${WEBDAV_PATH}/`) ? await locate(ctx, pathSegments(url.pathname)) : { kind: "none" };
        } catch (error) {
          if (!(error instanceof Refused) && !(error instanceof TypeError)) throw error;
          at = { kind: "none" };
        }
      }
      const place = lockPlace(ctx, at);
      state = { etag: etagAt(at), tokens: new Set(place ? (await locksOver(place.resource, place.above)).map((l) => TOKEN_PREFIX + l.token) : []) };
      known.set(resource, state);
    }
    return state;
  };
  for (const list of ctx.lists) {
    const state = await stateOf(list.resource);
    if (list.conditions.every((c) => c.not !== ("token" in c ? state.tokens.has(c.token) : state.etag !== null && c.etag.trim().replace(/^W\//, "") === state.etag))) return;
  }
  refuse(412);
}

const fileTitle = (name: string) => (sanitizeDriveName(name) === name ? name : refuse(403, WEBDAV_TEXTS.name));

const inFolder = (place: Place | null): Place & { folder: DavFolder } => {
  if (!place?.folder) return refuse(403, WEBDAV_TEXTS.onlyInFolders);
  if (!place.folder.writable) refuse(403, WEBDAV_TEXTS.folderReadOnly);
  return { ...place, folder: place.folder };
};

// ---- Contents ----

type Content = { path: string; size: number; head: Buffer };
const temporary = () => {
  mkdirSync(incomingDir(uploadsDir()), { recursive: true });
  return resolve(incomingDir(uploadsDir()), `webdav-${randomBytes(12).toString("hex")}`);
};
async function headOf(path: string) {
  const handle = await open(path, "r");
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(HEAD_BYTES), 0, HEAD_BYTES, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}
const sourceOf = async (spot: Spot): Promise<{ id: string; content_key: string | null } | null> => {
  if (spot.kind === "file") return spot.file;
  if (spot.kind !== "former") return null;
  const version = await asideContent(spot.file.id, spot.aside.version!);
  return version ? { id: version.content_key, content_key: version.content_key } : null;
};
// What lies there as a file of its own to hand on; a stored content is never
// changed, so a second name for it is enough where the disk allows.
async function contentOf(ctx: Context, spot: Spot): Promise<Content> {
  const path = temporary();
  if (spot.kind === "scratch") {
    const data = (await scratchData(ctx.user.id, spot.path)) ?? refuse(404);
    await writeFile(path, data, { flag: "wx", mode: 0o600 });
    return { path, size: data.length, head: data.subarray(0, HEAD_BYTES) };
  }
  const source = (await sourceOf(spot)) ?? refuse(404);
  const from = await contentSource(source);
  try {
    await link(from, path).catch(() => copyFile(from, path));
  } catch {
    refuse(404);
  }
  return { path, size: statSync(path).size, head: await headOf(path) };
}

// One name of a folder at a time, so two requests for a new file make one.
const turns = new Map<string, Promise<unknown>>();
async function inTurn<T>(key: string, work: () => Promise<T>): Promise<T> {
  const before = turns.get(key) ?? Promise.resolve();
  const mine = before.then(work, work);
  const settled = Promise.allSettled([mine]);
  turns.set(key, settled);
  try {
    return await mine;
  } finally {
    if (turns.get(key) === settled) turns.delete(key);
  }
}

const SESSION = "webdav:";
// The content becomes the file `name` of the folder: a new one, or the next
// version of `existing`. An empty content was only a placeholder: what comes
// next in its session takes its place. `token`: the lock it is saved under.
async function store(ctx: Context, folder: Pick<DavFolder, "id">, name: string, existing: DavFile | null, content: Content, token: string | null = null): Promise<{ id: string }> {
  const file = existing ? existing.name : fileTitle(name);
  const known = typeByName(file);
  const type = known === "application/octet-stream" ? existing?.mime || known : known;
  const pending = existing && !existing.size && existing.version_session?.startsWith(SESSION) ? existing.version_session : null;
  const session = pending ?? (token ? SESSION + token : content.size ? null : SESSION + id());
  const fields = new Map(existing ? [["purpose", "version"], ["fileId", existing.id]] : [["pageId", folder.id]]);
  try {
    const stored = await acceptUpload(ctx.user, fields, { name: file, type, ...content }, { session, sameName: true, keepSize: true, driveName: true });
    if (!existing && session) await run("UPDATE files SET version_session=? WHERE id=? AND version=1", session, stored.id);
    return stored;
  } finally {
    rmSync(content.path, { force: true });
  }
}
// What is there now under the name, asked right before it is written.
async function storeAt(ctx: Context, segments: string[], content: Content): Promise<{ created: boolean; id: string }> {
  try {
    const first = await locate(ctx, segments);
    const at = first.kind === "file" ? first.folder.id : first.kind === "missing" ? (first.place?.folder?.id ?? "") : "";
    return await inTurn(`${at}/${nameKey(segments.at(-1)!)}`, async () => {
      forget(ctx);
      const spot = await locate(ctx, segments);
      if (spot.kind === "none") return refuse(409);
      if (spot.kind !== "file" && spot.kind !== "missing") return refuse(405);
      await requireFree(ctx, spot, { parent: spot.kind === "missing" });
      const { folder } = inFolder(spot.kind === "file" ? spot : spot.place);
      const waiting = spot.kind === "missing" ? spot.waiting : undefined;
      const existing = spot.kind === "file" ? spot.file : (waiting ?? null);
      const lock = existing ? (await locksOver(fileKey(existing.id), foldersUp(spot.kind === "file" ? spot.folders : spot.place!.folders, folder))).find((l) => holds(ctx, l)) : undefined;
      const stored = await store(ctx, folder, segments.at(-1)!, existing, content, lock?.token);
      if (waiting) await run("UPDATE webdav_aside SET version=? WHERE file_id=?", waiting.version, waiting.id);
      return { created: spot.kind === "missing", id: stored.id };
    });
  } finally {
    rmSync(content.path, { force: true });
  }
}

// ---- Methods ----

// GET and HEAD.
async function read(ctx: Context) {
  const spot = await locate(ctx, ctx.segments);
  const head = ctx.method === "HEAD";
  if (spot.kind === "root" || spot.kind === "space" || spot.kind === "folder") return plain(200, { "Content-Type": "text/plain; charset=utf-8" }, head ? null : `${await said(ctx, WEBDAV_TEXTS.drive)}\n`);
  if (spot.kind === "scratch") {
    const data = spot.entry && (await scratchData(ctx.user.id, spot.path));
    return data ? plain(200, { "Content-Type": "application/octet-stream", "Content-Length": String(data.length), ETag: etagAt(spot)!, "Content-Security-Policy": "default-src 'none'; sandbox", "X-Content-Type-Options": "nosniff" }, head ? null : new Uint8Array(data)) : refuse(404);
  }
  const source = (await sourceOf(spot)) ?? refuse(404);
  if (spot.kind !== "file" && spot.kind !== "former") return refuse(404);
  await requireConditions(ctx, spot);
  const etag = `"${source.content_key || source.id}"`;
  const headers = { ETag: etag, "Last-Modified": new Date(modifiedAt(spot.file)).toUTCString(), "MS-Author-Via": "DAV" };
  const none = ctx.req.headers.get("if-none-match");
  if (none && named(none, etag)) return new Response(null, { status: 304, headers });
  // One range, of the content the client has a part of; else all of it.
  const range = ctx.req.headers.get("range"),
    since = ctx.req.headers.get("if-range");
  const part = range && /^bytes=\d*-\d*$/.test(range) && (!since || since === etag);
  const answer = await fileResponse(new Request("http://webdav.invalid/", { method: head ? "HEAD" : "GET", headers: part ? { range } : {} }), { ...source, name: spot.file.name, mime: spot.file.mime });
  const all = new Headers(answer.headers);
  for (const [name, value] of Object.entries(headers)) all.set(name, value);
  return new Response(answer.body, { status: answer.status, headers: all });
}

async function put(ctx: Context) {
  const { req } = ctx;
  if (req.headers.has("content-range")) refuse(400);
  const spot = await locate(ctx, ctx.segments);
  const said = Number(req.headers.get("content-length") ?? req.headers.get("x-expected-entity-length") ?? Number.NaN);
  const maxMb = await maxUploadMbFor(ctx.user);
  await requireConditions(ctx, spot);
  if (spot.kind === "scratch") {
    await requireFree(ctx, spot);
    const data = await bodyUpTo(req, SCRATCH_FILE_MAX, maxMb * 1024 * 1024);
    // Too large to keep: taken all the same, so that the copy it belongs to goes on.
    if (data) await putScratch(ctx.user.id, spot.path, data);
    return plain(spot.entry ? 204 : 201);
  }
  if (spot.kind === "none") return refuse(409);
  if (spot.kind === "former") await endAside([spot.file.id]);
  else if (spot.kind !== "file" && spot.kind !== "missing") return refuse(405);
  // Everything that can be known before the content is sent.
  const { folder } = inFolder(spot.kind === "missing" ? spot.place : spot);
  if (spot.kind !== "former") await requireFree(ctx, spot, { parent: spot.kind === "missing" });
  const existing = spot.kind === "file" ? spot.file : spot.kind === "missing" ? spot.waiting : undefined;
  if (!existing) fileTitle(ctx.segments.at(-1)!);
  await checkUploadStart(ctx.user, new Map(existing ? [["purpose", "version"], ["fileId", existing.id]] : [["pageId", folder.id]]), { size: said || 0, type: "" });
  const content = (await receiveBody(req, { uploads: uploadsDir(), prefix: "webdav", maxBytes: maxMb * 1024 * 1024 })) ?? null;
  if (!content) throw uploadTooLarge(maxMb, ctx.user);
  if (Number.isFinite(said) && said !== content.size) {
    rmSync(content.path, { force: true });
    refuse(400, WEBDAV_TEXTS.incomplete);
  }
  const { created, id: fileId } = await storeAt(ctx, ctx.segments, content);
  const stored = await one<DavFile & { source_sha256: string | null }>("SELECT id,content_key,sha256,source_sha256 FROM files WHERE id=?", fileId);
  // No ETag for a photo that lost its location: it is not what was sent.
  return plain(created ? 201 : 204, stored && !stored.source_sha256 ? { ETag: etagOf(stored) } : {});
}
// A small body in memory; null: larger than `max` (read to its end, at most
// `end` bytes, and thrown away).
async function bodyUpTo(req: Request, max: number, end: number): Promise<Buffer | null> {
  const reader = req.body?.getReader(),
    parts: Uint8Array[] = [];
  let size = 0;
  while (reader) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.length;
    if (size > end) {
      discardBody(reader).catch(console.error);
      return refuse(413);
    }
    if (size <= max) parts.push(part.value);
    else parts.length = 0;
  }
  return size > max ? null : Buffer.concat(parts);
}
async function xmlBody(ctx: Context): Promise<XmlElement | null> {
  const data = (await bodyUpTo(ctx.req, XML_LIMITS.bytes, XML_LIMITS.bytes)) ?? refuse(413);
  if (!data.length) return null;
  try {
    return parseXml(/^(?:\xff\xfe|\xfe\xff)/.test(data.subarray(0, 2).toString("latin1")) ? new TextDecoder(data[0] === 0xff ? "utf-16le" : "utf-16be").decode(data) : data.toString("utf8"));
  } catch (error) {
    if (error instanceof XmlError || error instanceof RangeError) return refuse(400);
    throw error;
  }
}

// Runs what a command does after its commit.
type AfterCommit = () => void | Promise<void>;
async function changing<T>(work: (after: AfterCommit[]) => Promise<T>): Promise<T> {
  const after: AfterCommit[] = [];
  const result = await transaction(async () => await work(after));
  for (const task of after) await task();
  return result;
}

// Into the trash. A placeholder of the person's that never got a content goes
// at once: there is nothing to bring back.
async function trashFile(ctx: Context, file: DavFile, spent = false) {
  await changing(async (after) => {
    await trashFiles(ctx.user, { fileIds: [file.id] }, after);
    if (file.version === 1 && file.created_by === ctx.user.id && (spent || !file.size) && !(await kept(file.id))) await purgeTrashedFile(ctx.user, { fileId: file.id });
    await endAside([file.id]);
    await dropLocksOf([fileKey(file.id)]);
  });
}
const kept = async (fileId: string) => !!(await one("SELECT 1 FROM file_links WHERE file_id=? UNION ALL SELECT 1 FROM file_ink WHERE file_id=? LIMIT 1", fileId, fileId));
async function trashFolder(ctx: Context, spot: Extract<Spot, { kind: "folder" }>) {
  const { folders, resources } = await everythingIn(spot);
  const shown = new Set(folders);
  const pages = await all<{ id: string }>(
    "WITH RECURSIVE tree(id) AS (SELECT id FROM pages WHERE id=? UNION ALL SELECT p.id FROM pages p JOIN tree t ON p.parent_id=t.id WHERE p.deleted_at IS NULL) SELECT id FROM tree",
    spot.folder.id,
  );
  // Nobody deletes pages they were not shown.
  if (pages.some((p) => !shown.has(p.id))) refuse(403, WEBDAV_TEXTS.hiddenPages);
  await registeredCommandRunner()(ctx.user, { action: "page.delete", pageId: spot.folder.id });
  await dropLocksOf(resources);
}
async function remove(ctx: Context) {
  const spot = await locate(ctx, ctx.segments);
  await requireConditions(ctx, spot);
  await removeSpot(ctx, spot);
  return plain(204);
}
async function removeSpot(ctx: Context, spot: Spot) {
  switch (spot.kind) {
    case "root":
    case "space":
      return refuse(403, WEBDAV_TEXTS.spaces);
    case "missing":
    case "none":
      return refuse(404);
    case "scratch":
      if (!spot.entry) return refuse(404);
      await requireFree(ctx, spot);
      await dropScratch(ctx.user.id, spot.path);
      await dropLocksOf([scratchKey(ctx.user.id, spot.path)]);
      return;
    // The backup of a save: the content stays among the versions.
    case "former":
      await endAside([spot.file.id]);
      return;
    case "file":
      inFolder(spot);
      await requireFree(ctx, spot, { parent: true });
      return await trashFile(ctx, spot.file);
    case "folder":
      if (!spot.folder.writable) refuse(403, WEBDAV_TEXTS.folderReadOnly);
      await requireFree(ctx, spot, { parent: true, below: true });
      return await trashFolder(ctx, spot);
  }
}

async function makeFolder(ctx: Context) {
  if (Number(ctx.req.headers.get("content-length") || 0) > 0 || ctx.req.headers.has("transfer-encoding")) refuse(415);
  const spot = await locate(ctx, ctx.segments);
  await requireConditions(ctx, spot);
  if (spot.kind === "scratch") {
    if (spot.entry) refuse(405);
    await putScratch(ctx.user.id, spot.path, null);
    return plain(201);
  }
  if (spot.kind === "none") return refuse(409);
  if (spot.kind !== "missing") return refuse(405);
  await requireFree(ctx, spot, { parent: true });
  const place = spot.place ?? refuse(403, WEBDAV_TEXTS.spaces);
  await newFolders(ctx, place, [folderTitle(spot.name)]);
  return plain(201);
}
const folderTitle = (name: string) => (cleanFolderName(name) === name ? name : refuse(403, WEBDAV_TEXTS.name));
async function newFolders(ctx: Context, place: Place, paths: string[]) {
  if (place.folder && !place.folder.writable) refuse(403, WEBDAV_TEXTS.folderReadOnly);
  const { folders } = await changing((after) => createTree(ctx.user, { spaceId: place.space.id, parentId: place.folder?.id ?? null, paths }, after));
  return new Map(folders.map((f) => [f.path, f.id]));
}

// COPY and MOVE.
async function transfer(ctx: Context) {
  const move = ctx.method === "MOVE";
  const target = destinationOf(ctx);
  const overwrite = (ctx.req.headers.get("overwrite") || "T").trim().toUpperCase() !== "F";
  const from = await locate(ctx, ctx.segments);
  if (from.kind === "missing" || from.kind === "none" || (from.kind === "scratch" && !from.entry)) return refuse(404);
  if (from.kind === "root" || from.kind === "space") return refuse(403, WEBDAV_TEXTS.spaces);
  await requireConditions(ctx, from);
  const names = target.map(nameKey),
    own = ctx.segments.map(nameKey);
  const same = names.length === own.length && names.every((n, i) => n === own[i]);
  // Onto itself (only the case may change) or into itself.
  if (same ? !move || target.at(-1) === ctx.segments.at(-1) : own.every((n, i) => n === names[i])) return refuse(403);
  // Onto a folder it lies in: that would go to the trash with all in it.
  if (names.length < own.length && names.every((n, i) => n === own[i])) return refuse(403);
  if (move) await requireFree(ctx, from, { parent: true, below: true });
  const to = await locate(ctx, target);
  if (to.kind === "none") return refuse(409);
  if (to.kind === "root" || to.kind === "space" || (to.kind === "missing" && !to.place)) return refuse(403, WEBDAV_TEXTS.spaces);
  const exists = !same && to.kind !== "missing" && !(to.kind === "scratch" && !to.entry);
  if (exists && !overwrite) refuse(412);
  if (!same) await requireFree(ctx, to, { parent: !exists, below: true });
  if (from.kind === "folder") {
    if (to.kind === "scratch") return refuse(403);
    if (exists) {
      // What would be refused is refused before the target is gone.
      if (to.kind === "folder" || to.kind === "file") requireFolderFits(ctx, from, to, target.at(-1)!, move);
      await removeSpot(ctx, to);
      forget(ctx);
    }
    await (move ? moveFolder : copyFolder)(ctx, from, exists ? await locate(ctx, target) : to, target.at(-1)!);
  } else await transferFile(ctx, from, to, target, { move, same });
  return plain(exists ? 204 : 201);
}

function requireFolderFits(ctx: Context, from: FolderSpot, to: FolderSpot | Extract<Spot, { kind: "file" }>, name: string, move: boolean) {
  folderTitle(name);
  if (move && !from.folder.writable) refuse(403, WEBDAV_TEXTS.folderReadOnly);
  if (move && to.space.workspaceId !== from.space.workspaceId) refuse(403, WEBDAV_TEXTS.otherWorkspace);
  const around = to.kind === "file" ? to.folder : to.folder.parent ? to.folders.byId.get(to.folder.parent) : null;
  if (around && !around.writable) refuse(403, WEBDAV_TEXTS.folderReadOnly);
}
async function transferFile(ctx: Context, from: Spot, to: Spot, target: string[], { move, same }: { move: boolean; same: boolean }) {
  const name = target.at(-1)!;
  const spent = async () => {
    if (!move) return;
    if (from.kind === "file") await trashFile(ctx, from.file, true);
    else if (from.kind === "former") await endAside([from.file.id]);
    else if (from.kind === "scratch") await dropScratch(ctx.user.id, from.path);
  };
  if (from.kind === "scratch" && from.entry?.folder) return refuse(403);
  if (to.kind === "scratch") {
    if (from.kind !== "scratch") return refuse(403);
    await putScratch(ctx.user.id, to.path, (await scratchData(ctx.user.id, from.path)) ?? refuse(404));
    return await spent();
  }
  if (move && from.kind === "file") {
    inFolder(from);
    const back = to.kind === "missing" && to.waiting?.id === from.file.id;
    // Moved back where it came from: it never left.
    if (back) return await endAside([from.file.id]);
    if (same || (to.kind === "missing" && !to.waiting)) {
      const place = inFolder(to.kind === "missing" ? to.place : from);
      const here = place.folder.id === from.folder.id;
      if (!same && here && isAsideName(name) && !isAsideName(from.file.name)) return await setAside(ctx.user.id, from.file.id, name);
      return await moveFile(ctx, from, place.folder, place.space, name);
    }
  }
  if (to.kind === "folder") {
    // As above: first whether the file can stand there at all.
    fileTitle(name);
    inFolder({ space: to.space, folders: to.folders, folder: to.folder.parent ? (to.folders.byId.get(to.folder.parent) ?? null) : null });
    await removeSpot(ctx, to);
    forget(ctx);
  } else if (to.kind === "former") await endAside([to.file.id]);
  // A copy beside others of the workspace: the app's own (a PDF's picture
  // size and hashes come along). Everything else is its content again.
  if (!move && from.kind === "file" && to.kind === "missing" && !to.waiting && to.place?.space.workspaceId === from.space.workspaceId) return await copyFileTo(ctx, from.file, inFolder(to.place).folder, name);
  const content = await contentOf(ctx, from);
  const existing = to.kind === "file" ? to.file : to.kind === "missing" ? to.waiting : undefined;
  if (existing && from.kind === "file") {
    // Stored already, checked when it came: a new version as it is.
    try {
      const { folder } = inFolder(to.kind === "file" ? to : to.kind === "missing" ? to.place : null);
      const pending = !existing.size && existing.version_session?.startsWith(SESSION) ? existing.version_session : null;
      await inTurn(`${folder.id}/${nameKey(name)}`, async () => {
        await replaceFileContent(ctx.user, existing.id, { path: content.path, name: existing.name, mime: uploadMime(typeOf(existing.name, from.file.mime), existing.name, content.head), size: content.size }, { session: pending, sameName: true });
        if (to.kind === "missing") await run("UPDATE webdav_aside SET version=? WHERE file_id=?", existing.version, existing.id);
      });
    } finally {
      rmSync(content.path, { force: true });
    }
  } else await storeAt(ctx, target, content);
  await spent();
}
const typeOf = (name: string, otherwise: string) => {
  const type = typeByName(name);
  return type === "application/octet-stream" ? otherwise : type;
};

async function wholeName(ctx: Context, file: DavFile, name: string) {
  if (extensionOf(file.name) === extensionOf(name)) return { mime: file.mime };
  return { mime: uploadMime(typeOf(name, "application/octet-stream"), name, await headOf(await contentSource(file))) };
}
async function moveFile(ctx: Context, from: Extract<Spot, { kind: "file" }>, folder: DavFolder, space: DavSpace, name: string) {
  if (space.workspaceId !== from.space.workspaceId) refuse(403, WEBDAV_TEXTS.otherWorkspace);
  const wanted = fileTitle(name);
  const whole = await wholeName(ctx, from.file, wanted);
  await changing(async (after) => {
    if (folder.id !== from.folder.id) await moveFiles(ctx.user, { fileIds: [from.file.id], targetId: folder.id }, after);
    await renameFile(ctx.user, { fileId: from.file.id, name: wanted }, after, whole);
    await endAside([from.file.id]);
    // A lock stays with the address, not with the file (RFC 4918, 7.6).
    await dropLocksOf([fileKey(from.file.id)]);
  });
}
async function copyFileTo(ctx: Context, file: DavFile, folder: DavFolder, name: string) {
  const wanted = fileTitle(name);
  const whole = await wholeName(ctx, file, wanted);
  await changing(async (after) => {
    const { files } = await copyFiles(ctx.user, { fileIds: [file.id], targetId: folder.id }, after);
    await renameFile(ctx.user, { fileId: files[0].id, name: wanted }, after, whole);
  });
}

type FolderSpot = Extract<Spot, { kind: "folder" }>;
async function moveFolder(ctx: Context, from: FolderSpot, to: Spot, name: string) {
  const place = to.kind === "missing" && to.place ? to.place : to.kind === "folder" && to.folder.id === from.folder.id ? { space: from.space, folders: from.folders, folder: from.folder.parent ? from.folders.byId.get(from.folder.parent)! : null } : refuse(403);
  if (place.space.workspaceId !== from.space.workspaceId) refuse(403, WEBDAV_TEXTS.otherWorkspace);
  if (place.folder && !place.folder.writable) refuse(403, WEBDAV_TEXTS.folderReadOnly);
  const title = folderTitle(name);
  const { resources } = await everythingIn(from);
  await changing(async (after) => {
    if (place.space.id !== from.space.id || (place.folder?.id ?? null) !== from.folder.parent)
      await registeredCommandRunner()(
        ctx.user,
        { action: "page.move", pageId: from.folder.id, meta: "auto", ...(place.folder ? { targetId: place.folder.id, placement: "inside" } : { spaceId: place.space.id, parentId: null }) },
        true,
        undefined,
        after,
      );
    // The name it already has here may stand for a title with a slash.
    if (name !== ctx.segments.at(-1)) await registeredCommandRunner()(ctx.user, { action: "page.update", pageId: from.folder.id, patch: { title } }, true, undefined, after);
    await dropLocksOf(resources);
  });
}
async function copyFolder(ctx: Context, from: FolderSpot, to: Spot, name: string) {
  const place = to.kind === "missing" && to.place ? to.place : refuse(403);
  const top = folderTitle(name);
  if ((ctx.req.headers.get("depth") || "").trim() === "0") {
    await newFolders(ctx, place, [top]);
    return;
  }
  // The whole tree before anything is made.
  const paths = new Map([[from.folder.id, top]]);
  const walk = (folder: DavFolder) => {
    for (const child of namesOf([], from.folders.children.get(folder.id) || []).folders) {
      paths.set(child.item.id, `${paths.get(folder.id)}/${cleanFolderName(child.name) ?? child.item.id.slice(0, 8)}`);
      walk(child.item);
    }
  };
  walk(from.folder);
  const files = await folderFilesOf([...paths.keys()]);
  if (paths.size > TREE_LIMITS.folders || files.length > COPY_FILES_MAX) refuse(403, WEBDAV_TEXTS.tooMany);
  const made = new Map<string, string>();
  const wanted = [...paths.values()];
  for (let i = 0; i < wanted.length; i += TREE_LIMITS.foldersPerCall) for (const [path, folder] of await newFolders(ctx, place, wanted.slice(i, i + TREE_LIMITS.foldersPerCall))) made.set(path, folder);
  const sameWorkspace = place.space.workspaceId === from.space.workspaceId;
  for (const [source, path] of paths) {
    const inside = files.filter((f) => f.page_id === source),
      targetId = made.get(path)!;
    if (sameWorkspace) for (let i = 0; i < inside.length; i += FILES_BULK_MAX) await changing((after) => copyFiles(ctx.user, { fileIds: inside.slice(i, i + FILES_BULK_MAX).map((f) => f.id), targetId }, after));
    else for (const file of inside) await store(ctx, { id: targetId }, file.name, null, await contentOf(ctx, { kind: "file", file, folder: from.folder, space: from.space, folders: from.folders }));
  }
}

// ---- Locks ----

const activeLock = (lock: Pick<DavLock, "token" | "shared" | "deep" | "owner" | "href" | "expires_at">, now = Date.now()) =>
  `<d:activelock><d:locktype><d:write/></d:locktype><d:lockscope>${lock.shared ? "<d:shared/>" : "<d:exclusive/>"}</d:lockscope><d:depth>${lock.deep ? "infinity" : "0"}</d:depth>${lock.owner ? `<d:owner>${xmlText(lock.owner)}</d:owner>` : ""}<d:timeout>Second-${Math.max(1, Math.round((Number(lock.expires_at) - now) / 1000))}</d:timeout><d:locktoken><d:href>${TOKEN_PREFIX}${lock.token}</d:href></d:locktoken><d:lockroot><d:href>${xmlText(lock.href)}</d:href></d:lockroot></d:activelock>`;
const lockAnswer = (status: number, lock: DavLock, headers: Record<string, string> = {}) =>
  xml(status, xmlDocument(`<d:prop xmlns:d="DAV:"><d:lockdiscovery>${activeLock(lock)}</d:lockdiscovery></d:prop>`), headers);
const flat = (element: XmlElement): string => `${element.text}${element.children.map(flat).join(" ")}`.replace(/\s+/g, " ").trim();

async function lock(ctx: Context) {
  const body = await xmlBody(ctx);
  const seconds = lockSeconds(ctx.req.headers.get("timeout"));
  let spot = await locate(ctx, ctx.segments);
  if (!body) {
    // Renewed: the lock named in "If".
    const place = lockPlace(ctx, spot);
    const mine = place && (await locksOver(place.resource, place.above)).find((l) => holds(ctx, l));
    if (!mine) return refuse(412);
    await renewLock(mine.token, seconds);
    return lockAnswer(200, { ...mine, expires_at: Date.now() + seconds * 1000 });
  }
  const scope = childOf(body, "lockscope");
  if (body.ns !== DAV_NS || body.name !== "lockinfo" || !scope || !childOf(childOf(body, "locktype") ?? scope, "write")) return refuse(422);
  const depth = (ctx.req.headers.get("depth") || "infinity").trim().toLowerCase();
  if (depth !== "0" && depth !== "infinity") return refuse(400);
  await requireConditions(ctx, spot);
  let created = false;
  if (spot.kind === "none") return refuse(409);
  if (spot.kind === "root" || spot.kind === "space" || spot.kind === "former") return refuse(403);
  if (spot.kind === "file") inFolder(spot);
  if (spot.kind === "folder" && !spot.folder.writable) return refuse(403, WEBDAV_TEXTS.folderReadOnly);
  if (spot.kind === "scratch" && !spot.entry) {
    await putScratch(ctx.user.id, spot.path, Buffer.alloc(0));
    created = true;
  }
  if (spot.kind === "missing") {
    // A lock on a free name makes the file, empty.
    inFolder(spot.place);
    const path = temporary();
    await writeFile(path, "", { flag: "wx", mode: 0o600 });
    ({ created } = await storeAt(ctx, ctx.segments, { path, size: 0, head: Buffer.alloc(0) }));
    forget(ctx);
    spot = await locate(ctx, ctx.segments);
  }
  const place = lockPlace(ctx, spot) ?? refuse(409);
  const deep = depth === "infinity" && spot.kind === "folder";
  const inside = deep && spot.kind === "folder" ? await everythingIn(spot) : null;
  if (inside && (await officeLocked(inside.files)).size) refuse(423, WEBDAV_TEXTS.office);
  const owner = childOf(body, "owner");
  const token = await takeLock({
    ...place,
    below: inside?.resources ?? [],
    fileId: spot.kind === "file" ? spot.file.id : null,
    passwordId: ctx.access.passwordId,
    shared: !!childOf(scope, "shared"),
    deep,
    owner: owner ? flat(owner).slice(0, 500) : "",
    href: hrefOf(ctx.segments, spot.kind === "folder"),
    seconds,
  });
  if (!token) return refuse(423, spot.kind === "file" && (await officeLocked([spot.file.id])).size ? WEBDAV_TEXTS.office : WEBDAV_TEXTS.locked, "<d:no-conflicting-lock/>");
  return lockAnswer(created ? 201 : 200, (await lockWithToken(token))!, { "Lock-Token": `<${TOKEN_PREFIX}${token}>` });
}
async function unlock(ctx: Context) {
  const token = /^\s*<opaquelocktoken:([0-9a-f-]{36})>\s*$/i.exec(ctx.req.headers.get("lock-token") || "")?.[1];
  if (!token) return refuse(400);
  const place = lockPlace(ctx, await locate(ctx, ctx.segments));
  const held = place && (await locksOver(place.resource, place.above)).find((l) => l.token === token.toLowerCase());
  if (!held) return refuse(409, "", "<d:lock-token-matches-request-uri/>");
  if (held.user_id !== ctx.user.id) return refuse(403);
  await dropLock(held.token);
  return plain(204);
}

// ---- Properties ----

type Entry = { segments: string[]; folder: boolean; name: string; size: number; type: string; etag: string | null; modified: number; created: number; resource: string; place: Place | null };
const fileEntry = (segments: string[], file: DavFile, place: Place | null, name = file.name): Entry => ({
  segments,
  folder: false,
  name,
  size: file.size,
  type: file.mime || "application/octet-stream",
  etag: etagOf(file),
  modified: modifiedAt(file),
  created: storedAt(file.created_at),
  resource: fileKey(file.id),
  place,
});
const folderEntry = (segments: string[], folder: DavFolder, place: Place): Entry => ({
  segments,
  folder: true,
  name: segments.at(-1)!,
  size: 0,
  type: "",
  etag: null,
  modified: storedAt(folder.updated_at),
  created: storedAt(folder.created_at) || storedAt(folder.updated_at),
  resource: folderLockKey(folder.id),
  place: { ...place, folder },
});
const topEntry = (segments: string[], name: string, place: Place | null): Entry => ({ segments, folder: true, name, size: 0, type: "", etag: null, modified: 0, created: 0, resource: "", place });
const scratchEntry = (segments: string[], entry: Scratch, userId: string): Entry => ({
  segments,
  folder: entry.folder,
  name: segments.at(-1)!,
  size: entry.size,
  type: "application/octet-stream",
  etag: `"s-${entry.updated_at}"`,
  modified: entry.updated_at,
  created: entry.updated_at,
  resource: scratchKey(userId, entry.path),
  place: null,
});

async function entriesAt(ctx: Context, spot: Spot, children: boolean): Promise<Entry[]> {
  const here = ctx.segments;
  if (spot.kind === "missing" || spot.kind === "none") return refuse(404);
  if (spot.kind === "scratch") {
    const entry = spot.entry ?? refuse(404);
    const inside = children && entry.folder ? await scratchBelow(ctx.user.id, spot.path) : [];
    return [scratchEntry(here, entry, ctx.user.id), ...inside.map((s) => scratchEntry([...here, s.path.slice(spot.path.length + 1)], s, ctx.user.id))];
  }
  if (spot.kind === "file") return [fileEntry(here, spot.file, spot, here.at(-1))];
  if (spot.kind === "former") {
    const version = (await asideContent(spot.file.id, spot.aside.version!)) ?? refuse(404);
    return [{ ...fileEntry(here, spot.file, spot, here.at(-1)), size: Number(version.size), type: version.mime, etag: `"${version.content_key}"`, resource: "" }];
  }
  if (spot.kind === "root") return [topEntry([], "K-Note", null), ...(children ? (await spacesOf(ctx)).map((s) => topEntry([ctx.windows ? shownName(s.name, s.id, true) : s.name], s.name, null)) : [])];
  const place: Place = { space: spot.space, folders: spot.folders, folder: spot.kind === "folder" ? spot.folder : null };
  const self = spot.kind === "folder" ? folderEntry(here, spot.folder, place) : topEntry(here, spot.space.name, place);
  if (!children) return [self];
  const files = place.folder ? await folderFilesOf([place.folder.id]) : [];
  const names = namesOf(files, spot.folders.children.get(place.folder?.id ?? null) || [], ctx.windows);
  const asides = place.folder ? await asidesIn(ctx.user.id, place.folder.id) : [];
  const away = new Map(asides.filter((a) => a.version === null).map((a) => [a.file_id, a.name]));
  return [
    self,
    ...names.folders.map((f) => folderEntry([...here, f.name], f.item, place)),
    ...names.files.map((f) => {
      const name = away.get(f.item.id) ?? f.name;
      return fileEntry([...here, name], f.item, place, name);
    }),
  ];
}

const SUPPORTED_LOCKS = ["exclusive", "shared"].map((scope) => `<d:lockentry><d:lockscope><d:${scope}/></d:lockscope><d:locktype><d:write/></d:locktype></d:lockentry>`).join("");
const ALWAYS = ["resourcetype", "displayname", "getcontentlength", "getcontenttype", "getetag", "getlastmodified", "creationdate", "supportedlock", "lockdiscovery"];
const QUOTA = ["quota-available-bytes", "quota-used-bytes"];

async function propfind(ctx: Context) {
  // Without a depth clients mean the folder itself and what is in it.
  const depth = (ctx.req.headers.get("depth") || "1").trim().toLowerCase();
  if (depth === "infinity") return refuse(403, "", "<d:propfind-finite-depth/>");
  if (depth !== "0" && depth !== "1") return refuse(400);
  const body = await xmlBody(ctx);
  if (body && (body.ns !== DAV_NS || body.name !== "propfind")) return refuse(400);
  const prop = body && childOf(body, "prop");
  const namesOnly = !!(body && childOf(body, "propname"));
  if (body && !prop && !namesOnly && !childOf(body, "allprop")) return refuse(400);
  const wanted = prop ? prop.children.map((c) => ({ ns: c.ns, name: c.name })) : null;

  const spot = await locate(ctx, ctx.segments);
  const entries = await entriesAt(ctx, spot, depth === "1");
  const place = lockPlace(ctx, spot);
  // The locks of all entries at once, with those that reach down from above.
  const above = place ? (await locksOver(place.resource, place.above)).filter((l) => l.deep) : [];
  const locks = new Map<string, DavLock[]>();
  for (const l of await locksOn(entries.map((e) => e.resource).filter(Boolean))) locks.set(l.resource, [...(locks.get(l.resource) || []), l]);
  // Only when asked: it adds up the whole workspace.
  const quota = wanted?.some((p) => p.ns === DAV_NS && QUOTA.includes(p.name)) ? await quotaOf(ctx, spot) : null;

  const value = (e: Entry, name: string): string | null => {
    switch (name) {
      case "resourcetype":
        return e.folder ? "<d:collection/>" : "";
      case "displayname":
        return xmlText(e.name);
      case "getcontentlength":
        return e.folder ? null : String(e.size);
      case "getcontenttype":
        return e.folder ? null : xmlText(e.type);
      case "getetag":
        return e.etag && xmlText(e.etag);
      case "getlastmodified":
        return e.modified ? new Date(e.modified).toUTCString() : null;
      case "creationdate":
        return e.created ? new Date(e.created).toISOString().replace(/\.\d+Z$/, "Z") : null;
      case "supportedlock":
        return e.resource ? SUPPORTED_LOCKS : "";
      case "lockdiscovery":
        return [...above.filter((l) => l.resource !== e.resource), ...(locks.get(e.resource) || [])].map((l) => activeLock(l)).join("");
      case "quota-available-bytes":
        return e.folder && quota ? String(quota.free) : null;
      case "quota-used-bytes":
        return e.folder && quota ? String(quota.used) : null;
      default:
        return null;
    }
  };
  const propstat = (props: string[], status: string) => (props.length ? `<d:propstat><d:prop>${props.join("")}</d:prop><d:status>HTTP/1.1 ${status}</d:status></d:propstat>` : "");
  return xml(
    207,
    multistatus(
      entries.map((e) => {
        const found: string[] = [],
          missing: string[] = [];
        for (const p of wanted ?? ALWAYS.map((name) => ({ ns: DAV_NS, name }))) {
          const text = p.ns === DAV_NS ? value(e, p.name) : null;
          if (text !== null) found.push(namesOnly || !text ? `<d:${p.name}/>` : `<d:${p.name}>${text}</d:${p.name}>`);
          else if (wanted) missing.push(emptyElement(p.ns, p.name));
        }
        return `<d:response><d:href>${xmlText(hrefOf(e.segments, e.folder))}</d:href>${propstat(found, "200 OK") || (missing.length ? "" : propstat([" "], "200 OK"))}${propstat(missing, "404 Not Found")}</d:response>`;
      }),
    ),
  );
}
// Finder asks for it with every folder: remembered for a minute.
const quotas = new Map<string, { until: number; value: { free: number; used: number } | null }>();
async function quotaOf(ctx: Context, spot: Spot) {
  if (!("space" in spot)) return null;
  const key = `${ctx.user.id}/${spot.space.workspaceId}`;
  const known = quotas.get(key);
  if (known && known.until > Date.now()) return known.value;
  const { freeBytes, usedBytes } = await treeLimits(ctx.user, spot.space.workspaceId).then((l) => ({ freeBytes: l.freeBytes, usedBytes: l.usedBytes }));
  const value = freeBytes === null ? null : { free: freeBytes, used: usedBytes };
  if (quotas.size > 1000) quotas.clear();
  quotas.set(key, { until: Date.now() + 60_000, value });
  return value;
}

// Nothing is kept: the times Windows and macOS set after a copy are
// acknowledged, or the copy counts as failed; everything else is refused.
const isSystemProperty = (ns: string) => ns.startsWith("urn:schemas-microsoft-com:") || ns.startsWith("http://www.apple.com/");
async function proppatch(ctx: Context) {
  const body = await xmlBody(ctx);
  if (!body || body.ns !== DAV_NS || body.name !== "propertyupdate") return refuse(400);
  const spot = await locate(ctx, ctx.segments);
  if (spot.kind === "missing" || spot.kind === "none" || (spot.kind === "scratch" && !spot.entry)) return refuse(404);
  await requireConditions(ctx, spot);
  await requireFree(ctx, spot);
  const names = body.children.filter((c) => c.ns === DAV_NS && (c.name === "set" || c.name === "remove")).flatMap((c) => childOf(c, "prop")?.children ?? []);
  const refused = names.filter((p) => !isSystemProperty(p.ns));
  // All or none (RFC 4918, 9.2).
  const others = names.filter((p) => isSystemProperty(p.ns));
  const propstat = (props: XmlElement[], status: string, extra = "") => (props.length ? `<d:propstat><d:prop>${props.map((p) => emptyElement(p.ns, p.name)).join("")}</d:prop><d:status>HTTP/1.1 ${status}</d:status>${extra}</d:propstat>` : "");
  return xml(
    207,
    multistatus([
      `<d:response><d:href>${xmlText(hrefOf(ctx.segments, spot.kind === "folder" || spot.kind === "space" || spot.kind === "root"))}</d:href>${propstat(refused, "403 Forbidden", "<d:error><d:cannot-modify-protected-property/></d:error>")}${propstat(others, refused.length ? "424 Failed Dependency" : "200 OK")}</d:response>`,
    ]),
  );
}

// ---- The request ----

type MethodHandler = { run: (ctx: Context) => Promise<Response>; writes?: true };
const HANDLERS = new Map<string, MethodHandler>([
  ["GET", { run: read }],
  ["HEAD", { run: read }],
  ["PROPFIND", { run: propfind }],
  ["PUT", { run: put, writes: true }],
  ["DELETE", { run: remove, writes: true }],
  ["MKCOL", { run: makeFolder, writes: true }],
  ["COPY", { run: transfer, writes: true }],
  ["MOVE", { run: transfer, writes: true }],
  ["PROPPATCH", { run: proppatch, writes: true }],
  ["LOCK", { run: lock, writes: true }],
  ["UNLOCK", { run: unlock, writes: true }],
]);
const said = async (ctx: Context, message: string) => localizedMessage(message, await userLocale(ctx.user.id));
// "Speicherkontingent des Arbeitsbereichs …" and "Dein Speicher …" (413 in
// the app) are 507 here; its 409 would say that a folder is missing.
const QUOTA_FULL = /^(?:Speicherkontingent|Dein Speicher)/;
const statusOf = (error: HttpError) => (error.status === 413 && QUOTA_FULL.test(error.message) ? 507 : error.message === NAME_TAKEN ? 412 : error.status === 409 || error.status === 423 ? 403 : error.status);

const CHALLENGE = { "WWW-Authenticate": 'Basic realm="K-Note", charset="UTF-8"' };
export async function handleWebdav(req: Request): Promise<Response> {
  if (!(await webdavOn())) return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const method = (req.method === "POST" && req.headers.get(WEBDAV_METHOD_HEADER)) || req.method;
  let ctx: Context | null = null;
  try {
    const access = await webdavAccess(req.headers);
    // Asked before anyone signs in. A drive that only reads has no locks:
    // Finder then connects it as read-only.
    if (method === "OPTIONS") return plain(200, { DAV: access && !access.write ? "1" : "1, 2", Allow: access && !access.write ? READS : `${READS}, ${WRITES}`, "Accept-Ranges": "bytes" });
    if (!access) return plain(401, CHALLENGE);
    const handler = HANDLERS.get(method);
    if (!handler) return plain(405, { Allow: `${READS}, ${WRITES}` });
    const header = req.headers.get("if");
    const lists = header === null ? null : (parseIf(decodeHeaderText(header)) ?? refuse(400));
    const current: Context = {
      req,
      method,
      access,
      user: access.user,
      windows: /Microsoft-WebDAV|Windows/i.test(req.headers.get("user-agent") || ""),
      segments: pathSegments(new URL(req.url).pathname),
      lists,
      tokens: lockTokens(lists),
      seen: { folders: new Map() },
    };
    ctx = current;
    if (handler.writes) {
      if (!access.write) refuse(403, WEBDAV_TEXTS.readOnly);
      const moving = await readOnlyRefusal(WEBDAV_PATH);
      if (moving) refuse(403, moving);
    }
    return await withContentLocale(await userLocale(access.user.id), async () => await withReadMemo(async () => await handler.run(current)));
  } catch (error) {
    return await answerError(error, ctx, req);
  }
}
async function answerError(error: Parameters<typeof errorText>[0], ctx: Context | null, req: Request): Promise<Response> {
  if (req.signal?.aborted) return plain(400);
  // Many clients read an answer only once they have sent everything.
  if (req.body && !req.bodyUsed) discardBody(req.body.getReader()).catch(console.error);
  const status = error instanceof Refused ? error.status : error instanceof HttpError ? statusOf(error) : error instanceof z.ZodError ? 400 : serverError(error);
  if (status === 500) console.error("WebDAV:", errorText(error));
  const known = error instanceof Refused || error instanceof HttpError ? error.message : "";
  const message = known && ctx ? await said(ctx, known) : known && localizedMessage(known, "en");
  const given = error instanceof Refused ? error.headers : undefined;
  const headers = status === 401 ? { ...given, ...CHALLENGE } : { ...given };
  const condition = error instanceof Refused ? error.condition : "";
  return message || condition ? xml(status, errorBody(message, condition), headers) : plain(status, headers);
}
