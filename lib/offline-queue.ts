// Record changes made without a connection. They are kept per person on the
// device, shown in the views right away and sent in order once the
// connection is back. A change to a record that was changed elsewhere in
// the meantime is merged field by field; fields changed on both sides and
// records deleted elsewhere become conflicts the person resolves.
import type { Field, Row } from "./types";
import { withDefaults } from "./field-defaults";
import { browserZone } from "./date-values";
import { IDEMPOTENCY_CODES } from "./idempotency-key";

// `key`: the Idempotency-Key the change is sent with, also on every later
// attempt (lib/idempotency-key.ts) – the one of the online attempt that
// failed without an answer, so a change that did arrive is not applied twice.
export type QueuedChange = { key?: string } & (
  | {
      id: string;
      kind: "update";
      pageId: string;
      rowId: string;
      version: number;
      cells: Record<string, unknown>;
      // Values before the change, to tell own from foreign changes.
      base: Record<string, unknown>;
      // All of the record's values when the change was made (#1412): a
      // record deleted elsewhere comes back whole ("Als neuen Eintrag
      // erstellen"). Changes queued before have none.
      snapshot?: Record<string, unknown>;
      at: number;
      // The server has it: the record's version after it. Shown until the
      // views have that version, else the value from before would come back
      // for a moment, and a change made then would be made on it.
      sent?: number;
    }
  | {
      id: string;
      kind: "create";
      pageId: string;
      rowId: string;
      cells: Record<string, unknown>;
      at: number;
      // Created on the server; leaves the queue once the views have it.
      sent?: boolean;
    }
  | {
      id: string;
      kind: "delete";
      pageId: string;
      rowId: string;
      at: number;
      // Deleted on the server; leaves the queue once the views know.
      sent?: boolean;
    }
  // Quick capture: title and text go into a new record once online.
  | {
      id: string;
      kind: "capture";
      pageId: string;
      rowId: string;
      title: string;
      text: string;
      // "+ Eigenschaft" (#1936): checked by the server when sent.
      fields?: Record<string, unknown>;
      timeZone?: string;
      // The record template (#1937); null: none, missing: the default.
      templateId?: string | null;
      at: number;
    }
  // A page's new title the server did not take yet. One per page.
  | OfflineTitleChange
  // A page made offline (#370, lib/offline-create.ts): created with this
  // id once online, then its content (the editor's, the board's or the
  // notebook's, kept on the device) is sent.
  | OfflinePageChange
  // A picture or file added offline: the blob waits in IndexedDB
  // (components/offline-uploads.ts) and is uploaded with this id.
  | OfflineUploadChange
);
export type OfflineTitleChange = {
  id: string;
  kind: "title";
  pageId: string;
  title: string;
  // The page's title before, and the titles typed on the way: one of them
  // may have reached the server although its answer never came.
  before: string[];
  at: number;
  key?: string;
};
export type OfflinePageKind = "document" | "database" | "whiteboard" | "notebook";
export type OfflinePageChange = {
  id: string;
  kind: "page";
  pageId: string;
  workspaceId: string;
  spaceId: string;
  parentId: string | null;
  pageKind: OfflinePageKind;
  title: string;
  icon: string;
  fullWidth?: boolean;
  // Databases: what they start as (lib/database-setup.ts) or a built-in
  // template with the ids of its example records.
  databaseKind?: string;
  starterTemplate?: string;
  rowIds?: string[];
  // Notebooks: the first sheet, drawn on offline.
  sheetId?: string;
  // The page exists on the server; its uploads or content still wait.
  created?: boolean;
  at: number;
  key?: string;
};
export type OfflineUploadChange = {
  id: string;
  kind: "upload";
  pageId: string;
  fileId: string;
  name: string;
  type: string;
  size: number;
  at: number;
  key?: string;
};
export type Conflict = {
  change: Extract<QueuedChange, { kind: "update" }>;
  // Fields changed on both sides with the current values, or null when the
  // record was deleted elsewhere.
  current: Record<string, unknown> | null;
  fields: string[];
};
// Properties Flowplan fills in itself: a recreated record never sends them.
const FILLED_IN = new Set(["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "time", "sla", "button"]);
// Values that stand on their own; links to records, files, people and
// sprints may be gone by now.
const PLAIN = new Set(["text", "number", "select", "multiselect", "checkbox", "date", "url", "email", "phone", "checklist", "aliases"]);
// The values of a record deleted elsewhere that "Als neuen Eintrag erstellen"
// recreates (#1412): the record as it was on this device – the change's
// snapshot or, for a change queued without one, the offline copy's record
// (`copy`) – with the offline change on top. Only properties that exist and
// this person may change; `plain` keeps only values that stand on their own
// (the second attempt when the server refused the first).
export function recreatedCells(
  change: Extract<QueuedChange, { kind: "update" }>,
  copy: Record<string, unknown> | null | undefined,
  fields?: Pick<Field, "id" | "type">[],
  readOnly: readonly string[] = [],
  plain = false,
): Record<string, unknown> {
  const all = { ...change.base, ...(change.snapshot ?? copy ?? {}), ...change.cells };
  if (!fields) return all;
  const locked = new Set(readOnly);
  const kept = new Set(
    fields.filter((f) => !FILLED_IN.has(f.type) && !locked.has(f.id) && (!plain || PLAIN.has(f.type))).map((f) => f.id),
  );
  // Text in a date property, from before one was refused there.
  const undated = new Set(plain ? fields.filter((f) => f.type === "date").map((f) => f.id) : []);
  const fits = (key: string, value: unknown) => !undated.has(key) || !value || /^\d{4}-\d{2}-\d{2}/.test(String(value));
  return Object.fromEntries(Object.entries(all).filter(([key, value]) => kept.has(key) && fits(key, value)));
}
export const queueableActions = new Set([
  "row.update",
  "row.create",
  "row.delete",
  "capture.record",
]);
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// The rows of a database as they look with the waiting changes applied.
// With the database's properties, a record made offline shows the defaults
// it gets once sent (#411, lib/field-defaults.ts), as of when it was made.
export function applyQueue(
  rows: Row[],
  queue: QueuedChange[],
  pageId: string,
  defaults?: { fields: Field[]; creator: string },
): Row[] {
  let result = rows;
  for (const change of queue) {
    if (change.pageId !== pageId) continue;
    if (change.kind === "create") {
      if (result.some((r) => r.id === change.rowId)) continue;
      const now = new Date(change.at).toISOString();
      result = [
        ...result,
        {
          id: change.rowId,
          page_id: pageId,
          cells: defaults ? withDefaults(defaults.fields, change.cells, { creator: defaults.creator, now: change.at, timeZone: browserZone() }) : change.cells,
          position: Number.MAX_SAFE_INTEGER,
          created_at: now,
          updated_at: now,
          created_by: "",
          updated_by: "",
          version: 1,
          role: "editor",
        },
      ];
    } else if (change.kind === "delete")
      result = result.filter((r) => r.id !== change.rowId);
    else if (change.kind === "capture" || change.kind === "title" || change.kind === "page" || change.kind === "upload") continue;
    else
      result = result.map((r) =>
        r.id === change.rowId && !(change.sent !== undefined && r.version >= change.sent)
          ? { ...r, cells: { ...r.cells, ...change.cells } }
          : r,
      );
  }
  return result;
}
// On the server already, in the queue only until the views have it.
export const isSent = (change: QueuedChange) => "sent" in change && change.sent !== undefined && change.sent !== false;
// Decides how a waiting change is sent against the record as it is now.
export function mergeChange(
  change: Extract<QueuedChange, { kind: "update" }>,
  current: Row | undefined,
):
  | { send: Record<string, unknown>; version: number }
  | { conflict: Conflict }
  | { skip: true } {
  if (!current)
    return {
      conflict: { change, current: null, fields: Object.keys(change.cells) },
    };
  const fields = Object.keys(change.cells);
  const foreign = fields.filter(
    (f) =>
      !same(current.cells[f], change.base[f]) &&
      !same(current.cells[f], change.cells[f]),
  );
  if (foreign.length)
    return {
      conflict: {
        change,
        current: Object.fromEntries(foreign.map((f) => [f, current.cells[f]])),
        fields: foreign,
      },
    };
  const send = Object.fromEntries(
    fields
      .filter((f) => !same(current.cells[f], change.cells[f]))
      .map((f) => [f, change.cells[f]]),
  );
  return Object.keys(send).length
    ? { send, version: current.version }
    : { skip: true };
}
// Answers after which a waiting change stays in the queue for the next
// flush instead of being discarded: the proxy while the app restarts (502,
// 503, 504 – what api() in components/ui.tsx calls transient and queues the
// change for), a timeout and a rate limit. 423 (the instance moves) is a
// final answer (lib/auth.ts checkOrigin).
const RETRY_STATUSES = new Set([408, 429, 502, 503, 504]);
export const retryLater = (status: number) => RETRY_STATUSES.has(status);
// "wait": no answer yet (also while the server still works on the first
// request with this key, which it says with a 409 – no conflict).
export function answerKind(status: number, body: { code?: unknown } | null): "ok" | "wait" | "applied" | "refused" {
  const ok = status >= 200 && status < 300;
  // No JSON: a proxy answered while the server restarts (#284) – even its
  // "404 page not found" says nothing about the change, which stays queued.
  if (body === null && !ok) return "wait";
  if (body?.code === IDEMPOTENCY_CODES.processing || retryLater(status)) return "wait";
  return ok ? "ok" : alreadyApplied(body?.code) ? "applied" : "refused";
}
// The server knows the key already: an earlier attempt, whose answer never
// came, was applied – as another request than the one from the queue (it
// carries other details), so there is no answer to repeat.
export const alreadyApplied = (code: unknown) => code === IDEMPOTENCY_CODES.mismatch || code === IDEMPOTENCY_CODES.applied;
// The conflicts once one is resolved, from the list as it is now: a flush
// may have added others while resolving waited for the server.
export const withoutConflict = (list: Conflict[], resolved: Conflict) =>
  list.filter((c) => c.change.id !== resolved.change.id);
// A command of queueableActions as it waits on the device.
export function queuedChange(b: Record<string, unknown>, rows: Row[], at: number, key: string): Exclude<QueuedChange, { kind: "title" | "page" | "upload" }> {
  const pageId = String(b.pageId),
    // One of the browser's ids, or a new one.
    rowId = typeof b.rowId === "string" ? b.rowId : crypto.randomUUID(),
    cells = (b.cells as Record<string, unknown>) || {},
    // One change, one id: kept by a closing window and queued by its request
    // that failed, it is still the same entry.
    shared = { id: key, pageId, rowId, at, key };
  if (b.action === "row.create") return { ...shared, kind: "create", cells };
  if (b.action === "capture.record") return { ...shared, kind: "capture", title: String(b.title || ""), text: String(b.text || ""), ...(b.fields && typeof b.fields === "object" ? { fields: b.fields as Record<string, unknown>, timeZone: typeof b.timeZone === "string" ? b.timeZone : undefined } : {}), ...(b.templateId === null || typeof b.templateId === "string" ? { templateId: b.templateId } : {}) };
  if (b.action === "row.delete") return { ...shared, kind: "delete" };
  const row = rows.find((r) => r.id === b.rowId);
  // The values the person saw (lib/row-patch.ts). Those shown now may hold
  // somebody else's newer change, which would be overwritten unasked.
  const seen = (b.base && typeof b.base === "object" ? b.base : row?.cells) as Record<string, unknown> | undefined;
  return {
    ...shared,
    kind: "update",
    version: Number(b.version),
    cells,
    base: Object.fromEntries(Object.keys(cells).map((f) => [f, seen?.[f] ?? null])),
    // The whole record, to bring it back if it is deleted elsewhere (#1412).
    ...(row ? { snapshot: { ...row.cells } } : {}),
  };
}
// The new title alone, as components/title-save.ts sends it.
export function onlyTitle(b: Record<string, unknown>): string | null {
  const patch = b.patch as Record<string, unknown> | undefined;
  if (b.action !== "page.update" || typeof b.pageId !== "string" || !patch || typeof patch !== "object") return null;
  return Object.keys(patch).length === 1 && typeof patch.title === "string" && patch.title.trim() ? patch.title : null;
}
// The queue with a page's new title, in place of one that waits already.
export function withTitle(queue: QueuedChange[], pageId: string, title: string, before: string, at: number, key: string): QueuedChange[] {
  const old = queue.find((c): c is OfflineTitleChange => c.kind === "title" && c.pageId === pageId);
  const next: OfflineTitleChange = { id: key, kind: "title", pageId, title, before: old ? [...new Set([...old.before, old.title])] : [before], at, key };
  return [...queue.filter((c) => c !== old), next];
}
// The title that waits for a page, if any.
export const waitingTitle = (queue: QueuedChange[], pageId: string) => queue.find((c): c is OfflineTitleChange => c.kind === "title" && c.pageId === pageId)?.title;
// What becomes of a waiting title, given the page's title now: somebody
// else's newer one stays.
export const titleOutcome = (change: OfflineTitleChange, current: string): "send" | "done" | "changed" =>
  current === change.title ? "done" : change.before.includes(current) ? "send" : "changed";
// Changes still on their way when a window went (lib/row-queue.ts unsent):
// an entry per window, taken over by the next one that opens.
export const sendingKey = (userId: string, windowId = "") => `${queueKey(userId)}:sending:${windowId}`;
export function takeOver(queue: QueuedChange[], left: QueuedChange[]) {
  const known = new Set(queue.map((c) => c.key || c.id));
  const next = [...queue];
  for (const c of left.filter((c) => !known.has(c.key || c.id)).sort((a, b) => a.at - b.at)) {
    // Before what was made after it: that may build on it.
    const later = next.findIndex((other) => other.at > c.at);
    next.splice(later < 0 ? next.length : later, 0, c);
  }
  return next;
}
export function queueKey(userId: string) {
  return `flowplan-offline-queue:${userId}`;
}
