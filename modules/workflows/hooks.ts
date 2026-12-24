// Where the rest of Flowplan tells workflows that something happened
// (docs/specs/workflows.md §8.2): one call per place, next to the webhook
// events. Each costs one indexed lookup when no workflow listens.
import { z } from "zod";
import { and, asc, eq, isNull } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { workflowTriggersTable } from "@/modules/platform/db-schema/workflow-triggers";
import { workflowEventsTable } from "./db-schema/workflow-events";
import { cellText } from "@/modules/shared/cell-text";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import type { Identity, Page, Row } from "@/modules/shared/types";
import { emitWorkflowEvent, workflowListeners, type EmitInput } from "./events";
import { pageChangedWait, pageChanges } from "./page-changed-wait";
import { registerWorkflowPageHook } from "@/modules/platform/workflow-page-hooks";

type Cells = Row["cells"];
export type RecordEventKind = "created" | "form" | "updated" | "overdue" | "sla";
// The event kinds of a record write (the immediate part asks for the same,
// so both share one lookup).
export function recordEventKinds(event: RecordEventKind, done = false): string[] {
  const base = event === "created" ? ["record.created"] : event === "form" ? ["record.created", "form.submitted"] : event === "updated" ? ["record.changed"] : [];
  return done ? [...base, "record.done"] : base;
}

// A record was created or changed: events for the workflows whose trigger
// has no immediate part (those run in modules/workflows/inline.ts).
export async function recordWorkflowEvents(input: { page: Page; rowId: string; actor: Identity | null; event: RecordEventKind; before?: Cells | null; after?: Cells; done?: boolean }) {
  const kinds = recordEventKinds(input.event, input.done);
  if (!kinds.length) return;
  const { queued } = await workflowListeners(input.page.workspace_id, kinds, input.page.id);
  if (!queued.size) return;
  const before = input.before || {},
    after = input.after || {};
  const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => cellText(before[k]) !== cellText(after[k]));
  for (const kind of kinds) {
    if (!queued.has(kind)) continue;
    const payload =
      kind === "record.changed" ? { before, after, changed } : kind === "record.created" ? { via: input.event === "form" ? "form" : "app" } : {};
    await emitWorkflowEvent(kind, { workspaceId: input.page.workspace_id, scopeId: input.page.id, pageId: input.page.id, rowId: input.rowId, payload, actorId: input.actor?.id ?? null, checked: true });
  }
}

