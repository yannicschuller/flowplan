// file.rename (#1138, modules/files/file-rename.ts): a new stored name for an
// uploaded file, its extension kept. Content, id, address
// (/api/files/<id>), rights, links from other pages (modules/files/file-links.ts) and
// share links stay as they were; downloads (Content-Disposition), the media
// library, search, file cards and every export read files.name and so show
// the new name.
//
// Blocks that show the file with its old name – a file card's title, an
// image's alternative text, a link whose text is the name – take the new
// one in every document and record document of the workspace (a change of
// form: the pages keep their "changed" time); a block someone gave a label
// of their own keeps it. Open editors receive that change, and the pages
// that hold or show the file are signalled (modules/workspaces/workspace-live.ts), so
// database views, viewers and the media library show the new name.
//
// Rights: the same as moving the file to the trash (modules/files/file-trash.ts) –
// editing the page that holds it, full members only, not on a locked page;
// a file of a record hidden from the person or of a journal behind a PIN
// is missing for them. Files of end-to-end encrypted spaces carry their
// name inside the encrypted content (modules/auth/e2ee.ts encryptFile), out of the
// server's reach: refused. Files of chat messages (#951) belong to their
// message: refused too.
import { Transform } from "@tiptap/pm/transform";
import type { Attrs, Node as PMNode } from "@tiptap/pm/model";
import { z } from "zod";
import { all, audit, one, run, transaction } from "@/modules/platform/db";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/workspaces/page-lock-check";
import { hiddenFileIds } from "./row-files";
import { mayDeleteFiles } from "@/modules/files/media-library";
import { readableFile } from "@/modules/files/file-access";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { rewriteDocument } from "@/modules/document-model/document-rewrite";
import { pagesChanged } from "@/modules/workspaces/workspace-live";
import { renamedFileName, type FileNameProblem } from "@/modules/files/file-rename";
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

type FileRow = { id: string; page_id: string | null; name: string; deleted_at: string | null; chat_channel_id: string | null };

// The blocks of a document that show `url` under `from` now show `to`:
// a media card's title, an image's alternative text, a link's text. Null
// when there is none.
export function renameFileBlocks(doc: PMNode, url: string, from: string, to: string): PMNode | null {
  const attrs: { pos: number; attrs: Attrs }[] = [];
  const texts: { from: number; to: number; node: PMNode }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === "media" && node.attrs.src === url && node.attrs.title === from) attrs.push({ pos, attrs: { ...node.attrs, title: to } });
    else if (node.type.name === "image" && node.attrs.src === url && node.attrs.alt === from) attrs.push({ pos, attrs: { ...node.attrs, alt: to } });
    else if (node.isText && node.text === from && node.marks.some((m) => m.type.name === "link" && m.attrs.href === url))
      texts.push({ from: pos, to: pos + node.nodeSize, node });
    return true;
  });
  if (!attrs.length && !texts.length) return null;
  const tr = new Transform(doc);
  // Attributes keep every position; the texts go from the end backwards.
  for (const a of attrs) tr.setNodeMarkup(a.pos, undefined, a.attrs);
  for (const x of texts.reverse()) tr.replaceWith(x.from, x.to, doc.type.schema.text(to, x.node.marks));
  return tr.doc;
}

// Why this person may not rename the file, or null; the file and its page.
async function renameBlocked(user: Identity, fileId: string) {
  const file = await one<FileRow>("SELECT id,page_id,name,deleted_at,chat_channel_id FROM files WHERE id=?", fileId);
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
  const blocked: "encrypted" | "locked" | "read-only" | null = (await isEncryptedPage(page)) ? "encrypted" : page.locked ? "locked" : !(await mayDeleteFiles(user, page)) ? "read-only" : null;
  return { file, page, blocked };
}
const REFUSALS = {
  chat: [409, RENAME_CHAT],
  encrypted: [409, RENAME_ENCRYPTED],
  locked: [409, "Diese Seite ist gesperrt."],
  "read-only": [403, "Keine Berechtigung für diese Seite."],
} as const;

// GET /api/files/<id>/name: the stored name and whether this person may
// rename the file – for the viewers, which show "Umbenennen" only then.
// Whoever may read the file asks (modules/files/file-access.ts); a file only seen
// through another page (a link, #947) is not theirs to rename.
export async function fileNameState(user: Identity, fileId: string) {
  const readable = await readableFile(user, fileId);
  try {
    const { blocked } = await renameBlocked(user, fileId);
    return { id: readable.id, name: readable.name, canRename: !blocked, ...(!!blocked && { blocked }) };
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return { id: readable.id, name: readable.name, canRename: false, blocked: "read-only" as const };
    throw error;
  }
}

// `after`: the command's work for after its commit (modules/api/api.ts) – open
// editors get the change once it is stored; without it, right away.
export async function renameFile(user: Identity, input: Parameters<CommandRunner>[1], after?: (() => void)[]) {
  const fileId = z.string().uuid().parse(input.fileId);
  const typed = z.string().max(1000).parse(input.name);
  const { file, page, blocked } = await renameBlocked(user, fileId);
  if (blocked || !page) {
    const [status, message] = REFUSALS[blocked ?? "read-only"];
    throw new HttpError(status, message);
  }
  const next = renamedFileName(file.name || "", typed);
  if ("problem" in next) throw new HttpError(400, PROBLEMS[next.problem]);
  const name = next.name;
  if (name === file.name) return { ok: true, id: file.id, name, url: `/api/files/${file.id}` };
  const url = `/api/files/${file.id}`;
  const publish: (() => void)[] = [];
  const changed = new Set<string>([page.id]);
  await transaction(async () => {
    await run("UPDATE files SET name=? WHERE id=?", name, file.id);
    // The search entry of the file (modules/search/search-index.ts "f:<id>").
    await run("INSERT INTO search_dirty(page_id,row_id) VALUES(?,?) ON CONFLICT DO NOTHING", page.id, `f:${file.id}`);
    await audit(user.id, "file.renamed", file.id, `${file.name} → ${name}`);
    // Blocks that show it under its old name, wherever in the workspace.
    const pattern = `%${file.id}%`;
    const docs = [
      ...(await all<{ page_id: string; row_id: string | null }>(
        "SELECT d.page_id,NULL row_id FROM documents d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=? AND d.html LIKE ?",
        page.workspace_id,
        pattern,
      )),
      ...(await all<{ page_id: string; row_id: string | null }>(
        "SELECT r.page_id,d.row_id FROM row_documents d JOIN rows r ON r.id=d.row_id JOIN pages p ON p.id=r.page_id WHERE p.workspace_id=? AND d.html LIKE ?",
        page.workspace_id,
        pattern,
      )),
    ];
    for (const d of docs) {
      // A document that cannot be read keeps its blocks; the file is renamed all the same.
      const done = await rewriteDocument(d.page_id, d.row_id, user.id, (doc) => renameFileBlocks(doc, url, file.name, name), { touch: false }).catch((error) => {
        console.error("Dateiname im Dokument nicht angepasst", error);
        return null;
      });
      if (done) publish.push(done.publish);
    }
    // Pages that show the file without a block of their own (a Files
    // property, a cover, a link from the media library).
    for (const link of await all<{ page_id: string }>("SELECT page_id FROM file_links WHERE file_id=?", file.id)) changed.add(link.page_id);
    for (const d of docs) changed.add(d.page_id);
  }, user);
  const tell = () => {
    for (const send of publish) send();
    pagesChanged(changed);
  };
  if (after) after.push(tell);
  else tell();
  return { ok: true, id: file.id, name, url };
}
