// Record changes made without a connection. They are kept per person on the
// device, shown in the views right away and sent in order once the
// connection is back. A change to a record that was changed elsewhere in
// the meantime is merged field by field; fields changed on both sides and
// records deleted elsewhere become conflicts the person resolves.
import type { Field, Row } from "@/modules/shared/types";
import { withDefaults } from "@/modules/database-model/field-defaults";
import { browserZone } from "@/modules/shared/date-values";
import { newIdempotencyKey } from "@/modules/platform/idempotency-key";
import type { CommandRunner } from "@/modules/platform/command-runner";

// `key`: the Idempotency-Key the change is sent with, also on every later
// attempt (modules/platform/idempotency-key.ts) – the one of the online attempt that
// failed without an answer, so a change that did arrive is not applied twice.
export type QueuedChange = { key?: string } & (
  | {
      id: string;
      kind: "update";
      pageId: string;
      rowId: string;
      version: number;
      cells: Row["cells"];
      // Values before the change, to tell own from foreign changes.
      base: Row["cells"];
      // All of the record's values when the change was made (#1412): a
      // record deleted elsewhere comes back whole ("Als neuen Eintrag
      // anlegen"). Changes queued before have none.
      snapshot?: Row["cells"];
      at: number;
    }
  | {
      id: string;
      kind: "create";
      pageId: string;
      rowId: string;
      cells: Row["cells"];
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
    }
  // Quick capture: title and text go into a new record once online.
  | {
      id: string;
      kind: "capture";
      pageId: string;
      rowId: string;
      title: string;
      text: string;
      at: number;
    }
  // A page made offline (#370, modules/offline/offline-create.ts): created with this
  // id once online, then its content (the editor's, the board's or the
  // notebook's, kept on the device) is sent.
  | OfflinePageChange
  // A picture or file added offline: the blob waits in IndexedDB
  // (modules/offline/ui/offline-uploads.ts) and is uploaded with this id.
  | OfflineUploadChange
);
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
  // Databases: what they start as (modules/database-model/database-setup.ts) or a built-in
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
  current: Row["cells"] | null;
  fields: string[];
};
// Properties Flowplan fills in itself: a recreated record never sends them.
const FILLED_IN = new Set(["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "time", "sla"]);
// Values that stand on their own; links to records, files, people and
// sprints may be gone by now.
const PLAIN = new Set(["text", "number", "select", "multiselect", "checkbox", "date", "url", "email", "phone", "checklist", "aliases"]);
// The values of a record deleted elsewhere that "Als neuen Eintrag anlegen"
// recreates (#1412): the record as it was on this device – the change's
// snapshot or, for a change queued without one, the offline copy's record
// (`copy`) – with the offline change on top. Only properties that exist and
// this person may change; `plain` keeps only values that stand on their own
// (the second attempt when the server refused the first).
export function recreatedCells(
  change: Extract<QueuedChange, { kind: "update" }>,
  copy: Row["cells"] | null | undefined,
  fields?: Pick<Field, "id" | "type">[],
  readOnly: readonly string[] = [],
  plain = false,
): Row["cells"] {
  const all = { ...change.base, ...(change.snapshot ?? copy), ...change.cells };
  if (!fields) return all;
  const locked = new Set(readOnly);
  const kept = new Set(
    fields.filter((f) => !FILLED_IN.has(f.type) && !locked.has(f.id) && (!plain || PLAIN.has(f.type))).map((f) => f.id),
  );
  return Object.fromEntries(Object.entries(all).filter(([key]) => kept.has(key)));
}
export const queueableActions = new Set([
  "row.update",
  "row.create",
  "row.delete",
  "capture.record",
]);
type SentCommand = Parameters<CommandRunner>[1];
const NOT_QUEUED = new Map([
  ["row.update", ["databaseVersion"]],
  ["row.create", ["filterCells", "match", "notes", "rawTemplate"]],
  ["capture.record", ["url", "article", "templateId"]],
]);
export const queuedAsSent = (b: SentCommand) =>
  (b.action !== "row.create" || b.templateId === null) && (NOT_QUEUED.get(String(b.action)) ?? []).every((key) => b[key] === undefined);
const overtaking = new Set(["row.update", "row.delete", "row.schedule"]);
export function waitsBehind(queue: QueuedChange[], b: SentCommand) {
  const bulk = b.action === "rows.bulk" && b.operation === "update" && Array.isArray(b.rows) ? b.rows.map((r) => r.id) : [];
  const records = new Set<unknown>(overtaking.has(String(b.action)) ? [b.rowId] : bulk);
  return queue.some((c) => "rowId" in c && c.pageId === b.pageId && records.has(c.rowId) && !(c.kind === "create" && c.sent));
}
const same = (a: Row["cells"][string], b: Row["cells"][string]) =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

// The rows of a database as they look with the waiting changes applied.
// With the database's properties, a record made offline shows the defaults
// it gets once sent (#411, modules/database-model/field-defaults.ts), as of when it was made.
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
    else if (change.kind === "capture" || change.kind === "page" || change.kind === "upload") continue;
    else
      result = result.map((r) =>
        r.id === change.rowId
          ? { ...r, cells: { ...r.cells, ...change.cells } }
          : r,
      );
  }
  return result;
}
export const changeBase = (cells: Row["cells"], submitted: Row["cells"] | undefined, row: Row | undefined): Row["cells"] =>
  Object.fromEntries(Object.keys(cells).map((f) => [f, (submitted && Object.hasOwn(submitted, f) ? submitted[f] : row?.cells[f]) ?? null]));