async function pageRow(pageId: string) {
  // raw: the whole page row goes to the encryption check and into events.
  return await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
}
async function pageEvent(kind: string, pageId: string, actorId: string | null | undefined, payload: NonNullable<EmitInput["payload"]> = {}, extra: { rowId?: string | null; dedupeKey?: string; dueAt?: number; debounce?: boolean } = {}) {
  const page = await pageRow(pageId);
  if (!page) return;
  if (!(await workflowListeners(page.workspace_id, [kind], "")).queued.has(kind)) return;
  // End-to-end encrypted pages: ids only (no workflow may act on them anyway).
  const encrypted = await isEncryptedPage(page);
  await emitWorkflowEvent(kind, {
    workspaceId: page.workspace_id,
    pageId,
    rowId: extra.rowId ?? null,
    actorId: actorId ?? null,
    payload: encrypted ? Object.fromEntries(Object.entries(payload).filter(([k]) => k !== "text")) : payload,
    dedupeKey: extra.dedupeKey,
    dueAt: extra.dueAt,
    debounce: extra.debounce,
    checked: true,
  });
}
export const pageCreatedEvent = async (pageId: string, actorId: string | null | undefined) => {
  const page = await pageRow(pageId);
  if (page) await pageEvent("page.created", pageId, actorId, { kind: page.kind, parentId: page.parent_id, spaceId: page.space_id });
};
// A page's title or content changed (#829): one pending event per page and
// trigger, aimed at that trigger, moved on by every further change of the
// burst. The trigger's wait (pageChangedWait) is reckoned from all changes
// of the burst it watches, so a trigger gets one run per burst: 10 s after
// the last change while only the title changed, 2 minutes (typing) once the
// content changed too – or its own setting. A trigger watching titles only
// is not held back by content typed meanwhile.
export async function pageChangedEvent(pageId: string, actorId: string | null | undefined, changes: ("title" | "content")[]) {
  const page = await pageRow(pageId);
  if (!page) return;
  if (!(await workflowListeners(page.workspace_id, ["page.changed"], "")).queued.has("page.changed")) return;
  const wt = workflowTriggersTable;
  const triggers = await orm
    .select({ page_id: wt.page_id, node_id: wt.node_id, config: wt.config })
    .from(wt)
    .where(and(eq(wt.workspace_id, page.workspace_id), eq(wt.kind, "page.changed"), eq(wt.inline, 0), eq(wt.scope_id, "")))
    .orderBy(asc(wt.page_id), asc(wt.node_id));
  const now = Date.now();
  for (const t of triggers) {
    const stored: unknown = JSON.parse(t.config || "{}");
    if (stored === null) throw new TypeError("Invalid page trigger");
    const config = z.util.isObject(stored) ? stored : {};
    if (pageChangedWait(config, changes) === null) continue;
    const dedupeKey = `page.changed:${pageId}:${t.page_id}:${t.node_id}`;
    const e = workflowEventsTable;
    const [pending] = await orm.select({ payload: e.payload }).from(e).where(and(eq(e.dedupe_key, dedupeKey), isNull(e.dispatched_at))).limit(1);
    const payload: unknown = pending ? JSON.parse(pending.payload || "{}") : {};
    if (payload === null) throw new TypeError("Invalid page event");
    const before = pageChanges.safeParse((z.util.isObject(payload) && payload.changes) || []);
    if (!before.success) throw new TypeError("Invalid page changes");
    const burst = (["title", "content"] as const).filter((c) => before.data.includes(c) || changes.includes(c));
    const wait = pageChangedWait(config, burst)!;
    await emitWorkflowEvent("page.changed", {
      workspaceId: page.workspace_id,
      pageId,
      actorId: actorId ?? null,
      payload: { changes: burst, workflow: t.page_id, node: t.node_id },
      dedupeKey,
      dueAt: now + wait,
      debounce: true,
      checked: true,
    });
  }
}
export const pageMovedEvent = async (pageId: string, actorId: string | null | undefined, from: string | null, to: string | null) =>
  from !== to ? await pageEvent("page.moved", pageId, actorId, { from, to }) : undefined;
export const pageTaggedEvent = async (pageId: string, actorId: string | null | undefined, tags: { id: string; name: string }[]) => {
  for (const tag of tags) await pageEvent("page.tagged", pageId, actorId, { tagId: tag.id, tag: tag.name });
};
export const commentEvent = async (pageId: string, rowId: string | null, actorId: string | null | undefined, comment: { id: string | null; text: string; inline?: boolean; attachments?: number }) =>
  await pageEvent("comment.created", pageId, actorId, { commentId: comment.id, text: comment.text.slice(0, 10_000), inline: !!comment.inline, ...(!!comment.attachments && { attachments: comment.attachments }) }, { rowId });
export const mentionEvent = async (pageId: string, rowId: string | null, userId: string, actorId: string | null | undefined) =>
  await pageEvent("mention", pageId, actorId, { userId }, { rowId });
// A journal got the page of a day (modules/journal/journal.ts rollJournal): fires when
// the day's page is created, not at midnight (§6.1).
export async function journalDayEvent(dayId: string, journal: Page, date: string, actorId: string | null | undefined) {
  if (!(await workflowListeners(journal.workspace_id, ["journal.day"], journal.id)).queued.has("journal.day")) return;
  await emitWorkflowEvent("journal.day", { workspaceId: journal.workspace_id, scopeId: journal.id, pageId: dayId, actorId: actorId ?? null, payload: { date, journal: journal.id }, dedupeKey: `journal.day:${journal.id}:${date}`, checked: true });
}
// The documents module calls it through the platform slot (modules/documents/page-properties-server.ts).
registerWorkflowPageHook("pageTaggedEvent", pageTaggedEvent);
registerWorkflowPageHook("pageCreatedEvent", pageCreatedEvent);
