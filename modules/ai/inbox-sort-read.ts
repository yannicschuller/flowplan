// What the AI's inbox sorting reads of a person's capture inbox: the inbox
// itself, the destinations an item may go to and an item's title, text and
// files. Cut verbatim out of modules/capture/inbox-sort.ts, which imports and
// re-exports it, so modules/ai/inbox-sort.ts reads them without the sorting's
// rules, history and apply commands.
import { and, eq, isNull } from "drizzle-orm";
import { all, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { captureTargetsTable } from "@/modules/platform/db-schema/capture-targets";
import { filesTable } from "@/modules/platform/db-schema/files";
import { pagesTable } from "@/modules/platform/db-schema/pages";
import { rowDocumentsTable } from "@/modules/platform/db-schema/row-documents";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { requirePage } from "@/modules/workspaces/permissions";
import { lockedPageIds, requireUnlocked } from "@/modules/page-locks/page-locks";
import { writable } from "@/modules/record-access/page-writable";
import { htmlText } from "@/modules/document-model/html-text";
import { pageTargets } from "@/modules/databases/record-to-page";
import { cellText } from "@/modules/shared/cell-text";
import { moveTargets, type MoveTarget } from "@/modules/database-model/move-targets";
import type { Field, Identity, Page, Row, Space as BareSpace } from "@/modules/shared/types";

// Spaces as stored (end-to-end encrypted ones are never destinations).
export type Space = BareSpace & { encrypted?: number };

export const SORT_LIMITS = { items: 100, preview: 1500, aiText: 4000, title: 300, content: 20_000 } as const;
const FILE_URL = /\/api\/files\/([0-9a-f-]{36})/gi;

// The person's capture inbox in the workspace (null: none, or not a
// database they may still edit).
export async function captureInbox(user: Identity, workspaceId: string): Promise<Page | null> {
  const [target] = await orm
    .select({ page_id: captureTargetsTable.page_id })
    .from(captureTargetsTable)
    .where(and(eq(captureTargetsTable.user_id, user.id), eq(captureTargetsTable.workspace_id, workspaceId)))
    .limit(1);
  const chosen = target?.page_id;
  if (!chosen) return null;
  // Raw: the whole row, read as a Page.
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND workspace_id=?", chosen, workspaceId);
  if (!page || !(await writable(user, page))) return null;
  return page;
}

// The inbox named, checked: the person's own, editable, unlocked.
export async function requireInbox(user: Identity, pageId: string): Promise<Page> {
  const page = await requirePage(user, pageId, true);
  await requireUnlocked(user, page);
  const inbox = await captureInbox(user, page.workspace_id);
  if (!inbox || inbox.id !== page.id)
    throw new HttpError(403, ct("Das ist nicht dein Eingang zum Erfassen.", "This is not your capture inbox."));
  return page;
}

// Where items of the inbox may go: the move picker's tree (modules/database-model/move-targets.ts)
// without the inbox, encrypted spaces and records; destinations the person
// may not write to (or that are locked) are shown greyed out.
export async function sortDestinations(user: Identity, inbox: Page): Promise<MoveTarget[]> {
  // Raw: whole rows, read as a Space.
  const spaces = (await all<Space>("SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL", inbox.workspace_id)).filter((s) => !s.encrypted);
  const open = new Set(spaces.map((s) => s.id));
  const pages = (
    await orm
      .select({
        id: pagesTable.id,
        space_id: pagesTable.space_id,
        parent_id: pagesTable.parent_id,
        parent_row_id: pagesTable.parent_row_id,
        title: pagesTable.title,
        kind: pagesTable.kind,
        position: pagesTable.position,
        deleted_at: pagesTable.deleted_at,
        journal_date: pagesTable.journal_date,
        locked: pagesTable.locked,
        synced: pagesTable.synced,
      })
      .from(pagesTable)
      .where(and(eq(pagesTable.workspace_id, inbox.workspace_id), isNull(pagesTable.deleted_at), eq(pagesTable.synced, 0)))
  ).flatMap((page) =>
    page.space_id !== null && open.has(page.space_id)
      ? [{ ...page, space_id: page.space_id, kind: page.kind ?? "document", position: page.position ?? 0 }]
      : [],
  );
  const allowed = await allowedTargets(user, inbox, open);
  return moveTargets({ spaces, pages, exclude: new Set([inbox.id]), untitled: ct("Ohne Titel", "Untitled") }).map((o) =>
    allowed.has(o.value) ? o : { ...o, disabled: true },
  );
}

// The values the person may move an inbox item to.
async function allowedTargets(user: Identity, inbox: Page, open: Set<string>): Promise<Set<string>> {
  const out = new Set<string>();
  for (const target of await pageTargets(user, inbox.workspace_id))
    if (open.has(target.spaceId)) out.add(target.parentId ? `page:${target.parentId}` : `space:${target.spaceId}`);
  const locked = await lockedPageIds(user, inbox.workspace_id);
  // Raw: whole rows, read as a Page.
  for (const db of await all<Page>("SELECT * FROM pages WHERE workspace_id=? AND kind='database' AND deleted_at IS NULL AND synced=0 AND id<>?", inbox.workspace_id, inbox.id))
    if (open.has(db.space_id) && !locked.has(db.id) && (await writable(user, db))) out.add(`page:${db.id}`);
  return out;
}

export type SortFile = { id: string; name: string | null; kind: "audio" | "image" | "file" };

export type StoredRow = { id: string; cells: string; version: number; created_at: string; content: string | null };

// Title, text and attached files of a record of the inbox.
export async function itemOf(inbox: Page, fields: Field[], row: Pick<StoredRow, "id" | "cells" | "content">) {
  const cells: Row["cells"] = JSON.parse(row.cells || "{}");
  const title = cellText(cells[fields[0]?.id || "title"]).trim();
  const html = (await orm.select({ html: rowDocumentsTable.html }).from(rowDocumentsTable).where(eq(rowDocumentsTable.row_id, row.id)).limit(1))[0]?.html ?? row.content ?? "";
  const text = htmlText(html);
  const fileIds = [...new Set([...JSON.stringify(cells).matchAll(FILE_URL), ...html.matchAll(FILE_URL)].map((m) => m[1].toLowerCase()))].slice(0, 20);
  const files: SortFile[] = [];
  for (const fid of fileIds) {
    const [file] = await orm
      .select({ id: filesTable.id, name: filesTable.name, mime: filesTable.mime })
      .from(filesTable)
      .where(and(eq(filesTable.id, fid), eq(filesTable.page_id, inbox.id), isNull(filesTable.deleted_at)))
      .limit(1);
    if (!file) continue;
    if (file.mime === null) throw new TypeError("Missing file MIME type");
    files.push({ id: file.id, name: file.name, kind: file.mime.startsWith("audio/") ? "audio" : file.mime.startsWith("image/") ? "image" : "file" });
  }
  return { title, text, html, files };
}
