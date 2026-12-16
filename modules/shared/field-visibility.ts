// The pure part of the field permissions (modules/record-access/field-access.ts has
// the rest, which asks who the person is): who reads and writes which
// property by its rule, derived properties that depend on hidden ones, and the
// cells stripped of what a reader may not see. In shared because notifications
// strip webhook events of properties public readers may not read
// (modules/notifications/webhook-emit.ts).
import { storedObject } from "@/modules/shared/stored-object";
import { formulaReferences } from "@/modules/shared/formula";
import type { Field, Role } from "@/modules/shared/types";
import type { AccessRule } from "@/modules/shared/field-access-rules";
import { z } from "zod";

export type FieldViewer = {
  role: Role | null;
  groups: ReadonlySet<string>;
  // Readers without an account (publications, share links, forms, webhooks).
  public?: boolean;
};
export const publicViewer: FieldViewer = {
  role: "viewer",
  groups: new Set(),
  public: true,
};
export const open = (rule?: AccessRule) => !rule || rule === "all";
export function ruleAllows(rule: AccessRule | undefined, viewer: FieldViewer) {
  if (open(rule)) return !!viewer.role;
  if (viewer.public || !viewer.role) return false;
  if (viewer.role === "owner") return true;
  if (rule === "editors") return viewer.role === "editor";
  if (rule === "owners") return false;
  return Array.isArray(rule.groups) && rule.groups.some((g) => viewer.groups.has(g));
}
// Whether a property carries a read or write rule at all.
export const readRestricted = (f: Pick<Field, "access">) => !open(f.access?.read);
export const writeRestricted = (f: Pick<Field, "access">) =>
  !open(f.access?.write) && f.access?.write !== "editors";
export const hasFieldAccess = (fields: Pick<Field, "access">[]) =>
  fields.some((f) => readRestricted(f) || writeRestricted(f));

// Properties a derived property reads in its own database.
function dependencies(field: Field, fields: Field[]): Field[] | "all" {
  const byRef = (ref: string) =>
    fields.find((f) => f.id === ref) || fields.findLast((f) => f.name === ref);
  const refs: (Field | undefined)[] = [];
  if (field.type === "formula") {
    const parsed = formulaReferences(field.formula || "");
    if (parsed?.dynamic) return "all";
    for (const name of parsed?.names || []) refs.push(byRef(name));
  }
  if (field.type === "rollup" && field.relationField)
    refs.push(fields.find((f) => f.id === field.relationField));
  if (field.type === "progress")
    refs.push(
      fields.find((f) => f.id === field.parentField),
      fields.find((f) => f.id === field.doneField),
    );
  if (field.type === "time")
    refs.push(fields.find((f) => f.id === field.estimateField));
  if (field.ai)
    for (const m of field.ai.prompt.matchAll(/\{([^{}\n]{1,100})\}/g))
      refs.push(byRef(m[1].trim()));
  return refs.filter((f): f is Field => !!f && f.id !== field.id);
}
// Ids of the properties a reader sees. `remote` answers for the property a
// rollup reads in the related database (unknown: hidden).
export function readableFieldIds(
  viewer: FieldViewer,
  fields: Field[],
  remote: (field: Field) => boolean = () => !viewer.public,
) {
  const result = new Map<string, boolean>();
  const visit = (field: Field, trail: Set<string>): boolean => {
    if (result.has(field.id)) return result.get(field.id)!;
    let ok = field.id === fields[0]?.id || ruleAllows(field.access?.read, viewer);
    if (ok && trail.has(field.id)) return true;
    if (ok) {
      const deps = dependencies(field, fields);
      const next = new Set(trail).add(field.id);
      ok =
        deps === "all"
          ? fields.every((f) => f.id === field.id || next.has(f.id) || visit(f, next))
          : deps.every((f) => next.has(f.id) || visit(f, next));
      if (ok && field.type === "rollup" && field.rollupField) ok = remote(field);
    }
    result.set(field.id, ok);
    return ok;
  };
  return new Set(fields.filter((f) => visit(f, new Set())).map((f) => f.id));
}
export function hiddenFieldIds(
  viewer: FieldViewer,
  fields: Field[],
  remote?: (field: Field) => boolean,
) {
  if (!fields.some((f) => readRestricted(f) || f.type === "rollup"))
    return new Set<string>();
  const readable = readableFieldIds(viewer, fields, remote);
  return new Set(fields.filter((f) => !readable.has(f.id)).map((f) => f.id));
}
export function canWriteField(viewer: FieldViewer, field: Field, readable: Set<string>) {
  if (!readable.has(field.id)) return false;
  if (viewer.public) return !writeRestricted(field) && !readRestricted(field);
  const rule = field.access?.write;
  return open(rule) || ruleAllows(rule, viewer);
}

type Cells = Record<string, unknown>;
// The cells without the hidden ones. With `fields` (the database's current
// properties), also without cells of no property: the values of a removed
// property are never read as anyone's (its read rule left with it).
type KnownFields = readonly { id: string }[];
export function stripCells<T extends Cells>(cells: T, hidden: Set<string>, fields?: KnownFields): Partial<T>;
export function stripCells(cells: string, hidden: Set<string>, fields?: KnownFields): string;
export function stripCells(cells: string | Cells, hidden: Set<string>, fields?: KnownFields): string | Cells;
export function stripCells<T>(cells: T, hidden: Set<string>, fields?: KnownFields): T | Cells | string;
export function stripCells<T>(cells: T, hidden: Set<string>, fields?: KnownFields) {
  if ((!hidden.size && !fields) || !cells) return cells;
  const known = fields ? new Set(fields.map((f) => f.id)) : null;
  const strip = (target: Cells) => {
    for (const key of hidden) delete target[key];
    if (known) for (const key of Object.keys(target)) if (!known.has(key)) delete target[key];
    return target;
  };
  const text = z.string().safeParse(cells);
  if (text.success) return JSON.stringify(strip(storedObject.parse(JSON.parse(text.data))));
  return strip({ ...storedObject.parse(cells) });
}
export function publicHiddenFieldIds(fields: Field[]) {
  return hiddenFieldIds(publicViewer, fields);
}
