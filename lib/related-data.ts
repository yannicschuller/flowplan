import { createHash } from "node:crypto";
import { visibleRows } from "./row-access";
import { unwritableFieldIds, visibleFields } from "./field-access";
import { all, one } from "./db";
import { requirePage } from "./permissions";
import { journalLocked, requireUnlocked } from "./journal-extras";
import { moduleOff, pageModule } from "./instance-modules";
import { isEncryptedPage } from "./e2ee-server";
import { titleMode } from "./title-input";
import { HttpError } from "./auth";
import { allowedAggregates, listsValues } from "./rollups";
import { formulaReferences } from "./formula";
import type { Field, Identity, Page, Row } from "./types";

// A record's columns but its text (`content`): nothing here reads that of a
// related record, and it is most of what a long one weighs.
export const RECORD_COLUMNS = "id,page_id,cells,position,created_at,updated_at,created_by,updated_by,version,icon,cover,recurrence,number,access,repeat";
type StoredRow = Omit<Row, "cells" | "content"> & { cells: string };
const parsed = (rows: StoredRow[]) => rows.map((r) => ({ ...r, cells: JSON.parse(r.cells) as Row["cells"] }));
// Every record of a database this person may see, without its text. Cells
// parsed before the hidden ones are left out (stripCells would otherwise
// parse and serialise each record once more).
export const readableRecords = async (user: Identity, page: Page): Promise<Row[]> =>
  await visibleRows(user, page, parsed(await all<StoredRow>(`SELECT ${RECORD_COLUMNS} FROM rows WHERE page_id=? ORDER BY position`, page.id)));