export const updateCommand = (change: Extract<QueuedChange, { kind: "update" }>) => ({
  action: "row.update" as const,
  pageId: change.pageId,
  rowId: change.rowId,
  version: change.version,
  cells: change.cells,
  base: change.base,
});
export const mergedKey = (key: string) => `${key.slice(0, 120)}-merged`;
export const updateKey = () => mergedKey(newIdempotencyKey().padEnd(120, "-"));
export function updateAttempts(change: Extract<QueuedChange, { kind: "update" }>, sentBefore: boolean) {
  const command = updateCommand(change);
  const key = change.key || change.id;
  const last = mergedKey(key);
  const direct = key === last && (sentBefore || JSON.stringify(change.base ?? {}).length <= 2000);
  return direct ? [{ key, command }] : [{ key, command: { ...command, base: undefined } }, { key: last, command }];
}
// Decides how a waiting change is sent against the record as it is now.
export function mergeChange(
  change: Extract<QueuedChange, { kind: "update" }>,
  current: Row | undefined,
):
  | { send: Row["cells"]; version: number }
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
// 503, 504 – what api() in modules/ui/ui/ui.tsx calls transient and queues the
// change for), a timeout and a rate limit. 423 (the instance moves) is a
// final answer (modules/auth/auth.ts checkOrigin).
const RETRY_STATUSES = new Set([408, 429, 502, 503, 504]);
export const retryLater = (status: number) => RETRY_STATUSES.has(status);
// The conflicts once one is resolved, from the list as it is now: a flush
// may have added others while resolving waited for the server.
export const withoutConflict = (list: Conflict[], resolved: Conflict) =>
  list.filter((c) => c.change.id !== resolved.change.id);
function queueKey(userId: string) {
  return `flowplan-offline-queue:${userId}`;
}
// Where the person's waiting changes, the refused ones and the conflicts
// lie on the device (localStorage): the queue (modules/offline/ui/offline-queue.tsx)
// writes them, the copy's cleanup (modules/offline/ui/offline.ts) keeps what they name.
export function queueKeys(userId: string) {
  const queue = queueKey(userId);
  return { queue, failed: `${queue}:failed`, conflicts: `${queue}:conflicts` };
}
