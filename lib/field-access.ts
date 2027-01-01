import { all, one } from "./db";
import { HttpError } from "./auth";
import { pageRole } from "./permissions";
import { withoutHiddenPoints, type DatabaseSettings } from "./database-settings-schema";
import { shownVocabularySpaces } from "./vocabulary-spaces";
import { formulaReferences } from "./formula";
import type { Field, Identity, Page, Role } from "./types";
import { guestTagOptions } from "./tag-fields";
import { readablePickerFilters } from "./relation-default-filter-server";
import { ruleFieldIds, withoutHiddenRules } from "./field-required";

// Field-level permissions: a property may be readable or writable only for
// some people. Rules, per property (`Field.access`):
//
//   read  (default "all")     who sees the property and its values
//   write (default "editors") who changes its values
//
//   "all"      everyone with access to the database page
//   "editors"  editors and owners of the page
//   "owners"   owners of the page
//   {groups}   members of one of these workspace groups (and owners)
//
// Page owners always read and write every property (they manage the schema).
// Field rules only narrow the page and record permissions: writing still
// needs edit rights on the page and the record, and a property that cannot be
// read cannot be written. The title property (the first one) is always
// visible.
//
// Derived properties: a formula, rollup, AI property, progress or time
// property is treated as unavailable (hidden) for everyone who may not read
// one of the properties it reads, so its result never leaks a hidden value.
// A formula with a computed prop() argument depends on every property.
//
// Public readers (publications, share links, forms, webhooks, calendar
// subscriptions without a person) only ever see properties without a read
// rule, and no buttons (#2087); share links with edit rights change only properties without a write
// rule narrower than "editors".
import type { AccessRule, FieldAccess } from "./field-access-rules";
export type { AccessRule, FieldAccess } from "./field-access-rules";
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
export async function fieldViewer(
  user: Identity,
  page: Page,
  role?: Role | null,
): Promise<FieldViewer> {
  if (role === undefined) role = await pageRole(user, page);
  return {
    role,
    groups: new Set([
      ...(user.groups || []),
      ...(await all<{ group_id: string }>(
        "SELECT group_id FROM group_members WHERE user_id=?",
        user.id,
      )).map((g) => g.group_id),
    ]),
  };
}
const open = (rule?: AccessRule) => !rule || rule === "all";
export function ruleAllows(rule: AccessRule | undefined, viewer: FieldViewer) {
  if (open(rule)) return !!viewer.role;
  if (viewer.public || !viewer.role) return false;
  if (viewer.role === "owner") return true;
  if (rule === "editors") return viewer.role === "editor";
  if (rule === "owners") return false;
  return typeof rule === "object" && rule.groups.some((g) => viewer.groups.has(g));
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
    // A button is there to be pressed by someone with an account (#2087).
    if (viewer.public && field.type === "button") ok = false;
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
  if (!fields.some((f) => readRestricted(f) || f.type === "rollup" || (viewer.public && f.type === "button")))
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

const storedFields = async (pageId: string): Promise<Field[]> =>
  JSON.parse(
    String((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields || "[]"),
  );
// Rollups read a property of another database: visible when the person may
// read that page and that property there (nested rollups a few levels deep).
// Resolved ahead for every rollup of `fields` (readableFieldIds is
// synchronous): the answer per field.
// `as`: with these rules instead of the person's own (openFields).
async function remoteResolver(user: Identity, fields: Field[], depth = 0, as?: FieldViewer): Promise<(field: Field) => boolean> {
  const cache = new Map<string, Set<string> | null>();
  const answers = new Map<string, boolean>();
  for (const field of fields) {
    if (field.type !== "rollup" || !field.rollupField) continue;
    const pageId = fields.find((r) => r.id === field.relationField)?.relationPage;
    if (!pageId) {
      answers.set(field.id, true);
      continue;
    }
    if (depth > 3) {
      answers.set(field.id, false);
      continue;
    }
    if (!cache.has(pageId)) {
      const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", pageId);
      const role = page ? await pageRole(user, page) : null;
      const target = page ? await storedFields(pageId) : [];
      cache.set(
        pageId,
        page && role ? readableFieldIds(as ?? (await fieldViewer(user, page, role)), target, await remoteResolver(user, target, depth + 1, as)) : null,
      );
    }
    answers.set(field.id, !!cache.get(pageId)?.has(field.rollupField));
  }
  return (field: Field) => answers.get(field.id) ?? true;
}
const needsCheck = (fields: Field[]) =>
  fields.some((f) => readRestricted(f) || (f.type === "rollup" && !!f.rollupField));
// Hidden property ids for a person in a database (by its stored schema
// unless `fields` is given).
export async function hiddenFieldsFor(
  user: Identity,
  page: Page,
  fields?: Field[],
  role?: Role | null,
): Promise<Set<string>> {
  if (fields === undefined) fields = await storedFields(page.id);
  if (!needsCheck(fields)) return new Set();
  return hiddenFieldIds(
    await fieldViewer(user, page, role === undefined ? (await pageRole(user, page)) : role),
    fields,
    await remoteResolver(user, fields),
  );
}
// The properties a person sees, in order.
// Guests see as options of tag-backed properties only the tags used in the
// records they see (lib/tag-fields.ts).
export async function visibleFields(user: Identity, page: Page, fields: Field[]) {
  const hidden = await hiddenFieldsFor(user, page, fields);
  // Filters of relation pickers (#1709): without conditions on properties of
  // the linked database that this person does not see.
  // "Pflichtfeld" conditions (#1953) on a hidden property: the whole rule stays out.
  const shown = hidden.size ? withoutHiddenRules(fields, hidden).filter((f) => !hidden.has(f.id)) : fields;
  return await readablePickerFilters(user, await guestTagOptions(user, page, shown));
}
// The properties with the "Pflichtfeld" rules that count for this person's
// changes (null: someone without an account): not those with a condition on a
// property they may not read (#1953, lib/field-required.ts), whose value a
// refusal or a filled-in option would tell. For checks and defaults, never
// to be stored.
export async function ruledFields(user: Identity | null, page: Page, fields: Field[]): Promise<Field[]> {
  if (!fields.some((f) => f.requiredWhen)) return fields;
  return withoutHiddenRules(fields, user ? await hiddenFieldsFor(user, page, fields) : publicHiddenFieldIds(fields));
}
// database.update: a rule with a condition on a property hidden from this
// person stays as stored (they do not see it), and a new condition on one is
// refused in the words of a property that does not exist. Changes `next` in
// place.
export async function keepRequiredRules(user: Identity, page: Page, next: Field[], previous: Field[]) {
  if (![...next, ...previous].some((f) => f.requiredWhen)) return;
  const hidden = await hiddenFieldsFor(user, page, previous);
  const known = new Set([...next, ...previous].map((f) => f.id));
  const names = (f: Field | undefined, ids: ReadonlySet<string>) => !!f?.requiredWhen && [...ruleFieldIds(f)].some((id) => ids.has(id));
  for (const f of next) {
    if (hidden.has(f.id)) continue;
    const old = previous.find((p) => p.id === f.id);
    if (names(old, hidden)) {
      f.required = old!.required;
      f.requiredWhen = old!.requiredWhen;
    } else if ([...ruleFieldIds(f)].some((id) => hidden.has(id) || !known.has(id)))
      throw new HttpError(400, "Eine Bedingung für das Pflichtfeld verweist auf eine unbekannte Eigenschaft.");
  }
}
// Ids of the properties not everyone with access to the database reads, with
// what is worked out from them, also in related databases: left out where
// anyone may look (a display on the wall, lib/displays/render), whatever the
// person behind it may read.
export async function restrictedFieldIds(user: Identity, fields: Field[]): Promise<Set<string>> {
  return needsCheck(fields) || fields.some((f) => f.type === "button") ? hiddenFieldIds(publicViewer, fields, await remoteResolver(user, fields, 0, publicViewer)) : new Set();
}
export async function readableDatabase<D extends { fields: Field[]; settings?: DatabaseSettings }>(user: Identity, page: Page, d: D): Promise<D> {
  const settings = d.settings && (await shownVocabularySpaces(user, page, withoutHiddenPoints(d.settings, await hiddenFieldsFor(user, page, d.fields))));
  return { ...d, ...(settings ? { settings } : {}), fields: await visibleFields(user, page, d.fields) };
}
// The cells without the hidden ones. With `fields` (the database's current
// properties), also without cells of no property: the values of a removed
// property are never read as anyone's (its read rule left with it).
export function stripCells<T>(cells: T, hidden: Set<string>, fields?: readonly { id: string }[]): T {
  if ((!hidden.size && !fields) || !cells) return cells;
  const known = fields ? new Set(fields.map((f) => f.id)) : null;
  const strip = (target: Record<string, unknown>) => {
    for (const key of hidden) delete target[key];
    if (known) for (const key of Object.keys(target)) if (!known.has(key)) delete target[key];
    return target;
  };
  if (typeof cells === "string") return JSON.stringify(strip(JSON.parse(cells) as Record<string, unknown>)) as T;
  return strip({ ...(cells as Record<string, unknown>) }) as T;
}
// Records without the cells a person may not read (cells stored as JSON
// text or as an object).
export async function stripHiddenCells<T extends { cells?: unknown }>(
  user: Identity,
  page: Page,
  rows: T[],
  fields?: Field[],
): Promise<T[]> {
  if (!rows.length) return rows;
  const hidden = await hiddenFieldsFor(user, page, fields || await storedFields(page.id));
  return hidden.size ? rows.map((r) => ({ ...r, cells: stripCells(r.cells, hidden) })) : rows;
}
export function publicHiddenFieldIds(fields: Field[]) {
  return hiddenFieldIds(publicViewer, fields);
}
// Visible properties a person may not change (shown read-only).
export async function readOnlyFieldIds(user: Identity, page: Page, fields: Field[]) {
  if (!fields.some((f) => writeRestricted(f) || readRestricted(f))) return [];
  const viewer = await fieldViewer(user, page);
  const readable = readableFieldIds(viewer, fields, await remoteResolver(user, fields));
  return fields.filter((f) => readable.has(f.id) && !canWriteField(viewer, f, readable)).map((f) => f.id);
}
// Properties a person may not change: hidden or read-only for them (record
// templates carry only the others, lib/row-documents.ts).
export async function unwritableFieldIds(user: Identity, page: Page, fields: Field[]) {
  if (!fields.some((f) => writeRestricted(f) || readRestricted(f)) && !needsCheck(fields)) return new Set<string>();
  const viewer = await fieldViewer(user, page);
  const readable = readableFieldIds(viewer, fields, await remoteResolver(user, fields));
  return new Set(fields.filter((f) => !canWriteField(viewer, f, readable)).map((f) => f.id));
}
// What a database rule may read and change: the rights its person has now
// (whoever set it up). A rule without one – or whose person is gone from the
// page – counts as a reader without an account: only what everyone may read
// and change. `person`: null then, and where nothing depends on it.
export type StandingRights = { person: Identity | null; hidden: Set<string>; locked: Set<string> };
export async function standingRights(userId: string | null | undefined, page: Page, fields: Field[]): Promise<StandingRights> {
  if (!hasFieldAccess(fields) && !fields.some((f) => f.type === "relation" || f.type === "rollup")) return { person: null, hidden: new Set(), locked: new Set() };
  const user = userId ? await one<Identity>("SELECT * FROM users WHERE id=? AND disabled=0", userId) : undefined;
  const person = user ? ({ ...user, groups: [], isAdmin: false } as Identity) : null;
  const role = person ? await pageRole(person, page) : null;
  if (person && role) return { person, hidden: await hiddenFieldsFor(person, page, fields, role), locked: await unwritableFieldIds(person, page, fields) };
  const readable = readableFieldIds(publicViewer, fields);
  const hidden = publicHiddenFieldIds(fields);
  // A rule keeps its button: no value of it can be told.
  for (const f of fields) if (f.type === "button" && !readRestricted(f)) hidden.delete(f.id);
  return { person: null, hidden, locked: new Set(fields.filter((f) => !canWriteField(publicViewer, f, readable)).map((f) => f.id)) };
}
export const HIDDEN_FIELD_MESSAGE = "Eigenschaft kann nicht bearbeitet werden.";
export function fieldWriteMessage(field: Pick<Field, "name">) {
  return `„${field.name}“ ist nur für bestimmte Personen bearbeitbar.`;
}
// Refuses a change to properties the person may not write (403).
export async function assertFieldsWritable(
  user: Identity,
  page: Page,
  fields: Field[],
  keys: Iterable<string>,
  viewer?: FieldViewer,
) {
  if (viewer === undefined) viewer = await fieldViewer(user, page);
  const list = [...keys];
  if (!list.length) return;
  const touched = fields.filter((f) => list.includes(f.id));
  if (!touched.some((f) => readRestricted(f) || writeRestricted(f)) && !needsCheck(fields)) return;
  const readable = readableFieldIds(viewer, fields, await remoteResolver(user, fields));
  for (const f of touched)
    // A hidden property's name is not said.
    if (!canWriteField(viewer, f, readable)) throw new HttpError(403, readable.has(f.id) ? fieldWriteMessage(f) : HIDDEN_FIELD_MESSAGE);
}
// Public writers (share links with edit rights, forms).
export function publicWritable(field: Field, fields: Field[]) {
  return canWriteField(publicViewer, field, readableFieldIds(publicViewer, fields));
}

// Rules as stored: groups must exist in the workspace, the title property
// stays open, and only page owners change rules.
export async function validateFieldAccess(
  user: Identity,
  page: Page,
  next: Field[],
  previous: Field[],
) {
  const same = (a?: FieldAccess, b?: FieldAccess) =>
    JSON.stringify(normalAccess(a) || null) === JSON.stringify(normalAccess(b) || null);
  const owner = (await pageRole(user, page)) === "owner";
  if (!owner) {
    const viewer = await fieldViewer(user, page);
    const readable = readableFieldIds(viewer, previous, await remoteResolver(user, previous));
    for (const old of previous)
      if (!next.some((f) => f.id === old.id) && readable.has(old.id) && !canWriteField(viewer, old, readable))
        throw new HttpError(403, fieldWriteMessage(old));
  }
  for (const f of next) {
    f.access = normalAccess(f.access);
    if (!f.access) delete f.access;
    const old = previous.find((p) => p.id === f.id);
    if (!same(f.access, old?.access) && !owner)
      throw new HttpError(403, "Nur Besitzer der Datenbank ändern die Sichtbarkeit von Eigenschaften.");
    if (f === next[0] && f.access && readRestricted(f))
      throw new HttpError(400, "Die erste Eigenschaft (Titel) ist immer sichtbar.");
    for (const rule of [f.access?.read, f.access?.write])
      if (rule && typeof rule === "object")
        for (const gid of rule.groups)
          if (
            !(await one("SELECT 1 FROM groups WHERE id=? AND workspace_id=?", gid, page.workspace_id)) &&
            !(old?.access && JSON.stringify(old.access).includes(JSON.stringify(gid)))
          )
            throw new HttpError(400, "Gruppe fehlt.");
  }
}
function normalAccess(access?: FieldAccess): FieldAccess | undefined {
  if (!access) return undefined;
  const out: FieldAccess = {};
  if (access.read && access.read !== "all") out.read = access.read;
  if (access.write && access.write !== "editors" && access.write !== "all") out.write = access.write;
  return out.read || out.write ? out : undefined;
}
// Merges the schema an editor sends with the properties hidden from them:
// those stay where they were, unchanged.
export async function mergeHiddenFields(
  user: Identity,
  page: Page,
  next: Field[],
  previous: Field[],
) {
  const hidden = await hiddenFieldsFor(user, page, previous);
  if (!hidden.size) return next;
  const merged = next.filter((f) => !hidden.has(f.id));
  previous.forEach((f, index) => {
    if (hidden.has(f.id)) merged.splice(Math.min(index, merged.length), 0, f);
  });
  return merged;
}
