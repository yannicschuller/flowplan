// Quick capture into an existing entry of a database (#1930): a small task
// for a project, without a record of its own. The capture is appended to the
// entry's text as it is to a page – a task joins the task list it ends with
// and shows under My tasks with the entry as its source.
//
//   GET /api/capture/entries?q=         (session, API token)
//   GET /api/mobile/capture/entries?q=  (device token)
//
// find the entries by title; the saves (POST /api/capture/save, the widget
// actions capture.note, capture.task and capture.upload) take the entry's
// `rowId` next to `targetId`, its database. Only entries the person may
// edit; nothing of encrypted spaces, locked databases, synced copies,
// archived pages or journals behind a PIN.
import { z } from "zod";
import { one } from "./db";
import { HttpError } from "./auth";
import { database } from "./api";
import { visibleFields } from "./field-access";
import { captureTarget } from "./mobile-widget-actions";
import { clip, readablePages, untitled, writerOf } from "./mobile-widgets";
import { recordTitle } from "./record-title";
import { requireRow } from "./row-documents";
import { rowRoleResolver } from "./row-access";
import { searchWorkspace } from "./search-index";
import { foldText } from "./search-store";
import { searchWords } from "./search-words";
import type { Field, Identity, Page, Row } from "./types";

export const CAPTURE_ENTRIES = 20;
export type CaptureEntry = { pageId: string; rowId: string; name: string; database: string; icon: string; space: string; workspace: string };

type EntryRow = { id: string; access: string; created_by: string | null; cells: string; icon: string | null };
// The property that is the title, unless it is hidden from the person.
async function titleField(user: Identity, page: Page) {
  const fields = (await database(page.id)).fields;
  const title = fields[0];
  return title && (await visibleFields(user, page, fields)).some((f) => f.id === title.id) ? title : null;
}
const titleOf = async (user: Identity, cells: string, field: Field | null) => {
  try {
    return field ? (await recordTitle([field], JSON.parse(cells || "{}"), undefined, { reader: user })).replace(/\s+/g, " ").trim() : "";
  } catch {
    return "";
  }
};

// The entries whose title has every word of `q`, the best match first (the
// workspace search's order), over all workspaces of the person – or one.
export async function captureEntries(user: Identity, raw: unknown): Promise<{ entries: CaptureEntry[] }> {
  const input = z.object({ q: z.string().max(200).default(""), workspaceId: z.uuid().optional() }).parse(raw);
  const q = input.q.trim();
  if ([...q].length < 2) return { entries: [] };
  const databases = new Map((await readablePages(user, ["database"], 2000, input.workspaceId)).filter((p) => !p.encrypted && !p.pinLocked && !p.locked && !p.archived_at).map((p) => [p.id, p]));
  if (!databases.size) return { entries: [] };
  // Plain words: "in:", "#tag", "-word" and OR are part of a title here, not
  // the search's own language.
  const words = q.toLowerCase().replace(/["#:()]/g, " ").replace(/(^|\s)-+/g, " ").trim();
  if (!words) return { entries: [] };
  const terms = searchWords(words).terms.map(foldText);
  // Per database: the roles on its records and its title, or null where
  // nothing can be captured.
  type Checked = { page: Page; field: Field; role: Awaited<ReturnType<typeof rowRoleResolver>> } | null;
  const checked = new Map<string, Checked>();
  const check = async (pageId: string): Promise<Checked> => {
    try {
      const { page } = await captureTarget(user, pageId);
      const field = await titleField(user, page);
      return field ? { page, field, role: await rowRoleResolver(user, page) } : null;
    } catch (e) {
      if (e instanceof HttpError) return null;
      throw e;
    }
  };
  const entries: CaptureEntry[] = [];
  for (const workspaceId of new Set([...databases.values()].map((p) => p.workspace_id))) {
    const hits = await searchWorkspace(user, workspaceId, words, { kind: "row", excludeDays: true });
    for (const hit of hits) {
      if (entries.length >= CAPTURE_ENTRIES) return { entries };
      const listed = databases.get(hit.id);
      if (!listed || !hit.rowId) continue;
      if (!checked.has(hit.id)) checked.set(hit.id, await check(hit.id));
      const db = checked.get(hit.id);
      if (!db) continue;
      const row = await one<EntryRow>("SELECT id,access,created_by,cells,icon FROM rows WHERE id=? AND page_id=?", hit.rowId, hit.id);
      const role = row && db.role(row);
      if (!row || (role !== "editor" && role !== "owner")) continue;
      const title = await titleOf(user, row.cells, db.field);
      const folded = foldText(title);
      // Also found for its text by the search: here the title counts.
      if (!title || !terms.every((term) => folded.includes(term))) continue;
      entries.push({
        pageId: hit.id,
        rowId: row.id,
        name: clip(title),
        database: clip(listed.title || untitled()),
        icon: row.icon || "",
        space: clip(listed.space_name, 40),
        workspace: clip(listed.workspace_name, 40),
      });
    }
  }
  return { entries };
}

// The entry a capture goes into, checked for writing: the database as every
// capture target (captureTarget: rights, locks, encryption, module), then
// the record with its own permissions (requireRow).
export async function captureEntry(user: Identity, pageId: string, rowId: string): Promise<{ page: Page; row: Row; title: string }> {
  const { page } = await captureTarget(user, pageId);
  if (page.kind !== "database" || page.synced) throw new HttpError(404, "Eintrag nicht gefunden.");
  const { row } = await requireRow(writerOf(user), page.id, rowId, true);
  return { page, row, title: (await titleOf(user, row.cells as unknown as string, await titleField(user, page))) || untitled() };
}
