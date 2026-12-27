// Versions of a file (#1659): its content is replaced, its address
// (/api/files/<id>) stays, and so does everything that shows it. The earlier
// contents are kept with who, when and size, and can be downloaded,
// previewed and brought back.
//
// One function replaces a file's content, whoever asks: replaceFileContent.
// The upload (purpose "version", lib/upload-request.ts), restoring, the API
// and MCP use it; saving from an editor and over WebDAV can use it too
// (`session`: the saves of one editing session become one version;
// `expected`: refused with 409 when someone else was faster).
//
// Storage: a content is written once under a key of its own and never
// changed (files.content_key, file_versions.content_key; a file never
// replaced has its id as the key). So the new content is complete – on disk
// and, in cluster mode, in the bucket – before one transaction switches to
// it; a reader gets the old one or the new one, never a half. Refused or
// failed, only the new key is removed. Two people at once take turns
// (lockFor): both contents are kept, the later one is the current.
//
// Rights: whoever may rename the file or move it to the trash
// (lib/file-rename-server.ts) – also for the list and the earlier contents.
// Readers, share links and publications see the current content only, and
// nothing tells them that there are others.
//
// Annotations of a PDF (lib/ink-store.ts) belong to the content they were
// drawn on: they move to the version with it, the new one starts without,
// and restoring brings them back.
import { copyFile } from "node:fs/promises";
import { linkSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { all, audit, id, lockFor, nowText, one, run, sql, transaction } from "./db";
import { HttpError } from "./auth";
import { isEncryptedPage } from "./e2ee-server";
import { readableFile, type StoredFile } from "./file-access";
import { extensionOf, sameFileKind, versionName } from "./file-kinds";
import { addFormerName } from "./file-live-names";
import { sha256File } from "./file-hashes";
import { afterTransaction } from "./db-driver/context";
import { fileChange, markFileShown } from "./file-rename-server";
import { uploadPlaceholder } from "./image-placeholders";
import { ownOfficeEdits } from "./office-edit";
import { quotaCheckpoint } from "./instance-ops";
import { instanceSettings } from "./instance-settings";
import { localContent, publishUpload, unpublishUpload, uploadPath, uploadsDir } from "./storage";
import type { Identity, Page } from "./types";
import { userStorageCheckpoint } from "./user-limits";
import { pagesChanged } from "./workspace-live";
import { requireModuleIn } from "./workspace-modules";

// Annotations were all rubbed out again: the row stays, without items.
const INKED = `data NOT LIKE '%"pages":{}%'`;
export const VERSION_CHAT = "Dateien aus dem Chat haben keine Versionen.";
export const VERSION_ENCRYPTED = "In verschlüsselten Bereichen haben nur Dateien in Ordnern Versionen.";
export const VERSION_ATTACHED = "Diese Datei gehört zu einer Aufnahme, einem Clip oder einem Kommentar und lässt sich nicht ersetzen.";
export const VERSION_NOTEBOOK = "Dateien eines Notizbuchs lassen sich nicht ersetzen: Seine Blätter beziehen sich auf die Seiten der Datei.";
export const VERSION_KIND = "Eine neue Version muss dieselbe Art von Datei sein, zum Beispiel ein PDF für ein PDF oder ein Bild für ein Bild. Lade die Datei sonst als eigene Datei hoch.";
export const VERSION_CONFLICT = "Die Datei wurde inzwischen von jemand anderem geändert. Lade sie neu und versuche es noch einmal.";
export const VERSION_MISSING = "Diese Version gibt es nicht mehr.";

export type VersionBlock = "chat" | "encrypted" | "locked" | "read-only" | "attached" | "notebook";
const REFUSALS: Record<VersionBlock, [number, string]> = {
  chat: [409, VERSION_CHAT],
  encrypted: [409, VERSION_ENCRYPTED],
  locked: [409, "Diese Seite ist schreibgeschützt."],
  "read-only": [403, "Keine Berechtigung für diese Seite."],
  attached: [409, VERSION_ATTACHED],
  notebook: [409, VERSION_NOTEBOOK],
};

type FileRow = {
  id: string;
  page_id: string;
  name: string;
  mime: string;
  size: number;
  created_by: string | null;
  created_at: string;
  width: number | null;
  height: number | null;
  thumbhash: string | null;
  sha256: string | null;
  former_names: string | null;
  in_folder: number;
  content_key: string | null;
  version: number;
  version_session: string | null;
  // Its name and type, encrypted (#1662, lib/e2ee-folders.ts).
  cipher: string | null;
};
type VersionRow = {
  id: string;
  file_id: string;
  version: number;
  content_key: string;
  name: string;
  mime: string;
  size: number;
  sha256: string | null;
  width: number | null;
  height: number | null;
  thumbhash: string | null;
  credit: string | null;
  created_by: string | null;
  created_at: string;
  replaced_at: number;
  cipher: string | null;
};

// How many earlier versions a file keeps (0: none) and for how many days
// after they were replaced (0: no limit) – Administration → Limits.
export async function versionLimits() {
  const s = await instanceSettings();
  return { max: s.fileVersionsMax, days: s.fileVersionsDays };
}

// A file that is part of something else with its content: a clip and a
// recording have their transcript and times, a comment its author's words.
async function attached(file: { id: string; page_id: string }) {
  const pattern = `%${file.id}%`;
  return !!(await one(
    `SELECT 1 FROM video_clips WHERE file_id=? UNION ALL SELECT 1 FROM notebook_recordings WHERE file_id=?
     UNION ALL SELECT 1 FROM call_recordings WHERE file_id=? UNION ALL SELECT 1 FROM chat_attachments WHERE file_id=?
     UNION ALL SELECT 1 FROM comments WHERE page_id=? AND rich_body LIKE ?
     UNION ALL SELECT 1 FROM inline_messages m JOIN inline_threads t ON t.id=m.thread_id WHERE t.page_id=? AND m.rich_body LIKE ? LIMIT 1`,
    file.id,
    file.id,
    file.id,
    file.id,
    file.page_id,
    pattern,
    file.page_id,
    pattern,
  ));
}
// The file, its page and why this person may not replace its content (null:
// they may). Missing for them as for every other change of it.
export async function versionChange(user: Identity, fileId: string): Promise<{ file: { id: string }; page: Page | null; blocked: VersionBlock | null }> {
  const { file, page, fixed, blocked: refused } = await fileChange(user, fileId);
  // Encrypted on the device, a folder's file keeps its versions there too.
  const blocked = refused === "encrypted" && file.in_folder && file.cipher ? fixed! : refused;
  if (blocked || !page) return { file, page, blocked: blocked ?? "read-only" };
  if (page.kind === "notebook") return { file, page, blocked: "notebook" };
  return { file, page, blocked: (await attached({ id: file.id, page_id: page.id })) ? "attached" : null };
}
export async function requireVersionChange(user: Identity, fileId: string): Promise<{ page: Page }> {
  const { page, blocked } = await versionChange(user, fileId);
  if (blocked || !page) {
    const [status, message] = REFUSALS[blocked ?? "read-only"];
    throw new HttpError(status, message);
  }
  if (user.apiScope === "read") throw new HttpError(403, "Dieses API-Token darf nur lesen.");
  return { page };
}

export const fileRow = async (fileId: string) => await one<FileRow>("SELECT * FROM files WHERE id=?", fileId);

export type NewContent = {
  // A complete file next to the uploads folder; moved into place, removed on
  // a refusal by whoever made it.
  path: string;
  name: string;
  mime: string;
  size: number;
  sha256?: string | null;
  // Its hash as it was sent, when a photo lost its location (#1660).
  sourceSha256?: string | null;
};
export type ReplaceOptions = {
  // The version the change is based on: another current one is refused (409).
  expected?: number | null;
  // Saves of one editing session (an id the editor keeps): while the current
  // content is of the same session, the next save takes its place instead of
  // adding a version. Never over annotations.
  session?: string | null;
  // The version that is brought back (restoreFileVersion).
  restore?: VersionRow;
  // Saved under the same name over WebDAV (#1663): what the file is follows
  // from its extension, whatever its content is just now (empty, for one).
  sameName?: boolean;
  // Of a file in an encrypted folder (#1662): what goes with the content.
  cipher?: string;
};
export type Replaced = { id: string; url: string; name: string; mime: string; size: number; version: number; unchanged?: boolean; placeholder?: { w: number; h: number; hash?: string } };

// The new content of a file. Every path that changes one ends here.
export async function replaceFileContent(user: Identity, fileId: string, next: NewContent, options: ReplaceOptions = {}): Promise<Replaced> {
  const { page: owner } = await requireVersionChange(user, fileId);
  const sha256 = next.sha256 ?? (await sha256File(next.path));
  const restore = options.restore;
  const encrypted = await isEncryptedPage(owner);
  if (encrypted && !options.cipher) throw new HttpError(409, VERSION_ENCRYPTED);
  const placeholder = encrypted ? null : restore ? { width: restore.width, height: restore.height, hash: restore.thumbhash } : await uploadPlaceholder(next.mime, owner.id, { size: next.size, read: () => readFileSync(next.path) });
  const key = id();
  const path = uploadPath(key);
  mkdirSync(uploadsDir(), { recursive: true });
  linkSync(next.path, path);
  const discard = async () => {
    rmSync(path, { force: true });
    await unpublishUpload(key).catch(() => {});
  };
  const changed = new Set<string>();
  let result: Replaced;
  try {
    await publishUpload(key);
    result = await transaction(async () => {
      // One change of a file at a time; what follows sees the one before.
      await lockFor(`file:${fileId}`);
      // Asked again: moved, locked or trashed while the content was sent.
      const { page } = await requireVersionChange(user, fileId);
      const file = await one<FileRow>(`SELECT * FROM files WHERE id=?${sql.forUpdate()}`, fileId);
      if (!file) throw new HttpError(404, "Datei fehlt.");
      // Never the one kind of content over the other.
      if (!!file.cipher !== encrypted) throw new HttpError(409, VERSION_CONFLICT);
      if (options.expected !== undefined && options.expected !== null && options.expected !== file.version) throw new HttpError(409, VERSION_CONFLICT);
      if (!restore && !options.sameName && !sameFileKind(file, next)) throw new HttpError(409, VERSION_KIND);
      // The same content again (a save without a change): nothing to keep.
      if (!restore && file.sha256 && file.sha256 === sha256 && Number(file.size) === next.size) return { ...answer(file), unchanged: true };
      if (file.in_folder) await requireModuleIn("folders", page.workspace_id);
      const quota = await quotaCheckpoint(page.workspace_id);
      const storage = await userStorageCheckpoint(user);

      const inked = !!(await one("SELECT 1 FROM file_ink WHERE file_id=?", file.id));
      const versionId = await keepCurrent(file);
      const collapsed = !!options.session && file.version_session === options.session && !inked;
      if (collapsed) await run("DELETE FROM file_versions WHERE id=?", versionId);

      let name = versionName(file.name || "Datei", next.name);
      if (encrypted) name = file.name;
      else if (file.in_folder && name !== file.name) name = await (await import("./folders")).nameInFolder(page.id, name, file.id);
      await run(
        `UPDATE files SET content_key=?,version=version+1,content_at=?,version_session=?,name=?,former_names=?,mime=?,size=?,sha256=?,source_sha256=?,created_by=?,created_at=?,width=?,height=?,thumbhash=? WHERE id=?`,
        key,
        Date.now(),
        options.session ?? null,
        name,
        name === file.name ? file.former_names : addFormerName(file.former_names, file.name || "", name),
        next.mime,
        next.size,
        sha256,
        next.sourceSha256 ?? null,
        user.id,
        nowText(),
        placeholder?.width ?? null,
        placeholder?.height ?? null,
        placeholder ? placeholder.hash : "",
        file.id,
      );
      if (restore) await bringBack(file.id, restore);
      if (encrypted) {
        await run("UPDATE files SET cipher=? WHERE id=?", options.cipher!, file.id);
        // The picture showed the content before; the device sends a new one.
        await run("DELETE FROM e2ee_file_thumbs WHERE file_id=?", file.id);
      }
      // Read anew from the content in the background (lib/file-text.ts).
      await run("DELETE FROM file_texts WHERE file_id=?", file.id);
      const { max } = await versionLimits();
      await run("DELETE FROM file_versions WHERE file_id=? AND id NOT IN (SELECT id FROM file_versions WHERE file_id=? ORDER BY version DESC LIMIT ?)", file.id, file.id, max);
      // Only growth counts: a content that takes the place of a larger one fits.
      await quota();
      await storage();
      if (file.in_folder) await (await import("./folders")).folderEdited(user, page.id);
      for (const pageId of await markFileShown(file.id, page)) changed.add(pageId);
      await audit(user.id, restore ? "file.versionRestored" : "file.version", file.id, restore ? `${name} (${restore.version})` : name);
      return answer((await fileRow(file.id))!);
    }, user);
  } catch (error) {
    await discard();
    throw error;
  }
  if (result.unchanged) await discard();
  else {
    pagesChanged(changed);
    // Whoever has it open in Flowplan's own editor hears of it at once.
    if (ownOfficeEdits(extensionOf(result.name))) afterTransaction(async () => await (await import("./office-live")).officeFileReplaced(fileId));
  }
  rmSync(next.path, { force: true });
  return result;
}
// A content that never was the current one: what somebody wrote in the office
// editor (`by`) while another version took the file's place
// (lib/office-live.ts). It joins the earlier versions, right behind the
// current content, which gets the next number for it. `begin` runs first in
// the same transaction. false: this instance keeps no versions.
export async function keepAsVersion(user: Identity, fileId: string, content: { path: string; size: number }, by: string | null, begin: () => Promise<unknown>): Promise<boolean> {
  await requireVersionChange(user, fileId);
  if (!(await versionLimits()).max) return false;
  const sha256 = await sha256File(content.path);
  const key = id();
  mkdirSync(uploadsDir(), { recursive: true });
  linkSync(content.path, uploadPath(key));
  try {
    await publishUpload(key);
    await transaction(async () => {
      await begin();
      await lockFor(`file:${fileId}`);
      const { page } = await requireVersionChange(user, fileId);
      const file = await one<FileRow>(`SELECT * FROM files WHERE id=?${sql.forUpdate()}`, fileId);
      if (!file) throw new HttpError(404, "Datei fehlt.");
      const quota = await quotaCheckpoint(page.workspace_id);
      const storage = await userStorageCheckpoint(user);
      await run("UPDATE files SET version=version+1 WHERE id=?", fileId);
      await run(
        "INSERT INTO file_versions(id,file_id,version,content_key,name,mime,size,sha256,thumbhash,created_by,created_at,replaced_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
        id(),
        fileId,
        file.version,
        key,
        file.name,
        file.mime,
        content.size,
        sha256,
        "",
        by ?? user.id,
        nowText(),
        Date.now(),
      );
      const { max } = await versionLimits();
      await run("DELETE FROM file_versions WHERE file_id=? AND id NOT IN (SELECT id FROM file_versions WHERE file_id=? ORDER BY version DESC LIMIT ?)", fileId, fileId, max);
      await quota();
      await storage();
      await audit(user.id, "file.version", fileId, file.name);
      afterTransaction(() => pagesChanged([page.id]));
    }, user);
  } catch (error) {
    rmSync(uploadPath(key), { force: true });
    await unpublishUpload(key).catch(() => {});
    throw error;
  }
  return true;
}
const answer = (file: FileRow): Replaced => ({
  id: file.id,
  url: `/api/files/${file.id}`,
  name: file.name,
  mime: file.mime,
  size: Number(file.size),
  version: Number(file.version),
  ...(file.width && file.height ? { placeholder: { w: file.width, h: file.height, ...(file.thumbhash ? { hash: file.thumbhash } : {}) } } : {}),
});

// The current content becomes an earlier version: its facts, its
// attribution and its annotations with every saved state.
async function keepCurrent(file: FileRow) {
  const versionId = id();
  const credit = await one<Record<string, string>>("SELECT provider,author,author_url,source_url,title,license,license_url FROM file_credits WHERE file_id=?", file.id);
  await run(
    `INSERT INTO file_versions(id,file_id,version,content_key,name,mime,size,sha256,width,height,thumbhash,credit,created_by,created_at,replaced_at,cipher) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    versionId,
    file.id,
    file.version,
    file.content_key ?? file.id,
    file.name || "Datei",
    file.mime || "application/octet-stream",
    Number(file.size || 0),
    file.sha256 || null,
    file.width,
    file.height,
    file.thumbhash,
    credit ? JSON.stringify(credit) : null,
    file.created_by,
    file.created_at,
    Date.now(),
    file.cipher,
  );
  await run("DELETE FROM file_credits WHERE file_id=?", file.id);
  const ink = await one<{ version: number; data: string; text: string; recognized: string; updated_by: string | null; updated_at: number }>("SELECT version,data,text,recognized,updated_by,updated_at FROM file_ink WHERE file_id=?", file.id);
  if (ink) {
    await run("INSERT INTO file_version_ink(version_id,version,data,text,recognized,created_by,created_at) VALUES(?,?,?,?,?,?,?)", versionId, ink.version, ink.data, ink.text, ink.recognized, ink.updated_by, ink.updated_at);
    await run(
      "INSERT INTO file_version_ink(version_id,version,data,created_by,created_at) SELECT ?,version,data,created_by,created_at FROM file_ink_versions WHERE file_id=? AND version<>?",
      versionId,
      file.id,
      ink.version,
    );
    await run("DELETE FROM file_ink WHERE file_id=?", file.id);
  }
  await run("DELETE FROM file_ink_versions WHERE file_id=?", file.id);
  return versionId;
}
// What a restored version had besides its content.
async function bringBack(fileId: string, version: VersionRow) {
  if (version.credit) {
    const c = JSON.parse(version.credit) as Record<string, string>;
    await run(
      "INSERT INTO file_credits(file_id,created_at,provider,author,author_url,source_url,title,license,license_url) VALUES(?,?,?,?,?,?,?,?,?)",
      fileId,
      Date.now(),
      ...["provider", "author", "author_url", "source_url", "title", "license", "license_url"].map((k) => c[k] ?? ""),
    );
  }
  const newest = "version=(SELECT MAX(version) FROM file_version_ink WHERE version_id=?)";
  await run(
    `INSERT INTO file_ink(file_id,data,text,recognized,version,updated_by,updated_at) SELECT ?,data,text,recognized,version,created_by,created_at FROM file_version_ink WHERE version_id=? AND ${newest}`,
    fileId,
    version.id,
    version.id,
  );
  await run("INSERT INTO file_ink_versions(file_id,version,data,created_by,created_at) SELECT ?,version,data,created_by,created_at FROM file_version_ink WHERE version_id=?", fileId, version.id);
}

const versionRow = async (fileId: string, versionId: string) => await one<VersionRow>("SELECT * FROM file_versions WHERE id=? AND file_id=?", versionId, fileId);

// An earlier version becomes the current content again – as a new version:
// what was current is kept, and so is the one brought back.
export async function restoreFileVersion(user: Identity, fileId: string, versionId: string, expected?: number | null, sealed?: unknown): Promise<Replaced> {
  const { page } = await requireVersionChange(user, fileId);
  // Its name of now with the type of then, encrypted on the device (#1662).
  const cipher = (await isEncryptedPage(page)) ? await (await import("./e2ee-folders")).fileCipher(user, page, sealed) : undefined;
  const version = await versionRow(fileId, versionId);
  if (!version) throw new HttpError(404, VERSION_MISSING);
  const source = await localContent(version.content_key);
  if (!source) throw new HttpError(404, "Datei fehlt.");
  // A copy: contents are deleted by their key, each on its own.
  const { incomingDir } = await import("./multipart-stream");
  const dir = incomingDir(uploadsDir());
  mkdirSync(dir, { recursive: true });
  const path = `${dir}/${id()}.restore`;
  try {
    await copyFile(source, path);
    return await replaceFileContent(user, fileId, { path, name: version.name, mime: version.mime, size: statSync(path).size, sha256: version.sha256 }, { expected, restore: version, cipher });
  } finally {
    rmSync(path, { force: true });
  }
}

// One earlier version, for good. Never the current content.
export async function deleteFileVersion(user: Identity, fileId: string, versionId: string) {
  const { page } = await requireVersionChange(user, fileId);
  const version = await versionRow(fileId, versionId);
  if (!version) throw new HttpError(404, VERSION_MISSING);
  await transaction(async () => {
    await run("DELETE FROM file_versions WHERE id=?", version.id);
    await audit(user.id, "file.versionDeleted", fileId, `${version.name} (${version.version})`);
  }, user);
  pagesChanged([page.id]);
  return { ok: true };
}

export type FileVersion = {
  // Of an earlier version (?fileVersion= of the file's addresses, restore,
  // delete); the current one has none.
  id: string | null;
  version: number;
  name: string;
  mime: string;
  size: number;
  createdAt: string;
  createdBy: { id: string; name: string } | null;
  // Sent through a link to collect files (#1661): the name given there.
  sentBy?: string;
  // Drawn on: its annotations come back with it.
  annotated: boolean;
  url: string;
  // Its name and type, encrypted (#1662).
  cipher?: string;
};
export type FileVersions = {
  id: string;
  name: string;
  mime: string;
  version: number;
  // Not while the page is locked: the list is there, changes wait.
  canChange: boolean;
  // The current one first, then the earlier ones, newest first.
  versions: FileVersion[];
  // Other pages that show the file (their readers see a new version too).
  linkedPages: number;
  limits: { max: number; days: number };
};
export async function listFileVersions(user: Identity, fileId: string): Promise<FileVersions> {
  const { blocked } = await versionChange(user, fileId);
  if (blocked) {
    const [status, message] = REFUSALS[blocked];
    // A locked page keeps its list: only the changes wait.
    if (blocked !== "locked" || !(await mayListLocked(user, fileId))) throw new HttpError(status, message);
  }
  const file = (await fileRow(fileId))!;
  const rows = await all<VersionRow & { person: string | null; inked: number }>(
    `SELECT v.*,u.name person,(SELECT COUNT(*) FROM file_version_ink i WHERE i.version_id=v.id AND i.version=(SELECT MAX(n.version) FROM file_version_ink n WHERE n.version_id=v.id) AND ${INKED}) inked
     FROM file_versions v LEFT JOIN users u ON u.id=v.created_by WHERE v.file_id=? ORDER BY v.version DESC`,
    fileId,
  );
  const person = file.created_by ? await one<{ name: string }>("SELECT name FROM users WHERE id=?", file.created_by) : undefined;
  // The first version of a file somebody without an account sent: theirs,
  // not the link's owner's.
  const sender = await one<{ name: string }>("SELECT v.name FROM collect_files c JOIN collect_visits v ON v.id=c.visit_id WHERE c.file_id=?", file.id);
  const by = (version: number, id: string | null, name: string | null | undefined) =>
    sender && version === 1 ? { createdBy: null, sentBy: sender.name } : { createdBy: id ? { id, name: name || "" } : null };
  const url = `/api/files/${file.id}`;
  const linked = await one<{ n: number }>("SELECT COUNT(DISTINCT page_id) n FROM file_links WHERE file_id=? AND page_id<>?", file.id, file.page_id);
  return {
    id: file.id,
    name: file.name,
    mime: file.mime,
    version: Number(file.version),
    canChange: !blocked,
    versions: [
      {
        id: null,
        version: Number(file.version),
        name: file.name,
        mime: file.mime,
        size: Number(file.size),
        createdAt: file.created_at,
        ...by(Number(file.version), file.created_by, person?.name),
        annotated: !!(await one(`SELECT 1 FROM file_ink WHERE file_id=? AND ${INKED}`, file.id)),
        url,
        ...(file.cipher ? { cipher: file.cipher } : {}),
      },
      ...rows.map((v) => ({
        id: v.id,
        version: Number(v.version),
        name: v.name,
        mime: v.mime,
        size: Number(v.size),
        createdAt: v.created_at,
        ...by(Number(v.version), v.created_by, v.person),
        annotated: Number(v.inked) > 0,
        url: `${url}?fileVersion=${v.id}`,
        ...(v.cipher ? { cipher: v.cipher } : {}),
      })),
    ],
    linkedPages: Number(linked?.n || 0),
    limits: await versionLimits(),
  };
}
// The lock hides nothing from those who could edit the page without it.
async function mayListLocked(user: Identity, fileId: string) {
  const page = await one<Page>("SELECT p.* FROM pages p JOIN files f ON f.page_id=p.id WHERE f.id=?", fileId);
  return !!page && (await (await import("./media-library")).mayDeleteFiles(user, { ...page, locked: 0 } as unknown as Page));
}

// The file a request reads: its current content, or with ?fileVersion=<id>
// an earlier one – only for those who may see the list.
export async function requestedFile(req: Request, user: Identity, fileId: string): Promise<StoredFile> {
  const versionId = new URL(req.url, "http://localhost").searchParams.get("fileVersion");
  return versionId === null ? await readableFile(user, fileId) : await fileVersionContent(user, fileId, versionId);
}
export async function fileVersionContent(user: Identity, fileId: string, versionId: string): Promise<StoredFile> {
  await readableFile(user, fileId);
  const { page, blocked } = await versionChange(user, fileId);
  if (blocked && !(blocked === "locked" && (await mayListLocked(user, fileId)))) throw new HttpError(404, VERSION_MISSING);
  const version = await versionRow(fileId, versionId);
  if (!version || !page) throw new HttpError(404, VERSION_MISSING);
  return { id: fileId, page_id: page.id, name: version.name, mime: version.mime, content_key: version.content_key };
}
// The annotations of an earlier version, read-only.
export async function versionInkData(user: Identity, fileId: string, versionId: string) {
  await fileVersionContent(user, fileId, versionId);
  return await one<{ version: number; data: string; recognized: string; created_by: string | null; created_at: number }>(
    "SELECT version,data,recognized,created_by,created_at FROM file_version_ink WHERE version_id=? ORDER BY version DESC LIMIT 1",
    versionId,
  );
}

// folder.sameNames: which of these names a folder already has (the question
// before an upload into it, #1659), with what a new version would need.
export type SameName = { name: string; file: { id: string; name: string; mime: string; version: number; annotated: boolean; replaceable: boolean } };
export async function sameNames(user: Identity, input: Record<string, unknown>): Promise<{ files: SameName[]; limits: { max: number; days: number } }> {
  const { z } = await import("zod");
  const body = z.object({ pageId: z.uuid(), names: z.array(z.string().min(1).max(1000)).min(1).max(1000) }).parse(input);
  const { requireFolder } = await import("./folders");
  const page = await requireFolder(user, body.pageId, true);
  const { sanitizeFileName } = await import("./file-name");
  const files: SameName[] = [];
  for (const name of new Set(body.names)) {
    const file = await one<FileRow & { inked: number }>(
      `SELECT f.*,(SELECT COUNT(*) FROM file_ink i WHERE i.file_id=f.id AND ${INKED}) inked FROM files f WHERE f.page_id=? AND f.in_folder=1 AND f.deleted_at IS NULL AND lower(f.name)=lower(?) LIMIT 1`,
      page.id,
      sanitizeFileName(name),
    );
    if (file) files.push({ name, file: { id: file.id, name: file.name, mime: file.mime, version: Number(file.version), annotated: Number(file.inked) > 0, replaceable: !(await versionChange(user, file.id)).blocked } });
  }
  return { files, limits: await versionLimits() };
}

// The round (lib/version-history.ts, retention): what is too old or more
// than a file may keep. Never a current content: that is no row here.
export async function pruneFileVersions(now = Date.now(), batch = 500) {
  const { max, days } = await versionLimits();
  let removed = 0;
  for (;;) {
    const rows = await all<{ id: string }>(
      `SELECT id FROM (SELECT id,replaced_at,ROW_NUMBER() OVER (PARTITION BY file_id ORDER BY version DESC) nr FROM file_versions) v WHERE nr>? OR replaced_at<? LIMIT ?`,
      max,
      days ? now - days * 86_400_000 : 0,
      batch,
    );
    if (!rows.length) return removed;
    await transaction(async () => {
      await run(`DELETE FROM file_versions WHERE id IN ${sql.jsonValues()}`, JSON.stringify(rows.map((r) => r.id)));
    });
    removed += rows.length;
    if (rows.length < batch) return removed;
  }
}