// Load only databases this user can read. No server-computed value may bypass that graph.
// Every database reachable through relations, whole: for exports. What a
// view or a query computes needs less: relatedForQuery(), relatedForRows().
export async function relatedData(user: Identity, root: Page) {
  const related: Record<string, Row[]> = {},
    relatedSchemas: Record<string, Field[]> = {};
  const pending = [root.id],
    visited = new Set<string>();
  while (pending.length) {
    const pageId = pending.shift()!;
    if (visited.has(pageId)) continue;
    visited.add(pageId);
    let page: Page;
    try {
      page = await requirePage(user, pageId);
    } catch {
      continue;
    }
    // Nothing of a database behind a journal PIN the person has not entered.
    if (page.workspace_id !== root.workspace_id || page.kind !== "database" || await journalLocked(user, page))
      continue;
    const raw = await one<{ fields: string }>(
      "SELECT fields FROM databases WHERE page_id=?",
      pageId,
    );
    if (!raw) continue;
    const fields: Field[] = JSON.parse(raw.fields);
    relatedSchemas[pageId] = await visibleFields(user, page, fields);
    related[pageId] = await readableRecords(user, page);
    for (const field of fields)
      if (field.type === "relation" && field.relationPage)
        pending.push(field.relationPage);
  }
  return { related, relatedSchemas };
}
// Readable databases of the root's workspace by id: the page and its
// visible properties (null: not readable – the view shows #ACCESS).
type ReadableSchema = { page: Page; fields: Field[] } | null;
export function schemaReader(user: Identity, root: Page) {
  const schemas = new Map<string, ReadableSchema>();
  return async (pageId: string): Promise<ReadableSchema> => {
    if (!schemas.has(pageId)) {
      let entry: ReadableSchema = null;
      try {
        const page = await requirePage(user, pageId);
        if (page.workspace_id === root.workspace_id && page.kind === "database" && !(await journalLocked(user, page))) {
          const raw = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId);
          if (raw) entry = { page, fields: await visibleFields(user, page, JSON.parse(raw.fields) as Field[]) };
        }
      } catch {}
      schemas.set(pageId, entry);
    }
    return schemas.get(pageId)!;
  };
}
// The properties of the databases the rollups among `wanted` read, without
// their records: in whose currency and unit a rollup is written
// (lib/cell-label.ts numberField).
export async function rollupSchemas(user: Identity, root: Page, fields: Field[], wanted: readonly Field[]): Promise<Record<string, Field[]>> {
  const schemas: Record<string, Field[]> = {};
  const schemaOf = schemaReader(user, root);
  const work = wanted.filter((f) => f.type === "rollup").map((field) => ({ field, own: fields }));
  const seen = new Set<string>();
  while (work.length) {
    const { field, own } = work.shift()!;
    const page = own.find((f) => f.id === field.relationField && f.type === "relation")?.relationPage;
    const there = page ? await schemaOf(page) : null;
    if (!page || !there) continue;
    schemas[page] = there.fields;
    const target = there.fields.find((f) => f.id === field.rollupField);
    if (target?.type !== "rollup" || seen.has(`${page}:${target.id}`)) continue;
    seen.add(`${page}:${target.id}`);
    work.push({ field: target, own: there.fields });
  }
  return schemas;
}
// What the computed properties of a few records need (#1726, workflows):
// only the records they link to, followed through the rollups and formulas
// read there, as the person may see them. A database without rollups or
// progress costs no query. Not readable: no entry, the value is #ACCESS.
// `only`: these computed properties, not all of them; `named`: relations
// whose records are needed for their names, too.
export async function relatedForRows(
  user: Identity,
  root: Page,
  fields: Field[],
  rows: readonly Pick<Row, "id" | "cells">[],
  { only, named = [] }: { only?: ReadonlySet<string>; named?: readonly Field[] } = {},
): Promise<{ related: Record<string, Row[]>; relatedSchemas: Record<string, Field[]> }> {
  type Some = Pick<Row, "id" | "cells">;
  const relatedSchemas: Record<string, Field[]> = {};
  const loaded = new Map<string, { rows: Map<string, Row>; asked: Set<string>; whole: boolean }>();
  const work: { databaseId: string; fields: Field[]; field: Field; rows: readonly Some[] }[] = [];
  const schemaOf = schemaReader(user, root);
  // The records of a database (null: all of them) that are not here yet.
  async function load(databaseId: string, ids: readonly string[] | null) {
    const schema = await schemaOf(databaseId);
    if (!schema) return null;
    relatedSchemas[databaseId] = schema.fields;
    let store = loaded.get(databaseId);
    if (!store) loaded.set(databaseId, (store = { rows: new Map(), asked: new Set(), whole: false }));
    if (!store.whole) {
      const missing = ids && [...new Set(ids)].filter((id) => !store.asked.has(id));
      const raw: StoredRow[] = [];
      if (!missing) {
        store.whole = true;
        for (const r of await all<StoredRow>(`SELECT ${RECORD_COLUMNS} FROM rows WHERE page_id=?`, databaseId)) raw.push(r);
      } else
        for (let i = 0; i < missing.length; i += 500) {
          const part = missing.slice(i, i + 500);
          for (const id of part) store.asked.add(id);
          raw.push(...(await all<StoredRow>(`SELECT ${RECORD_COLUMNS} FROM rows WHERE page_id=? AND id IN (${part.map(() => "?").join(",")})`, databaseId, ...part)));
        }
      if (raw.length) for (const r of await visibleRows(user, schema.page, parsed(raw))) store.rows.set(r.id, r as Row);
    }
    return { fields: schema.fields, rows: ids ? ids.flatMap((id) => store.rows.get(id) ?? []) : [...store.rows.values()] };
  }
  const linkedBy = (field: Field, of: readonly Some[]) => of.flatMap((r) => (Array.isArray(r.cells[field.id]) ? (r.cells[field.id] as string[]) : []));
  // Records for their names: one titled by a linked record needs that one, and
  // so on (also in a circle, lib/cell-label.ts linkedTitle).
  async function loadNamed(databaseId: string, ids: readonly string[], depth = 0) {
    const linked = await load(databaseId, ids);
    const title = linked?.fields[0];
    if (linked && title?.type === "relation" && title.relationPage && depth < 5) await loadNamed(title.relationPage, linkedBy(title, linked.rows), depth + 1);
  }
  const computes = computesAll(fields, only);
  for (const field of fields)
    if ((field.type === "rollup" || field.type === "progress") && (computes || only!.has(field.id))) work.push({ databaseId: root.id, fields, field, rows });
  for (const field of named) if (field.type === "relation" && field.relationPage) await loadNamed(field.relationPage, linkedBy(field, rows));
  // Each property of a record once: rollups may lead back in a circle.
  const done = new Set<string>();
  while (work.length) {
    const { databaseId, fields: own, field, rows: wanted } = work.shift()!;
    const open = wanted.filter((r) => !done.has(`${r.id}:${field.id}`));
    if (!open.length) continue;
    for (const r of open) done.add(`${r.id}:${field.id}`);
    if (field.type === "progress") await load(databaseId, null);
    else if (field.type === "formula") {
      const refs = formulaReferences(field.formula || "");
      if (!refs) continue;
      for (const prop of refs.dynamic ? own : own.filter((p) => refs.names.includes(p.name) || refs.names.includes(p.id)))
        if (["formula", "rollup", "progress"].includes(prop.type)) work.push({ databaseId, fields: own, field: prop, rows: open });
    } else if (field.type === "rollup") {
      const relation = own.find((f) => f.id === field.relationField && f.type === "relation");
      if (!relation?.relationPage) continue;
      const linked = await load(relation.relationPage, linkedBy(relation, open));
      const target = linked?.fields.find((f) => f.id === field.rollupField);
      if (linked && target) work.push({ databaseId: relation.relationPage, fields: linked.fields, field: target, rows: linked.rows });
      // The records a listed relation points to, for their names (#1945).
      if (linked && target?.type === "relation" && target.relationPage && listsValues(field))
        await loadNamed(target.relationPage, linkedBy(target, linked.rows));
    }
  }
  const related: Record<string, Row[]> = {};
  for (const [databaseId, store] of loaded) related[databaseId] = [...store.rows.values()].sort((a, b) => a.position - b.position);
  return { related, relatedSchemas };
}
// What the database view needs of the databases its relations point to
// (#383): opening a database sent every record of every database reachable
// through relations, all their cells and their legacy text. The view needs
// of a related database its records (the relation picker offers all of
// them), their titles and icons (chips, filters, groups, charts: the
// property "title" and the first one; of a title that is a relation, the
// records of that database as well), the property they are sorted by
// (#2137), and the properties its rollups read
// – followed through formulas and rollups of the related database, as
// lib/database.ts computedCells() does, into further databases only where a
// rollup leads there. The root database's own records come separately
// (pageContent: `rows`), its entry stays empty. Exports keep relatedData().
const ALL = Symbol("all");
// `ownRows`: a relation of the view leads back into this database (a
// relation to itself, or a rollup of a related database over its relation
// back here) – its computed cells need every record of this database, so a
// large one is not loaded in windows (lib/row-window.ts).
// `wanted`: only what these properties of the database show or compute.
// `tags`: a refresh of the app, which has the related records already and
// nearly always unchanged. `cursorOf` is the state of a database's records
// for this person (lib/row-delta.ts rowsCursor); with what is sent of each
// record it gives the database's tag (`relatedTags`). A database whose tag
// the tab `known`s is not read, and missing in `related`.
export type RelatedTags = { cursorOf: (page: Page) => Promise<string>; known: ReadonlySet<string> };
export async function relatedForView(
  user: Identity,
  root: Page,
  options: { fields?: Field[]; wanted?: ReadonlySet<string>; tags?: RelatedTags } = {},
): Promise<{ related: Record<string, Row[]>; relatedSchemas: Record<string, Field[]>; relatedTags?: Record<string, string>; ownRows: boolean }> {
  const related: Record<string, Row[]> = {},
    relatedSchemas: Record<string, Field[]> = {};
  let ownRows = false;
  const schemaOf = schemaReader(user, root);
  related[root.id] = [];
  const own = await schemaOf(root.id);
  if (!own) return { related, relatedSchemas, ownRows };
  relatedSchemas[root.id] = own.fields;
  // The cells needed per related database ('' for none: the records only).
  const needs = new Map<string, Set<string> | typeof ALL>();
  // `shown`: the property's values are listed (by a rollup, #1945) or name
  // the record ("title"), so those of a relation need the names of the records
  // it points to.
  const work: [databaseId: string, wanted: string | typeof ALL, shown?: boolean][] = [];
  const named = new Set<string>();
  // A property of a database and what it reads in turn.
  const expand = (fields: Field[], databaseId: string, field: Field) => {
    if (field.type === "formula") {
      const refs = formulaReferences(field.formula || "");
      if (refs?.dynamic) work.push([databaseId, ALL]);
      else
        for (const name of refs?.names || []) {
          const prop = fields.find((p) => p.name === name || p.id === name);
          if (prop) work.push([databaseId, prop.id]);
        }
    } else if (field.type === "rollup") {
      const relation = fields.find((f) => f.id === field.relationField && f.type === "relation");
      if (relation) work.push([databaseId, relation.id]);
      if (relation?.relationPage) work.push([relation.relationPage, field.rollupField || "", listsValues(field)]);
      if (relation?.relationPage === root.id) ownRows = true;
    } else if (field.type === "progress") work.push([databaseId, ALL]);
  };
  const { fields: ownFields = own.fields, wanted: asked, tags } = options;
  const relatedTags: Record<string, string> = {};
  const computes = computesAll(ownFields, asked);
  for (const field of ownFields) {
    if (field.type === "relation" && field.relationPage && (!asked || asked.has(field.id))) {
      work.push([field.relationPage, "title", true]);
      // The order of its records (#2137): what it sorts by, by the names shown.
      if (field.pickerSort) work.push([field.relationPage, field.pickerSort.field, true]);
      if (field.relationPage === root.id) ownRows = true;
    }
    if (field.type === "rollup" && (computes || asked?.has(field.id))) expand(ownFields, root.id, field);
  }
  while (work.length) {
    const [databaseId, wanted, shown] = work.shift()!;
    const schema = await schemaOf(databaseId);
    if (!schema) continue;
    if (shown && !named.has(`${databaseId}:${String(wanted)}`)) {
      named.add(`${databaseId}:${String(wanted)}`);
      // A rollup may mean a later property with the id "title".
      for (const field of schema.fields.filter((f, index) => f.id === wanted || (wanted === "title" && !index))) {
        if (field.type === "relation" && field.relationPage) work.push([field.relationPage, "title", true]);
        if (field.type === "relation" && field.relationPage === root.id) ownRows = true;
      }
    }
    // The root's records are sent whole.
    if (databaseId === root.id) continue;
    let have = needs.get(databaseId);
    if (!have) {
      needs.set(databaseId, (have = new Set(["title", ...(schema.fields[0] ? [schema.fields[0].id] : [])])));
    }
    if (have === ALL) continue;
    if (wanted === ALL) {
      needs.set(databaseId, ALL);
      for (const field of schema.fields) expand(schema.fields, databaseId, field);
      continue;
    }
    if (!wanted || have.has(wanted)) continue;
    have.add(wanted);
    const field = schema.fields.find((f) => f.id === wanted);
    if (field) expand(schema.fields, databaseId, field);
  }
  for (const [databaseId, cells] of needs) {
    const { page, fields } = (await schemaOf(databaseId))!;
    relatedSchemas[databaseId] = fields;
    // The record's own columns only where a property read here shows them
    // (Created time, Edited by, the ticket id …): of 50,000 related records
    // they were about half of what opening the database sent.
    const columns = cells === ALL ? null : recordColumns(fields, cells);
    if (tags) {
      // Before the records: a change after it comes with the next refresh.
      const parts = [await tags.cursorOf(page), RECORD_COLUMNS, columns, cells === ALL ? null : [...cells].sort()];
      const tag = createHash("sha256").update(JSON.stringify(parts)).digest("base64url").slice(0, 16);
      relatedTags[databaseId] = tag;
      if (tags.known.has(tag)) continue;
    }
    related[databaseId] = (await visibleRows(
      user,
      page,
      (await all<StoredRow>(`SELECT ${RECORD_COLUMNS} FROM rows WHERE page_id=? ORDER BY position`, databaseId)).map(({ cells: raw, ...r }) => {
        const all = JSON.parse(raw) as Row["cells"];
        if (cells === ALL) return { ...r, cells: all };
        const some: Row["cells"] = {};
        for (const key of cells) if (Object.hasOwn(all, key)) some[key] = all[key];
        return { ...r, cells: some };
      }),
    )).map((r) => (columns ? slimRelated(r, columns) : r));
  }
  return { related, relatedSchemas, ...(tags ? { relatedTags } : {}), ownRows };
}
// A formula among the wanted properties may read any of the others.
const computesAll = (fields: Field[], wanted?: ReadonlySet<string>) => !wanted || fields.some((f) => f.type === "formula" && wanted.has(f.id));
// The same for a query on the server that computes, filters, sorts or
// searches every record of the database: with its own records where a
// relation leads back to them or subtask progress counts them. Only
// databases these properties read, not all that relations reach.
export async function relatedForQuery(user: Identity, root: Page, fields: Field[], wanted?: ReadonlySet<string>): Promise<{ related: Record<string, Row[]>; relatedSchemas: Record<string, Field[]> }> {
  const { ownRows, related, relatedSchemas } = await relatedForView(user, root, { fields, wanted });
  const data = { related, relatedSchemas };
  const computes = computesAll(fields, wanted);
  if (data.relatedSchemas[root.id] && (ownRows || fields.some((f) => f.type === "progress" && (computes || wanted!.has(f.id)))))
    data.related[root.id] = await readableRecords(user, root);
  return data;
}
// The databases these properties relate to in which this person may create a
// record from its title alone – the relation picker offers "+ Create …" there
// (#1517). What row.create would refuse is left out: no edit rights, a locked
// or protected database, a kind that is switched off, a title only others may
// write. So is a database whose title takes no typed text (a date, a formula)
// or is not the property the picker finds and shows records by. row.create
// checks all of it again.
export async function creatableRelations(user: Identity, root: Page, fields: Field[]): Promise<string[]> {
  const out: string[] = [];
  for (const target of new Set(fields.flatMap((f) => (f.type === "relation" && f.relationPage ? [f.relationPage] : [])))) {
    try {
      const page = await requirePage(user, target, true);
      if (page.workspace_id !== root.workspace_id || page.kind !== "database" || page.locked) continue;
      await requireUnlocked(user, page);
      if ((await moduleOff(pageModule(page))) || (await isEncryptedPage(page))) continue;
      const raw = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", target);
      const all: Field[] = raw ? JSON.parse(raw.fields) : [];
      if (all[0]?.id !== "title" || titleMode(all[0]) !== "text") continue;
      if ((await unwritableFieldIds(user, page, all)).has("title")) continue;
      out.push(target);
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
    }
  }
  return out;
}
// Columns of a record that properties show (lib/database.ts computedCells
// reads them from the record, not its cells).
const COLUMN_TYPES: Record<string, keyof Row> = {
  created_at: "created_at",
  updated_at: "updated_at",
  created_by: "created_by",
  updated_by: "updated_by",
  id: "number",
};
// What a related record carries apart from these: what lists, chips, the
// relation picker and the access rules read.
const DROPPED = ["created_at", "updated_at", "created_by", "updated_by", "number", "recurrence", "repeat", "cover"] as const;
function recordColumns(fields: Field[], cells: Set<string>) {
  const keep = new Set<string>();
  for (const f of fields) if (cells.has(f.id) && Object.hasOwn(COLUMN_TYPES, f.type)) keep.add(COLUMN_TYPES[f.type]);
  return DROPPED.filter((c) => !keep.has(c));
}
function slimRelated<R extends Row>(row: R, drop: readonly string[]): R {
  const out = { ...row } as Record<string, unknown>;
  for (const c of drop) delete out[c];
  return out as R;
}
export async function validateDatabaseRelations(
  user: Identity,
  page: Page,
  fields: Field[],
  previous: Field[],
) {
  for (const f of fields) {
    if (!["relation", "rollup"].includes(f.type)) continue;
    // Retain unreadable old references without granting access or blocking unrelated schema changes.
    const old = previous.find((p) => p.id === f.id);
    const same =
      old?.type === f.type &&
      old.relationPage === f.relationPage &&
      old.relationField === f.relationField &&
      old.rollupField === f.rollupField &&
      old.aggregate === f.aggregate;
    if (f.type === "relation") {
      if (!f.relationPage) throw new HttpError(400, "Relationsziel fehlt.");
      try {
        const target = await requirePage(user, f.relationPage);
        if (
          target.kind !== "database" ||
          target.workspace_id !== page.workspace_id
        )
          throw new HttpError(
            400,
            "Relation muss auf eine Datenbank im Arbeitsbereich zeigen.",
          );
      } catch (e) {
        if (
          !same ||
          !(e instanceof HttpError) ||
          ![403, 404].includes(e.status)
        )
          throw e;
      }
    } else {
      const relation = fields.find(
        (p) => p.id === f.relationField && p.type === "relation",
      );
      if (!relation?.relationPage)
        throw new HttpError(400, "Für den Rollup zuerst eine Relation wählen.");
      let target: Page;
      try {
        target = await requirePage(user, relation.relationPage);
      } catch (e) {
        const previousRelation = previous.find((p) => p.id === relation.id);
        if (same && previousRelation?.relationPage === relation.relationPage)
          continue;
        throw e;
      }
      if (
        target.kind !== "database" ||
        target.workspace_id !== page.workspace_id
      )
        throw new HttpError(400, "Ungültige Rollup-Datenbank.");
      const targetFields: Field[] =
        target.id === page.id
          ? fields
          : JSON.parse(
              String(
                (await one("SELECT fields FROM databases WHERE page_id=?", target.id))
                  ?.fields || "[]",
              ),
            );
      const property = targetFields.find((p) => p.id === f.rollupField);
      if ((f.aggregate || "count") !== "count" && !property)
        throw new HttpError(400, "Rollup-Eigenschaft fehlt.");
      if (!allowedAggregates(property).includes(f.aggregate || "count"))
        throw new HttpError(
          400,
          "Diese Berechnung passt nicht zur Eigenschaft.",
        );
      if (
        f.rollupDisplay &&
        f.rollupDisplay !== "number" &&
        [
          "show_original",
          "show_unique",
          "earliest_date",
          "latest_date",
        ].includes(f.aggregate || "count")
      )
        throw new HttpError(
          400,
          "Fortschrittsanzeigen benötigen ein numerisches Ergebnis.",
        );
    }
  }
}
