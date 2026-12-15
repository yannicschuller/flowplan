// What page, record and text comments carry besides their text (#450):
// attachments, mentions of pages and records, and link previews – all in
// the formatted comment (modules/document-model/comment-content.ts, the doc node's attrs and
// pageMention nodes), stored in comments.rich_body / inline_messages.rich_body.
//
// - Attachments are uploads of the comment's page (POST /api/upload with
//   purpose=comment, modules/files/upload-safety.ts checks): served to whoever may
//   read the page and – for a record's comment – the record
//   (modules/files/file-access.ts, modules/databases/row-files.ts), counted in quotas like every
//   upload. A comment may only attach files its author uploaded to that
//   page (or that the edited comment already had); name, type and size are
//   the stored file's. Removing an attachment or deleting the comment moves
//   its file to the file trash when nothing else uses it (modules/files/file-trash.ts
//   rules: restorable until the trash period ends).
// - A page mention stores the page (and record) id and the title when
//   written (for the plain text: search, exports, notifications). Readers
//   get the current title – or `noAccess` without any title when they may
//   not read it. Mentioning a page notifies nobody.
// - Link previews are what GET /api/embed found for a link of the comment
//   (modules/document-model/oembed.ts, SSRF-safe) while it was written; only links the comment
//   contains keep theirs.
import { HttpError } from "@/modules/platform/http-error";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { audit, nowText, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { filesTable } from "@/modules/platform/db-schema/files";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { searchDirtyTable } from "@/modules/platform/db-schema/search-dirty";
import { pageRole } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/workspaces/page-lock-check";
import { rowRoleResolver } from "@/modules/record-access/row-access";
import { publicHiddenFieldIds } from "@/modules/record-access/field-access";
import { cellText } from "@/modules/shared/cell-text";
import { usedFileIds } from "@/modules/workspaces/file-usage";
import {
  attachmentFileId,
  commentAttachments,
  commentPageMentions,
  commentText,
  mapCommentNodes,
  MAX_COMMENT_TEXT,
  type CommentAttachment,
  type CommentNode,
} from "./comment-content";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

type Target = { title: string } | null;

// Readability and current titles of mentioned pages and records for one
// person, cached for one request (as modules/document-model/link-targets.ts).
export function mentionReader(user: Identity, workspaceId: string) {
  const pages = new Map<string, Page | null>();
  const resolvers = new Map<string, Awaited<ReturnType<typeof rowRoleResolver>>>();
  const targets = new Map<string, Target>();
  const page = async (pageId: string) => {
    if (!pages.has(pageId)) {
      // Raw: the whole page row (SELECT *) is read as a Page for pageRole().
      const found = (await one<Page>("SELECT * FROM pages WHERE id=?", pageId)) || null;
      pages.set(
        pageId,
        found &&
          found.workspace_id === workspaceId &&
          !found.deleted_at &&
          !found.synced &&
          (await pageRole(user, found)) &&
          !(await journalLocked(user, found))
          ? found
          : null,
      );
    }
    return pages.get(pageId) || null;
  };
  return async (pageId: string, rowId?: string): Promise<Target> => {
    const key = rowId ? `${pageId}:${rowId}` : pageId;
    if (targets.has(key)) return targets.get(key)!;
    let target: Target = null;
    const found = await page(pageId);
    if (found && !rowId) target = { title: found.title || "" };
    else if (found && found.kind === "database" && rowId) {
      const r = rowsTable;
      const [row] = await orm
        .select({ id: r.id, access: r.access, created_by: r.created_by, cells: r.cells })
        .from(r)
        .where(and(eq(r.id, rowId), eq(r.page_id, pageId)))
        .limit(1);
      if (row) {
        if (!resolvers.has(pageId)) resolvers.set(pageId, await rowRoleResolver(user, found));
        if (resolvers.get(pageId)!(row)) target = { title: await recordTitle(pageId, row.cells) };
      }
    }
    targets.set(key, target);
    return target;
  };
}
// A record's title: its first property everybody may read (as the search).
async function recordTitle(pageId: string, cells: string) {
  const [stored] = await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1);
  const fields: Field[] = stored ? JSON.parse(stored.fields) : [];
  const hidden = publicHiddenFieldIds(fields);
  const first = fields.find((f) => !hidden.has(f.id));
  if (!first) return "";
  try {
    const values: Row["cells"] = JSON.parse(cells);
    return cellText(values[first.id]).slice(0, 200);
  } catch {
    return "";
  }
}

