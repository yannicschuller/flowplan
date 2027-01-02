// What this person may change of a record, asked by every control that
// offers it (menus, handles, drags, shortcuts, buttons for new records) in
// one place: the database is editable for them, the record is not read-only
// (record permissions) and the property neither (field permissions, or kept
// by a directory or device calendar). The server checks the same again.
// Client-safe; tests/record-rights.test.ts.
import type { Field, Row } from "./types";

export type RecordRights = { editable: boolean; readOnlyFields?: Iterable<string> };
type Some = Pick<Field, "id" | "type">;
const COMPUTED = new Set<Field["type"]>(["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "time", "sla", "last_contact", "next_step", "button"]);

export const recordWritable = (who: RecordRights, row: Pick<Row, "role"> | undefined) => who.editable && !!row && row.role !== "viewer";
// Several records are changed all or none (rows.bulk, rows.transfer).
export const recordsWritable = (who: RecordRights, rows: readonly Pick<Row, "role">[]) => rows.length > 0 && rows.every((r) => recordWritable(who, r));
// The records of a selection: of a large table (`partial`) those chosen on
// another page are not loaded here, and the server says it then.
export function selectionWritable(who: RecordRights, ids: readonly string[], rows: readonly Pick<Row, "id" | "role">[], partial: boolean) {
  const here = rows.filter((r) => ids.includes(r.id));
  return here.length ? recordsWritable(who, here) : partial && who.editable && ids.length > 0;
}
const open = (who: RecordRights, field: Some | undefined) => who.editable && !!field && ![...(who.readOnlyFields || [])].includes(field.id);
// A property a new record can get, or a record get by moving to another group.
export const fieldWritable = (who: RecordRights, field: Some | undefined) => open(who, field) && !COMPUTED.has(field!.type);

// Moving a record in a timeline or calendar writes both dates it has,
// dragging one edge only that edge's.
export type ScheduleEdge = "move" | "start" | "end";
export const scheduleEdge = (operation: string): ScheduleEdge => (operation.startsWith("resize") ? (operation.endsWith("start") ? "start" : "end") : "move");
export function scheduleWritable(who: RecordRights, row: Pick<Row, "role" | "cells">, start: Some | undefined, end: Some | undefined, edge: ScheduleEdge = "move") {
  if (!recordWritable(who, row) || !start) return false;
  if (edge === "start") return open(who, start);
  if (edge === "end") return open(who, end ?? start);
  return open(who, start) && (!end || open(who, end) || !row.cells[end.id]);
}
