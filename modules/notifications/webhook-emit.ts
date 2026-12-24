// Queuing webhook events (the emit half of modules/notifications/webhooks.ts):
// who may read what a webhook speaks for, the deliveries queued for the
// matching hooks and the workflow chat messages. Delivery itself (signing,
// the SSRF-checked send, retries) stays in webhooks.ts, so the document,
// board and workflow code that report an event import only this leaf and
// never load the delivery path.
//
// webhooks.ts registers here, when it loads, how queued deliveries are
// dispatched and how a mention reaches the workflow triggers
// (modules/workflows/hooks.ts); every entry point that sends events (the
// API handler, the instrumentation worker) loads webhooks.ts, so both are
// in place there. A process that never loads it queues the deliveries in
// the database (the worker sends them) and skips the workflow mention.
import { z } from "zod";
import { publicHiddenFieldIds, stripCells } from "@/modules/shared/field-visibility";
import { storedFieldsSchema } from "@/modules/shared/stored-fields";
import { metadataOnly } from "@/modules/workspaces/encrypted-space";
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { id, one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { databasesTable } from "@/modules/platform/db-schema/databases";
import { membersTable } from "@/modules/platform/db-schema/members";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { usersTable } from "@/modules/platform/db-schema/users";
import { webhookDeliveriesTable } from "@/modules/platform/db-schema/webhook-deliveries";
import { webhooksTable } from "@/modules/platform/db-schema/webhooks";
import { workspacesTable } from "@/modules/platform/db-schema/workspaces";
import { HttpError } from "@/modules/platform/http-error";
import { pageRole, requirePage, rowRoleResolver } from "@/modules/workspaces/permissions";
import { journalLocked, requireUnlocked } from "@/modules/workspaces/page-lock-check";
import { hookConfigSchema, type HookConfig, type Notice } from "./notification-templates";
import { buildNotice } from "./notification-events";
import type { BookingEvent, WebhookEvent } from "@/modules/notifications/webhook-events";
import type { Identity, Page, Row, User } from "@/modules/shared/types";

const w = webhooksTable,
  wd = webhookDeliveriesTable;

// The webhook whose own Slack thread a reply came from gets no echo of it.
export const runtime: typeof globalThis & {
  flowplanHookRun?: Promise<void>;
  flowplanHookTimer?: ReturnType<typeof setInterval>;
  flowplanHookQuiet?: string | null;
} = globalThis;
export async function quietly<T>(hookId: string, fn: () => T): Promise<T> {
  runtime.flowplanHookQuiet = hookId;
  try {
    return await fn();
  } finally {
    runtime.flowplanHookQuiet = null;
  }
}

// Registered by webhooks.ts when it loads (see the header). On globalThis
// because bundles may hold this module more than once.
const holder: typeof globalThis & {
  flowplanHookDispatch?: () => Promise<void>;
  flowplanHookMention?: (pageId: string, rowId: string | null, userId: string, actorId?: string) => Promise<void>;
} = globalThis;
export function registerWebhookDispatch(dispatch: () => Promise<void>): void {
  holder.flowplanHookDispatch = dispatch;
}
export function registerMentionEvent(mention: (pageId: string, rowId: string | null, userId: string, actorId?: string) => Promise<void>): void {
  holder.flowplanHookMention = mention;
}

export async function requireOwner(user: Identity, workspaceId: string) {
  if (user.demo) throw new HttpError(403, "In der Demo nicht verfügbar.");
  const m = membersTable;
  const [member] = await orm.select({ role: m.role }).from(m).where(and(eq(m.workspace_id, workspaceId), eq(m.user_id, user.id))).limit(1);
  if (member?.role !== "owner") throw new HttpError(403, "Nur Eigentümer verwalten Webhooks.");
}
// A webhook for one page: only one its owner may read, in this workspace.
export async function requireHookPage(user: Identity, workspaceId: string, pageId: string | null | undefined) {
  if (!pageId) return;
  const page = await requirePage(user, pageId);
  if (page.workspace_id !== workspaceId) throw new HttpError(404, "Seite nicht gefunden.");
  await requireUnlocked(user, page);
}

// The person a webhook speaks for: who set it up (webhooks from before
// that was kept: the workspace's first owner). None when they are gone.
export async function hookReader(hook: { workspace_id: string; created_by: string | null }): Promise<Identity | null> {
  const userId =
    hook.created_by ??
    // (The one who created the workspace, if still an owner.)
    (await orm
      .select({ user_id: membersTable.user_id })
      .from(membersTable)
      .innerJoin(workspacesTable, eq(workspacesTable.id, membersTable.workspace_id))
      .where(and(eq(membersTable.workspace_id, hook.workspace_id), eq(membersTable.role, "owner")))
      .orderBy(sql`case when ${membersTable.user_id} = ${workspacesTable.created_by} then 0 else 1 end`, asc(membersTable.user_id))
      .limit(1))[0]?.user_id;
  // The whole user row becomes an Identity other modules get: raw, so no column is left out.
  const user = userId ? (await one<User>("SELECT * FROM users WHERE id=? AND disabled=0", userId)) : undefined;
  return user ? ({ ...user, groups: [], isAdmin: false }) : null;
}
// Whether that person may read the page (and record) an event is about.
export async function readerMaySee(reader: Identity | null, pageId: string, rowId: string | null | undefined) {
  if (!reader) return false;
  // The whole page row goes to pageRole and journalLocked: raw, so no column is left out.
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  const role = page ? (await pageRole(reader, page)) : null;
  // Below a journal behind a PIN the reader has not entered: nothing goes out.
  if (!page || !role || await journalLocked(reader, page)) return false;
  const recordId = z.string().safeParse(rowId).data;
  if (recordId === undefined) return true;
  const r = rowsTable;
  const [row] = await orm.select({ id: r.id, access: r.access, created_by: r.created_by }).from(r).where(and(eq(r.id, recordId), eq(r.page_id, page.id))).limit(1);
  return !!row && !!(await rowRoleResolver(reader, page, role))(row);
}

export const parseConfig = (raw: string): HookConfig => {
  const parsed = hookConfigSchema.safeParse(JSON.parse(raw || "{}"));
  return parsed.success ? parsed.data : hookConfigSchema.parse({});
};

type EventData = {
  pageId?: string;
  rowId?: string | null;
  cells?: Row["cells"];
  changed?: string[];
  userId?: string;
  text?: string;
  title?: string;
  kind?: string | null;
  parentId?: string | null;
  source?: string;
  attachments?: number;
  anonymous?: boolean;
  encrypted?: boolean;
  // A comment from outside (#1093, modules/capture/requester-mail.ts): a requester's reply by mail.
  external?: boolean;
};
type DeliveryData = EventData & {
  workspace?: string;
  date?: string;
  items?: Notice["items"];
  runId?: string;
  url?: string;
};
export type DeliveryEnvelope = {
  event: Notice["event"];
  id: string;
  createdAt: string;
  workspaceId: string;
  data: DeliveryData;
  notice?: Notice;
};

export async function queueDelivery(hook: { id: string; format: string }, workspaceId: string, event: Notice["event"], data: DeliveryData, notice: () => Notice | Promise<Notice>) {
  const envelope: DeliveryEnvelope = { event, id: id(), createdAt: new Date().toISOString(), workspaceId, data };
  // Chat formats render at delivery time (current template); the notice
  // holds what is needed, taken now from the database.
  if (hook.format !== "json") envelope.notice = await notice();
  const deliveryId = id();
  await orm.insert(wd).values({ id: deliveryId, webhook_id: hook.id, body: JSON.stringify(envelope), next_at: Date.now(), created_at: Date.now() });
  return deliveryId;
}

// Queues the event for every matching webhook of the workspace whose owner
// may read the page (and record) it is about – a member's private space
// stays private. Runs inside the command transaction; delivery happens
// afterwards in the worker. `actor` is the name of the person who caused it
// (chat messages show it).
export async function emitWebhook(
  workspaceId: string,
  event: WebhookEvent,
  data: EventData,
  actor?: string | null,
) {
  const hooks = await orm
    .select({ id: w.id, workspace_id: w.workspace_id, events: w.events, page_id: w.page_id, format: w.format, created_by: w.created_by })
    .from(w)
    .where(eq(w.workspace_id, workspaceId));
  let queued = 0;
  // Pages of end-to-end encrypted spaces: ids only, never content.
  data = await metadataOnly(data);
  // Receivers are outside: properties with a read rule are never sent
  // (modules/record-access/field-access.ts), nor cells of no property (a removed property's
  // values).
  if (data.pageId && (data.cells || data.changed) && hooks.length) {
    const fields = storedFieldsSchema.parse(
      JSON.parse(
        String((await orm.select({ fields: databasesTable.fields }).from(databasesTable).where(eq(databasesTable.page_id, data.pageId)).limit(1))[0]?.fields || "[]"),
      ),
    );
    const hidden = publicHiddenFieldIds(fields);
    if (hidden.size || data.cells)
      data = {
        ...data,
        ...(!!data.cells && { cells: stripCells(data.cells, hidden, fields) }),
        ...(Array.isArray(data.changed) && { changed: data.changed.filter((key) => !hidden.has(key)) }),
      };
  }
  // One notice per reader: titles of related records as they may read them.
  const notices = new Map<string, Notice>();
  for (const hook of hooks) {
    if (hook.id === runtime.flowplanHookQuiet) continue;
    const events: WebhookEvent[] = JSON.parse(hook.events);
    if (!events.includes(event)) continue;
    if (hook.page_id && hook.page_id !== data.pageId) continue;
    const reader = await hookReader(hook);
    if (data.pageId && !(await readerMaySee(reader, data.pageId, data.rowId))) continue;
    await queueDelivery(hook, workspaceId, event, data, async () => {
      const key = reader?.id || "";
      if (!notices.has(key)) notices.set(key, await buildNotice(event, data, actor, reader));
      return notices.get(key)!;
    });
    queued++;
  }
  if (queued) queueMicrotask(() => holder.flowplanHookDispatch?.());
}

type BookingData = DeliveryData & { bookingId: string };
// A booking (#1657), for every webhook of the workspace whose maker may
// follow it: `dataFor` answers what they may know, null for nothing. Not for
// webhooks of a single page: a booking belongs to none. Without a maker
// (their account is gone) nobody is asked in their place.
export async function emitBookingWebhook<Data extends BookingData>(workspaceId: string, event: BookingEvent, dataFor: (reader: Identity) => Promise<Data | null>, notice: (data: Data, config: HookConfig) => Notice) {
  const hooks = await orm
    .select({ id: w.id, workspace_id: w.workspace_id, events: w.events, format: w.format, config: w.config, created_by: w.created_by })
    .from(w)
    .where(and(eq(w.workspace_id, workspaceId), isNull(w.page_id), isNotNull(w.created_by)));
  let queued = 0;
  for (const hook of hooks) {
    const events: WebhookEvent[] = JSON.parse(hook.events);
    if (!hook.created_by || !events.includes(event)) continue;
    const reader = await hookReader(hook);
    const data = reader && (await dataFor(reader));
    if (!data) continue;
    await queueDelivery(hook, workspaceId, event, data, () => notice(data, parseConfig(hook.config)));
    queued++;
  }
  if (queued) queueMicrotask(() => holder.flowplanHookDispatch?.());
}

// A person was mentioned in a page or record document.
export async function mentionWebhook(workspaceId: string, pageId: string, rowId: string | null, userId: string, actor: string, actorId?: string) {
  const name = (await orm.select({ name: usersTable.name }).from(usersTable).where(eq(usersTable.id, userId)).limit(1))[0]?.name || "";
  await emitWebhook(workspaceId, "mention", { pageId, rowId, userId, text: name }, actor);
  // Workflows with a mention trigger (modules/workflows/hooks.ts).
  await holder.flowplanHookMention?.(pageId, rowId, userId, actorId);
}

// A workflow's message to a released chat webhook: delivered like every
// other event (retries, sealed credentials, the platform's formatter).
export async function queueWorkflowMessage(input: { hookId: string; workspaceId: string; pageId: string; page: string; title: string; text: string; url: string; actor: string; runId: string }) {
  const [hook] = await orm.select({ id: w.id, format: w.format, config: w.config }).from(w).where(and(eq(w.id, input.hookId), eq(w.workspace_id, input.workspaceId))).limit(1);
  if (!hook || parseConfig(hook.config).workflows !== true) return null;
  const notice: Notice = { event: "workflow.message", title: input.title, page: input.page, url: input.url, actor: input.actor, at: new Date().toISOString(), changes: [], text: input.text };
  const data = { pageId: input.pageId, runId: input.runId, title: input.title, text: input.text, url: input.url };
  const deliveryId = await queueDelivery(hook, input.workspaceId, "workflow.message", data, () => notice);
  queueMicrotask(() => holder.flowplanHookDispatch?.());
  return deliveryId;
}