const linkHrefs = (content: CommentNode) => {
  const hrefs = new Set<string>();
  const visit = (n: CommentNode) => {
    for (const mark of n.marks || []) if (mark.type === "link" && mark.attrs?.href) hrefs.add(mark.attrs.href);
    n.content?.forEach(visit);
  };
  visit(content);
  return hrefs;
};

// The content as stored: attachments checked against the page's files,
// page mentions checked for the author with their titles, previews only
// for links the comment has. `previous`: the stored content of the edited
// comment (what it already had stays allowed).
export async function commentContentInput(
  user: Identity,
  page: Pick<Page, "id" | "workspace_id">,
  content: CommentNode,
  previous: CommentNode | null = null,
): Promise<CommentNode> {
  const before = new Map(commentAttachments(previous).map((a) => [attachmentFileId(a.src)!, a]));
  const attachments: CommentAttachment[] = [];
  for (const attachment of commentAttachments(content)) {
    const fileId = attachmentFileId(attachment.src)!;
    const f = filesTable;
    const [file] = await orm
      .select({ page_id: f.page_id, name: f.name, mime: f.mime, size: f.size, created_by: f.created_by, deleted_at: f.deleted_at })
      .from(f)
      .where(eq(f.id, fileId))
      .limit(1);
    if (!file || file.page_id !== page.id || file.deleted_at || (file.created_by !== user.id && !before.has(fileId)))
      throw new HttpError(400, "Ein Anhang ist nicht verfügbar. Bitte entferne ihn und lade die Datei erneut hoch.");
    attachments.push({ src: `/api/files/${fileId}`, name: file.name || "Datei", mime: file.mime || "", size: Number(file.size || 0) });
  }
  const earlier = new Map<string, string>();
  if (previous)
    await mapCommentNodes(previous, (n) => {
      if (n.type === "pageMention" && n.attrs?.pageId)
        earlier.set(n.attrs.rowId ? `${n.attrs.pageId}:${n.attrs.rowId}` : n.attrs.pageId, n.attrs.label || "");
      return n;
    });
  const read = mentionReader(user, page.workspace_id);
  const links = linkHrefs(content);
  const stored = await mapCommentNodes(content, async (n) => {
    if (n.type === "pageMention" && n.attrs?.pageId) {
      const { pageId, rowId } = n.attrs;
      const key = rowId ? `${pageId}:${rowId}` : pageId;
      const target = await read(pageId, rowId);
      if (!target && !earlier.has(key))
        throw new HttpError(400, "Eine erwähnte Seite ist nicht verfügbar. Bitte entferne die Erwähnung.");
      return { type: "pageMention", attrs: { pageId, ...(!!rowId && { rowId }), label: (target ? target.title : earlier.get(key)) || "" } };
    }
    if (n.type !== "doc") return n;
    const attrs = { ...n.attrs };
    const kept = (attrs.previews || []).filter((p) => links.has(p.url));
    delete attrs.attachments;
    delete attrs.previews;
    if (attachments.length) attrs.attachments = attachments;
    if (kept.length) attrs.previews = kept;
    const node = { ...n };
    delete node.attrs;
    return Object.keys(attrs).length ? { ...node, attrs } : node;
  });
  return stored;
}

// Whether stored content needs anything resolved for a reader.
const needsReading = (content: CommentNode) => commentAttachments(content).length > 0 || commentPageMentions(content).length > 0;

// The content as one reader sees it: page mentions with the current title,
// or `noAccess` without a title; attachments whose file is gone or in the
// trash marked `missing`. The plain text follows the titles shown.
export function commentPresenter(user: Identity, workspaceId: string) {
  const read = mentionReader(user, workspaceId);
  const files = new Map<string, boolean>();
  return async (content: CommentNode | null, body: string): Promise<{ content: CommentNode | null; body: string }> => {
    if (!content || !needsReading(content)) return { content, body };
    const shown = await mapCommentNodes(content, async (n) => {
      if (n.type === "pageMention" && n.attrs?.pageId) {
        const { pageId, rowId } = n.attrs;
        const target = await read(pageId, rowId);
        return {
          type: "pageMention",
          attrs: target ? { pageId, ...(!!rowId && { rowId }), label: target.title } : { pageId, ...(!!rowId && { rowId }), label: "", noAccess: true },
        };
      }
      if (n.type !== "doc" || !n.attrs?.attachments?.length) return n;
      const attachments: CommentAttachment[] = [];
      for (const a of n.attrs.attachments) {
        const fileId = attachmentFileId(a.src)!;
        if (!files.has(fileId))
          files.set(
            fileId,
            (await orm.select({ one: sql`1` }).from(filesTable).where(and(eq(filesTable.id, fileId), isNull(filesTable.deleted_at))).limit(1)).length > 0,
          );
        attachments.push(files.get(fileId) ? a : { ...a, missing: true });
      }
      return { ...n, attrs: { ...n.attrs, attachments } };
    });
    return {
      content: shown,
      body: commentPageMentions(shown).length ? commentText(shown).trim().slice(0, MAX_COMMENT_TEXT) : body,
    };
  };
}

