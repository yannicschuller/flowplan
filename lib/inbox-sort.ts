// "Eingang sortieren" / "Sort the inbox" (#940): the items of a person's
// capture inbox (the database "Als Standard zum Erfassen verwenden", per
// person and workspace – capture_targets) one at a time, each with a
// suggested destination, and applied with the commands that exist for it:
//   - into another database: "rows.transfer" (mode move – the record keeps
//     its content, comments, files and versions);
//   - below a page or at the top level of a space: "record.toPage" (the
//     record becomes a page there and goes to the trash).
// Both run through command() inside the same transaction, so rights,
// locks, journal PINs, encrypted spaces (refused) and the trash behave as
// everywhere. Suggestions without AI come from lib/inbox-sort-match.ts;
// the optional AI one from lib/ai/inbox-sort.ts.
//
// Only for the person whose inbox it is and only while they may edit it.
// Stored per person and workspace: the rules (inbox_sort_rules) and the
// history of moves (inbox_sort_history: destination and keywords, never
// text; at most HISTORY_MAX entries).
import { z } from "zod";
import { parseDocument, DomUtils } from "htmlparser2";
import { all, id, one, run } from "./db";
import { HttpError } from "./auth";
import { ct } from "./content-locale";
import { pageRole, requireMember, requirePage, spaceRole } from "./permissions";
import { lockedPageIds, requireUnlocked } from "./journal-extras";
import { writable } from "./capture";
import { pageTargets } from "./record-to-page";
import { hiddenRowIds } from "./row-access";
import { snapshotRow, replaceRowDocument } from "./row-documents";
import { htmlText } from "./search-index";
import { recordTitle } from "./record-title";
import { titleMode } from "./title-input";
import { markdownToHtml } from "./markdown-import";
import { moveTargets, type MoveTarget } from "./move-targets";
import {
  HISTORY_MAX,
  RULES_MAX,
  RULE_TEXT_MAX,
  TARGET_VALUE,
  itemWords,
  suggestWithoutAi,
  type SortHistoryEntry,
  type SortRule,
  type SortSuggestion,
} from "./inbox-sort-match";
import type { Field, Identity, Page, Space as BareSpace } from "./types";
import { commonLabels, withLinkLabels } from "./link-labels-server";

// Spaces as stored (end-to-end encrypted ones are never destinations).
type Space = BareSpace & { encrypted?: number };

export const SORT_LIMITS = { items: 100, preview: 1500, aiText: 4000, title: 300, content: 20_000 } as const;
const FILE_URL = /\/api\/files\/([0-9a-f-]{36})/gi;
const writes = (role: string | null) => role === "editor" || role === "owner";
const fieldsOf = async (pageId: string) =>
  JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields || "[]") as Field[];

// The person's capture inbox in the workspace (null: none, or not a
// database they may still edit).
export async function captureInbox(user: Identity, workspaceId: string): Promise<Page | null> {
  const chosen = (await one<{ page_id: string }>("SELECT page_id FROM capture_targets WHERE user_id=? AND workspace_id=?", user.id, workspaceId))?.page_id;
  if (!chosen) return null;
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND workspace_id=?", chosen, workspaceId);
  if (!page || !(await writable(user, page))) return null;
  return page;
}

