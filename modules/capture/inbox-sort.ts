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
// everywhere. Suggestions without AI come from modules/capture/inbox-sort-match.ts;
// the optional AI one from modules/ai/inbox-sort.ts.
//
// Only for the person whose inbox it is and only while they may edit it.
// Stored per person and workspace: the rules (inbox_sort_rules) and the
// history of moves (inbox_sort_history: destination and keywords, never
// text; at most HISTORY_MAX entries).
import { z } from "zod";
import { parseDocument, DomUtils } from "htmlparser2";
import { and, asc, count, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { id, one } from "@/modules/platform/db";
import type { CommandRunner } from "@/modules/platform/command-runner";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { restrictedRows } from "@/modules/record-access/record-access-indexes";
import { inboxSortHistoryTable } from "./db-schema/inbox-sort-history";
import { inboxSortRulesTable } from "./db-schema/inbox-sort-rules";
import { HttpError } from "@/modules/platform/http-error";
import { ct } from "@/modules/platform/content-locale";
import { pageRole, requireMember, spaceRole } from "@/modules/workspaces/permissions";
import { lockedPageIds } from "@/modules/page-locks/page-locks";
import { writable } from "@/modules/record-access/page-writable";
import { type Space, SORT_LIMITS, captureInbox, itemOf, requireInbox, sortDestinations, type SortFile } from "@/modules/ai/inbox-sort-read";
export { SORT_LIMITS, captureInbox, itemOf, requireInbox, sortDestinations, type SortFile };
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { replaceRowDocument, snapshotRow } from "@/modules/document-model/row-document";
import { titleMode } from "@/modules/database-model/title-input";
import { markdownToHtml } from "@/modules/import-export/markdown-import";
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
import type { Field, Identity, Page } from "@/modules/shared/types";

const writes = (role: string | null) => role === "editor" || role === "owner";
const fieldsOf = async (pageId: string): Promise<Field[]> =>
  JSON.parse((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, pageId)).limit(1))[0]?.fields || "[]");

// Records the person sees in the inbox: everything but records private to
// someone else.
async function visibleRowCount(user: Identity, page: Page) {
  const total = (await orm.select({ n: sql<number>`count(*)` }).from(rowsTable).where(eq(rowsTable.page_id, page.id)))[0]!.n;
  const restricted = (await orm.select({ n: sql<number>`count(*)` }).from(rowsTable).where(and(eq(rowsTable.page_id, page.id), restrictedRows())))[0]!.n;
  return restricted ? total - (await hiddenRowIds(user, page)).size : Number(total);
}

// The sidebar's "N ungeordnet" next to the inbox (bootstrap captureInbox):
// two counts on an index, no record is read.
export async function captureInboxBadge(user: Identity, workspaceId: string) {
  const page = await captureInbox(user, workspaceId);
  return page ? { pageId: page.id, unsorted: Number(await visibleRowCount(user, page)) } : null;
}

