// Quick capture: any property of the target database (#821).
//
//   GET /api/capture/fields?target=…   the properties the person may set in
//                                      a capture there, with what a picker
//                                      needs (options, members, whether a
//                                      relation takes one record)
//   GET /api/capture/records?target=…&field=…&q=…
//                                      records of a relation property's
//                                      database by title, only those the
//                                      person may read
//
// The capture window shows "+ Eigenschaft" with these; the values travel
// with the save (`fields` of POST /api/capture/save) and are checked here
// again with the person's rights (captureFieldCells) – read-only, hidden,
// AI, formula, rollup and other computed properties are never taken. The
// same record lookup gives the shorthand ">Title" its candidates
// (relationProperties: only titles that can match the text).
import { z } from "zod";
import { all, one } from "./db";
import { HttpError } from "./auth";
import { database } from "./api";
import { ct } from "./content-locale";
import { pageRole } from "./permissions";
import { unwritableFieldIds, visibleFields } from "./field-access";
import { rowRoleResolver } from "./row-access";
import { validateCellPatch } from "./database-operations";
import { isMultiPerson } from "./person-values";
import { recordTitle } from "./record-title";
import { localToInstant, validZone } from "./date-values";
import { MAX_SHORTHAND_OPTIONS, norm, relationQueries, shorthandUses, type CaptureMember, type CaptureProperty, type CaptureRecord, type ShorthandUse } from "./capture-parse";
import type { Field, Identity, Page } from "./types";

// What a small picker can set. Files need an upload, checklists and aliases
// a list editor, sprints the database's sprint list: not offered here.
export const CAPTURE_FIELD_TYPES = ["text", "number", "date", "select", "multiselect", "checkbox", "url", "email", "phone", "person", "relation"] as const;
// Records of a database looked at for a title (the most recently changed).
const MAX_SCANNED = 5000;
// Fewer where the title is a linked record: each one is looked up by itself.
const MAX_SCANNED_LINKED = 500;
const MAX_RECORDS = 20;
// Records per relation property handed to the shorthand.
const MAX_RELATION_CANDIDATES = 200;
export const MAX_CAPTURE_FIELDS = 30;

// The properties of a database the person may set in a capture: visible,
// writable for them, not the title (the text is the title), not computed,
// not filled by the AI; a relation only to a database they may read whose
// titles they see.
export async function capturableFields(user: Identity, page: Page) {
  const stored = await database(page.id);
  const visible = await visibleFields(user, page, stored.fields);
  const unwritable = await unwritableFieldIds(user, page, stored.fields);
  const titleId = stored.fields[0]?.id;
  const out: { field: Field; target: RelationTarget | null }[] = [];
  for (const f of visible) {
    if (f.id === titleId || unwritable.has(f.id) || f.ai || !(CAPTURE_FIELD_TYPES as readonly string[]).includes(f.type)) continue;
    if (f.type === "relation") {
      const target = await relationTarget(user, f);
      if (target) out.push({ field: f, target });
    } else out.push({ field: f, target: null });
  }
  return out;
}

type RelationTarget = { page: Page; title: Field };
// The database a relation links to, when the person may read it and its
// titles; never one of an end-to-end encrypted space (no titles on the server).
async function relationTarget(user: Identity, f: Field): Promise<RelationTarget | null> {
  if (!f.relationPage) return null;
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL AND kind='database'", f.relationPage);
  if (!page || !(await pageRole(user, page))) return null;
  if ((await one<{ encrypted: number }>("SELECT COALESCE(encrypted,0) encrypted FROM spaces WHERE id=?", page.space_id))?.encrypted) return null;
  const fields = (await database(page.id)).fields;
  const title = fields[0];
  if (!title || !(await visibleFields(user, page, fields)).some((v) => v.id === title.id)) return null;
  return { page, title };
}

// Records of the relation's database the person may read, with their
// titles, most recently changed first; `keep` decides by the normalised title.
async function readableRecords(user: Identity, target: RelationTarget, keep: (key: string) => boolean, limit: number): Promise<(CaptureRecord & { key: string })[]> {
  const rows = await all<{ id: string; access: string; created_by: string | null; cells: string }>(
    "SELECT id,access,created_by,cells FROM rows WHERE page_id=? ORDER BY updated_at DESC LIMIT ?",
    target.page.id,
    target.title.type === "relation" ? MAX_SCANNED_LINKED : MAX_SCANNED,
  );
  const names = new Map<string, string>();
  const readable = await rowRoleResolver(user, target.page);
  const out: (CaptureRecord & { key: string })[] = [];
  for (const row of rows) {
    if (!readable(row)) continue;
    let cells: Record<string, unknown>;
    try {
      cells = JSON.parse(row.cells);
    } catch {
      continue;
    }
    const title = (await recordTitle([target.title], cells, undefined, { reader: user, names })).replace(/\s+/g, " ").trim().slice(0, 300);
    const key = norm(title);
    if (!key || !keep(key)) continue;
    out.push({ id: row.id, title, key });
    if (out.length >= limit) break;
  }
  return out;
}

// ---- GET /api/capture/fields ----

