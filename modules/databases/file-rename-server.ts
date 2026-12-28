// file.rename (#1138, modules/files/file-rename.ts): a new stored name for an
// uploaded file, its extension kept. Content, id, address
// (/api/files/<id>), rights, links from other pages (modules/files/file-links.ts) and
// share links stay as they were; downloads (Content-Disposition), the media
// library, search, file cards and every export read files.name and so show
// the new name.
//
// Blocks that show the file under its name – a file card's title, an
// image's alternative text, a link whose text is the name – read the
// current name when they are shown (#1143, modules/files/file-live-names.ts): no
// document changes, the pages keep their "changed" time. The old name is
// kept in files.former_names, so a block still stored with it counts as
// showing the name; a block someone gave a label of their own keeps it.
// The pages that hold or show the file are signalled
// (modules/workspaces/workspace-live.ts), so open editors, database views, viewers and the
// media library show the new name, and their search entries are renewed.
//
// Rights: the same as moving the file to the trash (modules/files/file-trash.ts) –
// editing the page that holds it, full members only, not on a locked page;
// a file of a record hidden from the person or of a journal behind a PIN
// is missing for them. Files of end-to-end encrypted spaces carry their
// name inside the encrypted content (modules/auth/e2ee.ts encryptFile), out of the
// server's reach: refused. Files of chat messages (#951) belong to their
// message: refused too.
import { z } from "zod";
import { all, audit, one, run, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/workspaces/page-lock-check";
import { hiddenFileIds } from "./row-files";
import { fileContainers } from "@/modules/files/file-containers";
import { mayDeleteFiles } from "@/modules/files/media-library";
import { readableFile } from "@/modules/files/file-access";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { pagesChanged } from "@/modules/workspaces/workspace-live";
import { renamedFileName, wholeFileName, type FileNameProblem } from "@/modules/files/file-rename";
import { addFormerName } from "@/modules/files/file-live-names";
import type { Identity, Page } from "@/modules/shared/types";
import type { CommandRunner } from "@/modules/platform/command-runner";

// The server's words for modules/files/file-rename.ts's problems (English in
// modules/i18n/i18n-errors.ts).
const PROBLEMS = {
  empty: "Bitte gib einen Namen ein.",
  characters: "Der Name darf keine Schrägstriche (/ oder \\) und keine Steuerzeichen enthalten.",
  dot: "Der Name darf nicht mit einem Punkt beginnen.",
  long: "Der Name darf höchstens 200 Zeichen lang sein (mit Endung).",
} satisfies Record<FileNameProblem, string>;
export const RENAME_ENCRYPTED = "In verschlüsselten Bereichen lassen sich Dateien nicht umbenennen.";
export const RENAME_CHAT = "Dateien aus dem Chat lassen sich nicht umbenennen.";
export const NAME_TAKEN = "In diesem Ordner gibt es schon eine Datei mit diesem Namen.";

type FileRow = { id: string; page_id: string | null; name: string; deleted_at: string | null; chat_channel_id: string | null; former_names: string | null; in_folder: number; cipher: string | null };

// Why this person may not rename the file, or null; the file and its page.
// The same for its content (#1659, modules/file-versions/file-versions.ts).
export async function fileChange(user: Identity, fileId: string) {
  const file = await one<FileRow>("SELECT id,page_id,name,deleted_at,chat_channel_id,former_names,in_folder,cipher FROM files WHERE id=?", fileId);
  if (!file || file.deleted_at) throw new HttpError(404, "Datei fehlt.");
  if (!file.page_id) {
    if (file.chat_channel_id) return { file, page: null, blocked: "chat" as const };
    throw new HttpError(404, "Datei fehlt.");
  }
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", file.page_id);
  // Hidden as for every other file action: an unreadable page, a journal
  // behind a PIN, a record hidden from this person.
  if (!page || page.deleted_at || !(await pageRole(user, page)) || (await journalLocked(user, page))) throw new HttpError(404, "Datei fehlt.");
  if ((await hiddenFileIds(user, page)).has(file.id)) throw new HttpError(404, "Datei fehlt.");
  const fixed: "locked" | "read-only" | null = page.locked ? "locked" : !(await mayDeleteFiles(user, page)) ? "read-only" : null;
  const blocked: "encrypted" | typeof fixed = (await isEncryptedPage(page)) ? "encrypted" : fixed;
  // `fixed`: apart from the encryption (#1662, modules/file-versions/file-versions.ts).
  return { file, page, fixed, blocked };
}
const REFUSALS = {
  chat: [409, RENAME_CHAT],
  encrypted: [409, RENAME_ENCRYPTED],
  locked: [409, "Diese Seite ist schreibgeschützt."],
  "read-only": [403, "Keine Berechtigung für diese Seite."],
} as const;

// GET /api/files/<id>/name: the stored name and whether this person may
// rename the file – for the viewers, which show "Umbenennen" only then.
// Whoever may read the file asks (modules/files/file-access.ts); a file only seen
// through another page (a link, #947) is not theirs to rename.
export async function fileNameState(user: Identity, fileId: string) {
  const readable = await readableFile(user, fileId);
  try {
    const { blocked } = await fileChange(user, fileId);
    // New versions (#1659) need the same right; some files have none.
    const version = await one<{ version: number; inked: number }>("SELECT f.version,(SELECT COUNT(*) FROM file_ink i WHERE i.file_id=f.id) inked FROM files f WHERE f.id=?", fileId);
    const canVersion = !blocked && !(await fileContainers().versionBlocked(user, fileId));
    return {
      id: readable.id,
      name: readable.name,
      mime: readable.mime,
      canRename: !blocked,
      ...(!!blocked && { blocked }),
      canVersion,
      // Whether the office server edits or shows it (#1664, modules/office/office-sessions.ts).
      ...(await officeStateOf(user, fileId, readable.name)),
      ...(canVersion && { version: Number(version?.version || 1), annotated: Number(version?.inked) > 0 }),
    };
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return { id: readable.id, name: readable.name, mime: readable.mime, canRename: false, blocked: "read-only" as const, canVersion: false, ...(await officeStateOf(user, fileId, readable.name)) };
    throw error;
  }
}

const officeStateOf = async (user: Identity, fileId: string, name: string): Promise<{ office?: "edit" | "view" }> => {
  const office = await fileContainers().officeModeOf(user, fileId, name);
  return office ? { office } : {};
};

// Inside the transaction that changes what is seen of a file (its name, its
// content): the search entries of the file and of the documents that show
// it, wherever in the workspace, are renewed (modules/document-model/file-live-names-server.ts).
// The pages whose open views are to be told after the commit.
export async function markFileShown(fileId: string, page: Pick<Page, "id" | "workspace_id">): Promise<Set<string>> {
  const changed = new Set<string>([page.id]);
  const dirty = async (pageId: string, rowId: string) => await run("INSERT INTO search_dirty(page_id,row_id) VALUES(?,?) ON CONFLICT DO NOTHING", pageId, rowId);
  // The search entry of the file (modules/search/search-index.ts "f:<id>").
  await dirty(page.id, `f:${fileId}`);
  const pattern = `%${fileId}%`;
  const documents = [
    "SELECT d.page_id,'' row_id FROM documents d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=? AND d.html LIKE ?",
    "SELECT r.page_id,d.row_id FROM row_documents d JOIN rows r ON r.id=d.row_id JOIN pages p ON p.id=r.page_id WHERE p.workspace_id=? AND d.html LIKE ?",
  ];
  for (const query of documents)
    for (const d of await all<{ page_id: string; row_id: string }>(query, page.workspace_id, pattern)) {
      changed.add(d.page_id);
      await dirty(d.page_id, d.row_id);
    }
  // Pages that show the file without a block of their own (a Files
  // property, a cover, a link from the media library).
  for (const link of await all<{ page_id: string }>("SELECT page_id FROM file_links WHERE file_id=?", fileId)) changed.add(link.page_id);
  return changed;
}

// `after`: the command's work for after its commit (modules/api/api.ts) – open
// editors get the change once it is stored; without it, right away.
// `whole`: a network drive renames with the extension (#1663, modules/webdav/webdav.ts):
// the new name as it is and what the file then is.
export async function renameFile(user: Identity, input: Parameters<CommandRunner>[1], after?: (() => void)[], whole?: { mime: string }) {
  const fileId = z.string().uuid().parse(input.fileId);
  const typed = z.string().max(1000).parse(input.name);
  const { file, page, blocked } = await fileChange(user, fileId);
  if (blocked || !page) {
    const [status, message] = REFUSALS[blocked ?? "read-only"];
    throw new HttpError(status, message);
  }
  const next = whole ? wholeFileName(typed) : renamedFileName(file.name || "", typed);
  if ("problem" in next) throw new HttpError(400, PROBLEMS[next.problem]);
  const name = next.name;
  if (name === file.name) return { ok: true, id: file.id, name, url: `/api/files/${file.id}` };
  const url = `/api/files/${file.id}`;
  const changed = new Set<string>([page.id]);
  await transaction(async () => {
    // Names in a folder are unique (#1658, modules/folders/folders.ts).
    if (file.in_folder) {
      const { folderEdited, nameInFolder } = fileContainers();
      if ((await nameInFolder(page.id, name, file.id)) !== name) throw new HttpError(409, NAME_TAKEN);
      await folderEdited(user, page.id);
    }
    await run("UPDATE files SET name=?,former_names=? WHERE id=?", name, addFormerName(file.former_names, file.name || "", name), file.id);
    if (whole) await run("UPDATE files SET mime=? WHERE id=?", whole.mime, file.id);
    await audit(user.id, "file.renamed", file.id, `${file.name} → ${name}`);
    for (const pageId of await markFileShown(file.id, page)) changed.add(pageId);
  }, user);
  const tell = () => pagesChanged(changed);
  if (after) after.push(tell);
  else tell();
  return { ok: true, id: file.id, name, url };
}