// " · 📎 2 Anhänge" for notification texts (no names, no content);
// modules/i18n/i18n-errors.ts translates it.
export const attachmentNote = (content: CommentNode | null | undefined) => {
  const n = commentAttachments(content).length;
  return !n ? "" : n === 1 ? " · 📎 1 Anhang" : ` · 📎 ${n} Anhänge`;
};

// Files a comment no longer has (removed in an edit, or the comment was
// deleted): those its author uploaded to the page and nothing else in the
// workspace uses go to the file trash (modules/files/file-trash.ts), as "Delete" in
// the media library does – restorable until the trash period ends.
export async function trashDroppedAttachments(
  user: Identity,
  page: Pick<Page, "id" | "workspace_id">,
  before: CommentNode | null,
  after: CommentNode | null,
  // Whose uploads may go: the person's own, or – when a workspace owner
  // removes a comment (#1090, comment.remove) – its author's.
  uploaderId: string = user.id,
) {
  const kept = new Set(commentAttachments(after).map((a) => attachmentFileId(a.src)));
  const dropped = commentAttachments(before)
    .map((a) => attachmentFileId(a.src)!)
    .filter((fileId) => !kept.has(fileId));
  if (!dropped.length) return [];
  const own = (
    await orm
      .select({ id: filesTable.id })
      .from(filesTable)
      .where(and(eq(filesTable.page_id, page.id), eq(filesTable.created_by, uploaderId), isNull(filesTable.deleted_at), inArray(filesTable.id, dropped)))
  ).map((f) => f.id);
  if (!own.length) return [];
  const used = await usedFileIds(page.workspace_id, own);
  const unused = own.filter((fileId) => !used.has(fileId.toLowerCase()));
  for (const fileId of unused) {
    await orm.update(filesTable).set({ deleted_at: nowText(), deleted_by: user.id }).where(eq(filesTable.id, fileId));
    await audit(user.id, "file.trashed", fileId, "comment");
    await orm.insert(searchDirtyTable).values({ page_id: page.id, row_id: `f:${fileId}` }).onConflictDoNothing();
  }
  return unused;
}

// Content brought in from an archive (modules/import-export/archive.ts, modules/document-model/inline-comment-
// archive.ts): mentioned people become historic mentions, pages and
// records plain text (or `mapPage`'s new ids), attachments the imported
// files (`mapSrc`; files that did not come along are left out).
export async function importedContent(
  content: CommentNode,
  mapSrc: ((src: string) => string | null) | null,
  mapPage: ((pageId: string, rowId?: string) => { pageId: string; rowId?: string } | null) | null = null,
): Promise<CommentNode> {
  return await mapCommentNodes(content, (n) => {
    if (n.type === "mention") return { ...n, attrs: { userId: null, label: n.attrs?.label || "" } };
    if (n.type === "pageMention") {
      const mapped = n.attrs?.pageId && mapPage ? mapPage(n.attrs.pageId, n.attrs.rowId) : null;
      return mapped
        ? { type: "pageMention", attrs: { ...mapped, label: n.attrs?.label || "" } }
        : { type: "text", text: "@" + (n.attrs?.label || "…") };
    }
    if (n.type !== "doc" || !n.attrs?.attachments?.length) return n;
    const attachments = mapSrc
      ? n.attrs.attachments.flatMap((a) => {
          const src = mapSrc(a.src);
          return src && attachmentFileId(src) ? [{ ...a, src }] : [];
        })
      : n.attrs.attachments;
    const attrs = { ...n.attrs };
    delete attrs.attachments;
    if (attachments.length) attrs.attachments = attachments.map((attachment) => {
      const copy = { ...attachment };
      delete copy.missing;
      return copy;
    });
    return Object.keys(attrs).length ? { ...n, attrs } : { type: n.type, content: n.content };
  });
}