// `properties`: what the shorthand parser gets for the target
// (captureProperties()); each select and multi-select says what the parser
// uses it for (`shorthand`, by the parser's own shorthandUses()), so the
// capture window suggests as "#tag" only options a save takes as a tag:
// those of `shorthandTags` (in the order the parser tries them), the first
// `shorthandOptions` of each.
export async function captureFieldsOf(user: Identity, page: Page, members: () => Promise<CaptureMember[]>, properties: CaptureProperty[]) {
  if (page.kind !== "database") return { fields: [], members: [] };
  const list = await capturableFields(user, page);
  const uses = shorthandUses(properties);
  const listed = new Set(list.map((x) => x.field.id));
  const useOf = (id: string): ShorthandUse | null => (uses.priority?.id === id ? "priority" : uses.tags.some((t) => t.id === id) ? "tag" : null);
  const fields = await Promise.all(
    list.map(async ({ field: f, target }) => ({
      id: f.id,
      name: f.name,
      type: f.type,
      ...(f.type === "select" || f.type === "multiselect" ? { options: (f.options || []).slice(0, 500), shorthand: useOf(f.id) } : {}),
      ...(f.type === "date" && f.noTime ? { noTime: true } : {}),
      // The capture window shows times in 24 hours unless the property shows 12 (#867).
      ...(f.type === "date" && f.timeFormat === "12" ? { timeFormat: "12" } : {}),
      ...(f.type === "person" ? { multiple: isMultiPerson(f) } : {}),
      ...(f.type === "number" ? { ...(f.format ? { format: f.format } : {}), ...(f.unit ? { unit: f.unit } : {}) } : {}),
      ...(target ? { multiple: !f.parent, relation: { title: target.page.title || "" } } : {}),
    })),
  );
  return {
    fields,
    shorthandTags: uses.tags.filter((t) => listed.has(t.id)).map((t) => t.id),
    shorthandOptions: MAX_SHORTHAND_OPTIONS,
    // For a person property: the workspace's members (as the shorthand's @name).
    members: list.some((x) => x.field.type === "person") ? (await members()).map((m) => ({ id: m.id, name: m.name || m.email })) : [],
  };
}

// ---- GET /api/capture/records ----

export const recordsQuery = z.object({ field: z.string().min(1).max(200), q: z.string().max(200).default("") });
export async function captureRecordsOf(user: Identity, page: Page, raw: unknown) {
  const input = recordsQuery.parse(raw);
  if (page.kind !== "database") throw new HttpError(400, ct("Hier gibt es keine Eigenschaften.", "There are no properties here."));
  const found = (await capturableFields(user, page)).find((x) => x.field.id === input.field && x.target);
  if (!found?.target) throw new HttpError(404, ct("Eigenschaft nicht gefunden.", "Property not found."));
  const words = norm(input.q).split(" ").filter(Boolean);
  const records = await readableRecords(user, found.target, (key) => words.every((w) => key.includes(w)), words.length ? MAX_SCANNED : MAX_RECORDS);
  const wanted = words.join(" ");
  // The exact title first, then titles starting with the words, then the rest.
  const rank = (key: string) => (!wanted ? 0 : key === wanted ? 0 : key.startsWith(wanted) ? 1 : 2);
  return {
    records: records
      .map((r, index) => ({ r, index }))
      .sort((a, b) => rank(a.r.key) - rank(b.r.key) || a.index - b.index)
      .slice(0, MAX_RECORDS)
      .map(({ r }) => ({ id: r.id, title: r.title })),
  };
}

// ---- ">Title" in the shorthand ----

// The relation properties of the target with the records the text's ">"
// could mean: none without a ">" (nothing is looked up then).
export async function relationProperties(user: Identity, page: Page, text: string): Promise<CaptureProperty[]> {
  if (page.kind !== "database") return [];
  const queries = relationQueries(text);
  if (!queries.length) return [];
  const out: CaptureProperty[] = [];
  for (const { field: f, target } of await capturableFields(user, page)) {
    if (!target) continue;
    const records = await readableRecords(user, target, (key) => queries.some((q) => key.includes(q)), MAX_RELATION_CANDIDATES);
    out.push({ id: f.id, name: f.name, type: "relation", single: !!f.parent, records: records.map(({ id, title }) => ({ id, title })) });
  }
  return out;
}

// ---- Saving: `fields` ----

// The values the person set with "+ Eigenschaft", checked one by one with
// their rights (validateCellPatch: options, members, records they may read,
// dates, numbers). A value that does not fit is left out and named in
// `skipped`, the capture is saved anyway – it may have waited offline.
// A date with a time is the capturing computer's wall time in `zone`.
export async function captureFieldCells(user: Identity, page: Page, input: Record<string, unknown>, zone?: string | null) {
  const cells: Record<string, unknown> = {};
  const skipped: string[] = [];
  const entries = Object.entries(input).slice(0, MAX_CAPTURE_FIELDS);
  if (!entries.length || page.kind !== "database") return { cells, skipped };
  const allowed = new Map((await capturableFields(user, page)).map((x) => [x.field.id, x.field]));
  const fields = (await database(page.id)).fields;
  for (const [key, value] of entries) {
    const f = allowed.get(key);
    if (!f) {
      skipped.push(fields.find((x) => x.id === key)?.name || key.slice(0, 100));
      continue;
    }
    // An empty value sets nothing.
    if (value === null || value === "" || (Array.isArray(value) && !value.length)) continue;
    try {
      const local = f.type === "date" && typeof value === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value);
      const cell = local ? (zone && validZone(zone) && !f.noTime ? localToInstant(value as string, zone, "earlier") : (value as string).slice(0, 10)) : value;
      Object.assign(cells, await validateCellPatch(user, page, fields, { [key]: cell }));
    } catch {
      // Not a value of this property for this person (or a time that
      // does not exist in the zone).
      skipped.push(f.name);
    }
  }
  return { cells, skipped };
}