// Records the person sees in the inbox: everything but records private to
// someone else.
async function visibleRowCount(user: Identity, page: Page) {
  const total = (await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", page.id))!.n;
  const restricted = (await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=? AND access<>'inherit'", page.id))!.n;
  return restricted ? total - (await hiddenRowIds(user, page)).size : Number(total);
}

// The sidebar's "N ungeordnet" next to the inbox (bootstrap captureInbox):
// two counts on an index, no record is read.
export async function captureInboxBadge(user: Identity, workspaceId: string) {
  const page = await captureInbox(user, workspaceId);
  return page ? { pageId: page.id, unsorted: Number(await visibleRowCount(user, page)) } : null;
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

// Where items of the inbox may go: the move picker's tree (lib/move-targets.ts)
// without the inbox, encrypted spaces and records; destinations the person
// may not write to (or that are locked) are shown greyed out.
export async function sortDestinations(user: Identity, inbox: Page): Promise<MoveTarget[]> {
  const spaces = (await all<Space>("SELECT * FROM spaces WHERE workspace_id=? AND deleted_at IS NULL", inbox.workspace_id)).filter((s) => !s.encrypted);
  const open = new Set(spaces.map((s) => s.id));
  const pages = (
    await all<Page>(
      "SELECT id,space_id,parent_id,parent_row_id,title,icon,kind,position,deleted_at,journal_date,locked,synced FROM pages WHERE workspace_id=? AND deleted_at IS NULL AND synced=0",
      inbox.workspace_id,
    )
  ).filter((p) => open.has(p.space_id));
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
  for (const db of await all<Page>("SELECT * FROM pages WHERE workspace_id=? AND kind='database' AND deleted_at IS NULL AND synced=0 AND id<>?", inbox.workspace_id, inbox.id))
    if (open.has(db.space_id) && !locked.has(db.id) && (await writable(user, db))) out.add(`page:${db.id}`);
  return out;
}

// One destination, checked on its own (inbox.apply): what kind it is.
async function checkTarget(user: Identity, inbox: Page, target: string): Promise<{ kind: "database"; page: Page } | { kind: "page"; page: Page } | { kind: "space"; space: Space }> {
  const refused = () => new HttpError(400, ct("An dieses Ziel kann nicht verschoben werden.", "Items cannot be moved to this destination."));
  if (!TARGET_VALUE.test(target)) throw refused();
  const [kind, targetId] = target.split(":");
  if (kind === "space") {
    const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND workspace_id=? AND deleted_at IS NULL", targetId, inbox.workspace_id);
    if (!space || space.encrypted || !writes(await spaceRole(user, space))) throw refused();
    return { kind: "space", space };
  }
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND workspace_id=? AND deleted_at IS NULL", targetId, inbox.workspace_id);
  if (!page || page.id === inbox.id || page.synced) throw refused();
  const space = await one<Space>("SELECT * FROM spaces WHERE id=? AND deleted_at IS NULL", page.space_id);
  if (!space || space.encrypted) throw refused();
  if (page.locked || (await lockedPageIds(user, inbox.workspace_id)).has(page.id))
    throw new HttpError(409, ct("Dieses Ziel ist gesperrt.", "This destination is locked."));
  if (page.kind === "database") {
    if (!(await writable(user, page))) throw refused();
    return { kind: "database", page };
  }
  if (page.journal_date || !writes(await pageRole(user, page))) throw refused();
  return { kind: "page", page };
}

// ---- Rules and history ----

const ruleSchema = z.object({
  id: z.string().min(1).max(40),
  field: z.enum(["title", "content", "any"]),
  contains: z.string().trim().min(1).max(RULE_TEXT_MAX),
  target: z.string().regex(TARGET_VALUE),
});
export const rulesInput = z.object({ workspaceId: z.uuid(), rules: z.array(ruleSchema).max(RULES_MAX) });

export async function sortRules(userId: string, workspaceId: string): Promise<SortRule[]> {
  const stored = (await one<{ rules: string }>("SELECT rules FROM inbox_sort_rules WHERE user_id=? AND workspace_id=?", userId, workspaceId))?.rules;
  try {
    const parsed = z.array(ruleSchema).safeParse(JSON.parse(stored || "[]"));
    return parsed.success ? parsed.data.slice(0, RULES_MAX) : [];
  } catch {
    return [];
  }
}

// "inbox.rules": the whole list, in its order.
export async function saveSortRules(user: Identity, raw: unknown) {
  const input = rulesInput.parse(raw);
  await requireMember(user, input.workspaceId);
  await run(
    "INSERT INTO inbox_sort_rules(user_id,workspace_id,rules) VALUES(?,?,?) ON CONFLICT(user_id,workspace_id) DO UPDATE SET rules=excluded.rules",
    user.id,
    input.workspaceId,
    JSON.stringify(input.rules),
  );
  return { rules: input.rules };
}

export async function sortHistory(userId: string, workspaceId: string): Promise<SortHistoryEntry[]> {
  return (
    await all<{ target: string; words: string; at: number }>(
      "SELECT target,words,at FROM inbox_sort_history WHERE user_id=? AND workspace_id=? ORDER BY at DESC LIMIT ?",
      userId,
      workspaceId,
      HISTORY_MAX,
    )
  ).map((h) => ({ target: h.target, words: h.words.split(" ").filter(Boolean), at: Number(h.at) }));
}

// After a move: the destination and the item's keywords; the oldest
// entries beyond HISTORY_MAX go.
export async function rememberSort(userId: string, workspaceId: string, target: string, words: string[], at = Date.now()) {
  await run("INSERT INTO inbox_sort_history(id,user_id,workspace_id,target,words,at) VALUES(?,?,?,?,?,?)", id(), userId, workspaceId, target, words.join(" "), at);
  const cut = await one<{ at: number }>(
    "SELECT at FROM inbox_sort_history WHERE user_id=? AND workspace_id=? ORDER BY at DESC,id DESC LIMIT 1 OFFSET ?",
    userId,
    workspaceId,
    HISTORY_MAX - 1,
  );
  if (cut) await run("DELETE FROM inbox_sort_history WHERE user_id=? AND workspace_id=? AND at<?", userId, workspaceId, cut.at);
  // Several moves in the same millisecond: still no more than HISTORY_MAX.
  const extra = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM inbox_sort_history WHERE user_id=? AND workspace_id=?", userId, workspaceId))!.n) - HISTORY_MAX;
  if (extra > 0)
    await run(
      "DELETE FROM inbox_sort_history WHERE id IN (SELECT id FROM inbox_sort_history WHERE user_id=? AND workspace_id=? ORDER BY at ASC,id ASC LIMIT ?)",
      userId,
      workspaceId,
      extra,
    );
}

// ---- The items ----

export type SortFile = { id: string; name: string; kind: "audio" | "image" | "file" };
export type SortItem = {
  rowId: string;
  version: number;
  title: string;
  preview: string;
  files: SortFile[];
  createdAt: string;
  suggestion: SortSuggestion | null;
};

type StoredRow = { id: string; cells: string; version: number; created_at: string; content: string | null };

// Title, text and attached files of a record of the inbox. `reader`: whose
// rights name a linked record in the title, null for none.
export async function itemOf(reader: Identity | null, inbox: Page, fields: Field[], row: StoredRow) {
  const cells = JSON.parse(row.cells || "{}") as Record<string, unknown>;
  const title = (await recordTitle(fields, cells, undefined, { reader })).trim();
  const html = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", row.id))?.html ?? row.content ?? "";
  const text = htmlText(await withLinkLabels(html, commonLabels({ pageId: inbox.id, rowId: row.id }, { quick: true })));
  const fileIds = [...new Set([...JSON.stringify(cells).matchAll(FILE_URL), ...html.matchAll(FILE_URL)].map((m) => m[1].toLowerCase()))].slice(0, 20);
  const files: SortFile[] = [];
  for (const fid of fileIds) {
    const file = await one<{ id: string; name: string; mime: string }>("SELECT id,name,mime FROM files WHERE id=? AND page_id=? AND deleted_at IS NULL", fid, inbox.id);
    if (file) files.push({ id: file.id, name: file.name, kind: file.mime.startsWith("audio/") ? "audio" : file.mime.startsWith("image/") ? "image" : "file" });
  }
  return { title, text, html, files };
}

// GET /api/capture/sort?page=…: the items (oldest first), the destinations,
// the rules and whether the AI can help.
export async function sortQueue(user: Identity, pageId: string) {
  const inbox = await requireInbox(user, pageId);
  const fields = await fieldsOf(inbox.id);
  const hidden = await hiddenRowIds(user, inbox);
  const rows = (
    await all<StoredRow>("SELECT id,cells,version,created_at,content FROM rows WHERE page_id=? ORDER BY created_at,position,id LIMIT ?", inbox.id, SORT_LIMITS.items + hidden.size)
  ).filter((r) => !hidden.has(r.id)).slice(0, SORT_LIMITS.items);
  const destinations = await sortDestinations(user, inbox);
  const valid = new Set(destinations.filter((d) => !d.disabled).map((d) => d.value));
  const isValid = (target: string) => valid.has(target);
  const rules = await sortRules(user.id, inbox.workspace_id);
  const history = await sortHistory(user.id, inbox.workspace_id);
  const items: SortItem[] = [];
  for (const row of rows) {
    const item = await itemOf(user, inbox, fields, row);
    items.push({
      rowId: row.id,
      version: Number(row.version),
      title: item.title,
      preview: item.text.slice(0, SORT_LIMITS.preview),
      files: item.files,
      createdAt: row.created_at,
      suggestion: suggestWithoutAi({ rules, history, item: { title: item.title, content: item.text }, valid: isValid }),
    });
  }
  const { resolveAi } = await import("./ai/resolve");
  const { aiMayRead } = await import("./ai/access");
  const ai = (await resolveAi(user, "actions", { workspaceId: inbox.workspace_id })).ok && (await aiMayRead(user, inbox.id));
  return {
    inbox: { id: inbox.id, title: inbox.title, workspaceId: inbox.workspace_id },
    total: Number(await visibleRowCount(user, inbox)),
    items,
    destinations,
    rules,
    // The title can be rewritten where the first property is text (#529).
    titleText: !!fields[0] && titleMode(fields[0]) === "text",
    ai,
  };
}

// ---- Applying ----

export const applyInput = z.object({
  pageId: z.uuid(),
  rowId: z.uuid(),
  target: z.string().regex(TARGET_VALUE),
  // The version the person saw: a record changed since is not overwritten.
  version: z.number().int().optional(),
  // Accepted from the AI's proposal (never applied without ✓).
  title: z.string().max(SORT_LIMITS.title).optional(),
  content: z.string().max(SORT_LIMITS.content).optional(),
});

// The rewritten text (Markdown from the AI) as the record's document; the
// blocks of the old one that hold files (a voice note, an image, an
// attachment) stay below it.
export function rewrittenHtml(markdown: string, oldHtml: string) {
  const html = markdownToHtml(markdown, (href) => (/^https?:\/\//i.test(href) ? href : null));
  const kept: string[] = [];
  if (oldHtml.includes("/api/files/"))
    for (const node of parseDocument(oldHtml).children) {
      const outer = DomUtils.getOuterHTML(node);
      if (/\/api\/files\/[0-9a-f-]{36}/i.test(outer)) kept.push(outer);
    }
  return html + kept.join("");
}

type Command = (user: Identity, input: unknown, withinTransaction?: boolean) => Promise<unknown>;

// "inbox.apply": ✓ in the sort view. Runs inside the command's transaction:
// a refused move takes the new title and text back with it.
export async function applySort(user: Identity, raw: unknown, command: Command) {
  const input = applyInput.parse(raw);
  const inbox = await requireInbox(user, input.pageId);
  const row = await one<StoredRow & { access: string }>("SELECT * FROM rows WHERE id=? AND page_id=?", input.rowId, inbox.id);
  if (!row || (await hiddenRowIds(user, inbox)).has(row.id)) throw new HttpError(404, ct("Eintrag nicht gefunden.", "Record not found."));
  if (input.version !== undefined && input.version !== Number(row.version))
    throw new HttpError(409, ct("Der Eintrag wurde inzwischen geändert. Bitte neu laden.", "The record was changed in the meantime. Please reload."));
  const target = await checkTarget(user, inbox, input.target);
  const fields = await fieldsOf(inbox.id);
  const before = await itemOf(user, inbox, fields, row);
  // The AI's new title, where the title is text.
  const title = input.title?.replace(/\s+/g, " ").trim();
  if (title && title !== before.title && fields[0] && titleMode(fields[0]) === "text")
    await command(user, { action: "row.update", pageId: inbox.id, rowId: row.id, version: Number(row.version), cells: { [fields[0].id]: title } }, true);
  // The AI's cleaned-up text: the old state is kept as a version first.
  let contentChanged = false;
  if (input.content?.trim()) {
    await snapshotRow(user, inbox.id, row.id);
    await replaceRowDocument(row.id, rewrittenHtml(input.content.trim(), before.html), user.id);
    contentChanged = true;
  }
  const words = itemWords({ title: title || before.title, content: input.content?.trim() || before.text });
  let result: { kind: "database" | "page"; target: string; pageId: string; rowId?: string };
  if (target.kind === "database") {
    await command(user, { action: "rows.transfer", pageId: inbox.id, rowIds: [row.id], targetPageId: target.page.id, mode: "move" }, true);
    result = { kind: "database", target: input.target, pageId: target.page.id, rowId: row.id };
  } else {
    const spaceId = target.kind === "space" ? target.space.id : target.page.space_id;
    const parentId = target.kind === "space" ? null : target.page.id;
    const moved = (await command(user, { action: "record.toPage", pageId: inbox.id, rowId: row.id, spaceId, parentId }, true)) as { id?: string; pageId?: string };
    const created = String(moved?.id || moved?.pageId || "");
    result = { kind: "page", target: input.target, pageId: created };
  }
  await rememberSort(user.id, inbox.workspace_id, input.target, words);
  return { ...result, inboxId: inbox.id, titleChanged: !!title && title !== before.title, contentChanged };
}