// One destination, checked on its own (inbox.apply): what kind it is.
async function checkTarget(user: Identity, inbox: Page, target: string): Promise<{ kind: "database"; page: Page } | { kind: "page"; page: Page } | { kind: "space"; space: Space }> {
  const refused = () => new HttpError(400, ct("An dieses Ziel kann nicht verschoben werden.", "Items cannot be moved to this destination."));
  if (!TARGET_VALUE.test(target)) throw refused();
  const [kind, targetId] = target.split(":");
  if (kind === "space") {
    // Raw: whole rows, read as Space and Page.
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
  const [row] = await orm
    .select({ rules: inboxSortRulesTable.rules })
    .from(inboxSortRulesTable)
    .where(and(eq(inboxSortRulesTable.user_id, userId), eq(inboxSortRulesTable.workspace_id, workspaceId)))
    .limit(1);
  const stored = row?.rules;
  try {
    const parsed = z.array(ruleSchema).safeParse(JSON.parse(stored || "[]"));
    return parsed.success ? parsed.data.slice(0, RULES_MAX) : [];
  } catch {
    return [];
  }
}

// "inbox.rules": the whole list, in its order.
export async function saveSortRules(user: Identity, raw: Parameters<typeof rulesInput.parse>[0]) {
  const input = rulesInput.parse(raw);
  await requireMember(user, input.workspaceId);
  await orm
    .insert(inboxSortRulesTable)
    .values({ user_id: user.id, workspace_id: input.workspaceId, rules: JSON.stringify(input.rules) })
    .onConflictDoUpdate({ target: [inboxSortRulesTable.user_id, inboxSortRulesTable.workspace_id], set: { rules: sql`excluded.rules` } });
  return { rules: input.rules };
}

export async function sortHistory(userId: string, workspaceId: string): Promise<SortHistoryEntry[]> {
  return (
    await orm
      .select({ target: inboxSortHistoryTable.target, words: inboxSortHistoryTable.words, at: inboxSortHistoryTable.at })
      .from(inboxSortHistoryTable)
      .where(historyOf(userId, workspaceId))
      .orderBy(desc(inboxSortHistoryTable.at))
      .limit(HISTORY_MAX)
  ).map((h) => ({ target: h.target, words: h.words.split(" ").filter(Boolean), at: Number(h.at) }));
}

// After a move: the destination and the item's keywords; the oldest
// entries beyond HISTORY_MAX go.
// The history of a person in a workspace.
const historyOf = (userId: string, workspaceId: string) =>
  and(eq(inboxSortHistoryTable.user_id, userId), eq(inboxSortHistoryTable.workspace_id, workspaceId));

export async function rememberSort(userId: string, workspaceId: string, target: string, words: string[], at = Date.now()) {
  await orm.insert(inboxSortHistoryTable).values({ id: id(), user_id: userId, workspace_id: workspaceId, target, words: words.join(" "), at });
  const [cut] = await orm
    .select({ at: inboxSortHistoryTable.at })
    .from(inboxSortHistoryTable)
    .where(historyOf(userId, workspaceId))
    .orderBy(desc(inboxSortHistoryTable.at), desc(inboxSortHistoryTable.id))
    .limit(1)
    .offset(HISTORY_MAX - 1);
  if (cut) await orm.delete(inboxSortHistoryTable).where(and(historyOf(userId, workspaceId), lt(inboxSortHistoryTable.at, cut.at)));
  // Several moves in the same millisecond: still no more than HISTORY_MAX.
  const extra = Number((await orm.select({ n: count() }).from(inboxSortHistoryTable).where(historyOf(userId, workspaceId)))[0]!.n) - HISTORY_MAX;
  if (extra > 0)
    await orm.delete(inboxSortHistoryTable).where(
      inArray(
        inboxSortHistoryTable.id,
        orm
          .select({ id: inboxSortHistoryTable.id })
          .from(inboxSortHistoryTable)
          .where(historyOf(userId, workspaceId))
          .orderBy(asc(inboxSortHistoryTable.at), asc(inboxSortHistoryTable.id))
          .limit(extra),
      ),
    );
}

// ---- The items ----

export type SortItem = {
  rowId: string;
  version: number;
  title: string;
  preview: string;
  files: SortFile[];
  createdAt: string;
  suggestion: SortSuggestion | null;
};

// GET /api/capture/sort?page=…: the items (oldest first), the destinations,
// the rules and whether the AI can help.
export async function sortQueue(user: Identity, pageId: string) {
  const inbox = await requireInbox(user, pageId);
  const fields = await fieldsOf(inbox.id);
  const hidden = await hiddenRowIds(user, inbox);
  const rows = (
    await orm
      .select({ id: rowsTable.id, cells: rowsTable.cells, version: rowsTable.version, created_at: rowsTable.created_at, content: rowsTable.content })
      .from(rowsTable)
      .where(eq(rowsTable.page_id, inbox.id))
      .orderBy(asc(rowsTable.created_at), asc(rowsTable.position), asc(rowsTable.id))
      .limit(SORT_LIMITS.items + hidden.size)
  ).filter((r) => !hidden.has(r.id)).slice(0, SORT_LIMITS.items);
  const destinations = await sortDestinations(user, inbox);
  const valid = new Set(destinations.filter((d) => !d.disabled).map((d) => d.value));
  const isValid = (target: string) => valid.has(target);
  const rules = await sortRules(user.id, inbox.workspace_id);
  const history = await sortHistory(user.id, inbox.workspace_id);
  const items: SortItem[] = [];
  for (const row of rows) {
    const item = await itemOf(inbox, fields, row);
    items.push({
      rowId: row.id,
      version: Number(row.version),
      title: item.title,
      preview: item.text.slice(0, SORT_LIMITS.preview),
      files: item.files,
      createdAt: row.created_at!,
      suggestion: suggestWithoutAi({ rules, history, item: { title: item.title, content: item.text }, valid: isValid }),
    });
  }
  const { resolveAi } = await import("@/modules/ai/resolve");
  const { aiMayRead } = await import("@/modules/ai/access");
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

type SortResult = { kind: "database" | "page"; target: string; pageId: string; rowId?: string };

// "inbox.apply": ✓ in the sort view. Runs inside the command's transaction:
// a refused move takes the new title and text back with it.
export async function applySort(user: Identity, raw: Parameters<typeof applyInput.parse>[0], command: CommandRunner) {
  const input = applyInput.parse(raw);
  const inbox = await requireInbox(user, input.pageId);
  const [row] = await orm
    .select()
    .from(rowsTable)
    .where(and(eq(rowsTable.id, input.rowId), eq(rowsTable.page_id, inbox.id)))
    .limit(1);
  if (!row || (await hiddenRowIds(user, inbox)).has(row.id)) throw new HttpError(404, ct("Eintrag nicht gefunden.", "Record not found."));
  if (input.version !== undefined && input.version !== Number(row.version))
    throw new HttpError(409, ct("Der Eintrag wurde inzwischen geändert. Bitte neu laden.", "The record was changed in the meantime. Please reload."));
  const target = await checkTarget(user, inbox, input.target);
  const fields = await fieldsOf(inbox.id);
  const before = await itemOf(inbox, fields, row);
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
  let result: SortResult;
  if (target.kind === "database") {
    await command(user, { action: "rows.transfer", pageId: inbox.id, rowIds: [row.id], targetPageId: target.page.id, mode: "move" }, true);
    result = { kind: "database", target: input.target, pageId: target.page.id, rowId: row.id };
  } else {
    const spaceId = target.kind === "space" ? target.space.id : target.page.space_id;
    const parentId = target.kind === "space" ? null : target.page.id;
    const moved = await command(user, { action: "record.toPage", pageId: inbox.id, rowId: row.id, spaceId, parentId }, true);
    const created = z.util.isObject(moved) ? String(moved.id || moved.pageId || "") : "";
    result = { kind: "page", target: input.target, pageId: created };
  }
  await rememberSort(user.id, inbox.workspace_id, input.target, words);
  return { ...result, inboxId: inbox.id, titleChanged: !!title && title !== before.title, contentChanged };
}
