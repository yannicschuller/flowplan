// Relations and rollups as page properties (#1972), server side: which
// records a page is linked to and what is worked out over them, always as
// one person may read them. The evaluation is the databases' own
// (lib/related-data.ts, lib/database.ts): a page counts as a record whose
// cells are its property values.
//
// A value is a list of record ids, as in a database. A record the reader may
// not read – or one of a database behind a password they have not entered –
// comes without a name, and rollups leave it out.
import { cellLabel, listedDatabase, namedTitle, ROLLUP_ERROR_TEXT, type CellLabelContext } from "./cell-label";
import { ct } from "./content-locale";
import { computedCells } from "./database";
import { all, one, run } from "./db";
import { db } from "./db-driver";
import { HttpError } from "./auth";
import { requireUnlocked } from "./journal-extras";
import { requirePage } from "./permissions";
import { relatedForRows, schemaReader, validateDatabaseRelations } from "./related-data";
import { visibleRows } from "./row-access";
import { cellText } from "./cell-text";
import { toPlain } from "./inline-markdown";
import { foldName, isLinkProperty, type LinkConfig, type PagePropertyDef } from "./page-properties";
import type { Field, Identity, Page, Row } from "./types";

export const MAX_LINKED_RECORDS = 500;

// Definitions as the databases' helpers read properties.
export const asFields = (defs: readonly PagePropertyDef[]): Field[] =>
  defs.map((d) => ({ id: d.id, name: d.name, type: d.type, options: d.options, relationPage: d.relationPage, relationField: d.relationField, rollupField: d.rollupField, aggregate: d.aggregate }));
export const linkedIds = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
const pseudoPage = (workspaceId: string) => ({ id: "", workspace_id: workspaceId }) as Page;

type PageValues = { id: string; values: Record<string, unknown> };
// The relations and rollups among `defs` for some pages, as `user` reads
// them. `null` where there are none: pages without them cost no query.
export async function pageLinks(user: Identity, workspaceId: string, defs: readonly PagePropertyDef[], pages: readonly PageValues[], members: readonly { id: string; name: string }[] = []) {
  const links = defs.filter((d) => isLinkProperty(d.type));
  if (!links.length) return null;
  const fields = asFields(defs);
  const rows = pages.map((p) => ({ id: p.id, page_id: "", cells: p.values }) as Row);
  const { related, relatedSchemas } = await relatedForRows(user, pseudoPage(workspaceId), fields, rows, { named: fields });
  const rollups = new Set(links.filter((d) => d.type === "rollup").map((d) => d.id));
  const results = new Map<string, Record<string, unknown>>();
  if (rollups.size)
    for (const row of rows) {
      const cells = computedCells(row, fields, related, relatedSchemas, undefined, rollups);
      results.set(row.id, Object.fromEntries([...rollups].map((id) => [id, cells[id]])));
    }
  const named = members.length || !Object.values(relatedSchemas).some(titledByPerson) ? members : await workspacePeople(workspaceId);
  const ctx = { fields, members: named, related, schemas: relatedSchemas, t: ct };
  const byDatabase = new Map(Object.entries(related).map(([id, list]) => [id, new Map(list.map((r) => [r.id, r]))]));
  const def = (id: string) => fields.find((f) => f.id === id);
  return {
    related,
    relatedSchemas,
    // The rollups' results of a page (error codes included, lib/cell-label.ts).
    rollups: (pageId: string) => results.get(pageId) ?? {},
    // The names of the records of a relation the reader may read.
    titles: (d: PagePropertyDef, value: unknown): string[] =>
      linkedIds(value).flatMap((id) => {
        const row = byDatabase.get(d.relationPage ?? "")?.get(id);
        return row ? [recordTitle(row, relatedSchemas[d.relationPage!], ctx)] : [];
      }),
    title: (d: PagePropertyDef, id: string): string | undefined => {
      const row = byDatabase.get(d.relationPage ?? "")?.get(id);
      return row && recordTitle(row, relatedSchemas[d.relationPage!], ctx);
    },
    // Whether the reader may open the database of a relation at all.
    readable: (d: PagePropertyDef) => !!relatedSchemas[d.relationPage ?? ""],
    // A rollup as text; "" where it has no result.
    text: (d: PagePropertyDef, pageId: string): string => {
      const value = results.get(pageId)?.[d.id];
      return typeof value === "string" && Object.hasOwn(ROLLUP_ERROR_TEXT, value) ? "" : cellLabel(def(d.id)!, value, ctx);
    },
    // A rollup's result to compare with (lib/page-properties.ts
    // matchesPropertyFilter): numbers and dates as such, the rest as text.
    filterValue(d: PagePropertyDef, pageId: string): unknown {
      const value = results.get(pageId)?.[d.id];
      if (typeof value === "number") return value;
      return this.text(d, pageId) && typeof value === "string" ? value : this.text(d, pageId);
    },
    // What the browser needs of it for `values`: the records it names, with
    // icon and title only, and the properties they are written with.
    forClient(values: Record<string, unknown>) {
      const shown = new Map<string, Set<string>>();
      const props = new Map<string, Set<string>>();
      const need = (databaseId: string | undefined, fieldId: string | undefined) => {
        const own = databaseId ? relatedSchemas[databaseId] : undefined;
        const field = own?.find((f) => f.id === fieldId);
        if (!databaseId || !own || !field) return;
        let set = props.get(databaseId);
        if (!set) props.set(databaseId, (set = new Set()));
        if (set.has(field.id)) return;
        set.add(field.id);
        if (field.type === "rollup") {
          need(databaseId, field.relationField);
          need(own.find((f) => f.id === field.relationField)?.relationPage, field.rollupField);
        }
      };
      const name = (databaseId: string | undefined, listed: readonly string[], depth = 0) => {
        const title = relatedSchemas[databaseId ?? ""]?.[0];
        if (!databaseId || !relatedSchemas[databaseId]) return;
        need(databaseId, title?.id);
        // An empty entry says that the database is readable.
        const ids = shown.get(databaseId) ?? new Set<string>();
        for (const id of listed) ids.add(id);
        shown.set(databaseId, ids);
        // Titled by a linked record: that one by name, too.
        if (title?.type === "relation" && depth < 5) name(title.relationPage, listed.flatMap((id) => linkedIds(byDatabase.get(databaseId)?.get(id)?.cells[title.id])), depth + 1);
      };
      for (const field of fields) {
        if (field.type === "rollup") need(fields.find((f) => f.id === field.relationField)?.relationPage, field.rollupField);
        if (isLinkProperty(field.type)) name(listedDatabase(field, ctx), linkedIds(values[field.id]));
      }
      return {
        related: Object.fromEntries(
          [...shown].map(([databaseId, ids]) => [databaseId, [...ids].flatMap((id) => (byDatabase.get(databaseId)?.has(id) ? [titleOnly(byDatabase.get(databaseId)!.get(id)!, relatedSchemas[databaseId])] : []))]),
        ),
        relatedSchemas: Object.fromEntries(Object.entries(relatedSchemas).flatMap(([databaseId, list]) => (props.has(databaseId) ? [[databaseId, list.filter((f) => props.get(databaseId)!.has(f.id))]] : []))),
      };
    },
  };
}
const titledByPerson = (schema: readonly Field[] | undefined) => schema?.[0]?.type === "person";
const workspacePeople = (workspaceId: string) => all<{ id: string; name: string }>("SELECT u.id,u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?", workspaceId);
const titleField = (schema: readonly Field[] | undefined) => schema?.[0]?.id ?? "title";
// The title as the relation picker shows it (lib/relation-matching.ts).
const recordTitle = (row: Pick<Row, "cells">, schema: readonly Field[] | undefined, names: CellLabelContext) =>
  toPlain((row.cells[titleField(schema)] ?? null) === null ? cellText(row.cells.title) : namedTitle(row.cells, schema, names)) || ct("Ohne Titel", "Untitled");
function titleOnly(row: Row, schema: readonly Field[] | undefined): Row {
  const key = titleField(schema);
  return { id: row.id, page_id: row.page_id, icon: row.icon, cells: { title: row.cells.title, [key]: row.cells[key] } } as unknown as Row;
}

// ---- Setting a relation ----

// Whose rights a value is checked with, and what the page has already: a
// link the person cannot see stays when they add another one.
export type LinkWriter = { user: Identity; previous?: unknown };
export async function parseRelation(def: PagePropertyDef, value: unknown, workspaceId: string, writer?: LinkWriter): Promise<string[] | null> {
  const list = Array.isArray(value) ? value : [value];
  if (list.length > MAX_LINKED_RECORDS || list.some((v) => typeof v !== "string")) throw new HttpError(400, `${def.name}: Ungültiger Wert.`);
  const ids = [...new Set(list as string[])];
  if (!ids.length) return null;
  const kept = new Set(linkedIds(writer?.previous));
  if (writer && ids.every((id) => kept.has(id))) return ids;
  if (!def.relationPage) throw new HttpError(400, "Relationsziel fehlt.");
  const target = writer ? await requirePage(writer.user, def.relationPage) : await one<Page>("SELECT * FROM pages WHERE id=?", def.relationPage);
  if (writer) await requireUnlocked(writer.user, target!);
  if (target?.workspace_id !== workspaceId || target.kind !== "database") throw new HttpError(400, "Relation muss auf eine Datenbank im Arbeitsbereich zeigen.");
  const rows = await all<Row & { cells: string }>(`SELECT * FROM rows WHERE page_id=? AND id IN ${db.dialect.jsonValues()}`, target.id, JSON.stringify(ids));
  const allowed = new Set((writer ? await visibleRows(writer.user, target, rows) : rows).map((r) => r.id));
  // From a template, a copy or an import: the records that are here.
  if (!writer) {
    const here = ids.filter((id) => allowed.has(id));
    return here.length ? here : null;
  }
  if (ids.some((id) => !allowed.has(id) && !kept.has(id))) throw new HttpError(400, "Verknüpfter Eintrag fehlt.");
  return ids;
}

// The records of a database with their titles, for the picker, for names in
// Markdown and for the tools of AI assistants; null where the person cannot
// open it. `related` and `relatedSchemas`: what names records titled by a
// linked record, as this person reads it.
export async function linkableRecords(user: Identity, workspaceId: string, databaseId: string) {
  const there = await schemaReader(user, pseudoPage(workspaceId))(databaseId);
  if (!there) return null;
  const rows = (await all<Row & { cells: string }>("SELECT * FROM rows WHERE page_id=? ORDER BY position", databaseId)).map((r) => ({ ...r, cells: JSON.parse(r.cells) as Row["cells"] }));
  const readable = (await visibleRows(user, there.page, rows)).map((r) => titleOnly(r, there.fields));
  const names = await relatedForRows(user, there.page, there.fields, readable, { only: new Set(), named: there.fields.slice(0, 1) });
  return {
    page: there.page,
    fields: there.fields,
    rows: readable,
    related: Object.fromEntries(Object.entries(names.related).map(([id, list]) => [id, list.map((r) => titleOnly(r, names.relatedSchemas[id]))])),
    relatedSchemas: Object.fromEntries(Object.entries(names.relatedSchemas).map(([id, list]) => [id, list.slice(0, 1)])),
  };
}
// Ids or titles as ids (Markdown, AI assistants). Of several records with
// the same title the one that is linked already; `unknown` and `several` are
// what names none or more than one.
export async function recordsByName(user: Identity, def: PagePropertyDef, workspaceId: string, names: readonly string[], previous: unknown = []) {
  const kept = new Set(linkedIds(previous));
  const found = def.relationPage ? await linkableRecords(user, workspaceId, def.relationPage) : null;
  const ids: string[] = [],
    unknown: string[] = [],
    several: string[] = [];
  const byTitle = new Map<string, string[]>();
  const members = [found?.fields, ...Object.values(found?.relatedSchemas ?? {})].some(titledByPerson) ? await workspacePeople(workspaceId) : [];
  for (const r of found?.rows ?? []) {
    const key = foldName(recordTitle(r, found!.fields, { members, related: found!.related, schemas: found!.relatedSchemas, t: ct }));
    byTitle.set(key, [...(byTitle.get(key) ?? []), r.id]);
  }
  const readable = new Set(found?.rows.map((r) => r.id));
  for (const name of names) {
    if (readable.has(name) || kept.has(name)) ids.push(name);
    else {
      const same = byTitle.get(foldName(name)) ?? [];
      const open = same.filter((id) => !ids.includes(id));
      const chosen = open.find((id) => kept.has(id)) ?? (same.length === 1 ? same[0] : undefined);
      if (chosen) ids.push(chosen);
      else (same.length ? several : unknown).push(name);
    }
  }
  return { ids: [...new Set(ids)], unknown, several, hidden: [...kept].filter((id) => !readable.has(id)) };
}
// `property.target`: what the picker of a page's relation offers, and the
// properties a rollup over it can read.
export async function propertyTarget(user: Identity, workspaceId: string, databaseId: string) {
  const found = await linkableRecords(user, workspaceId, databaseId);
  if (!found) throw new HttpError(404, "Seite nicht gefunden.");
  return { fields: found.fields, rows: found.rows, related: found.related, relatedSchemas: found.relatedSchemas };
}

// ---- Definitions ----

// A relation's database and a rollup's relation, property and calculation,
// checked as a database's own properties are. `defs` are the others of the
// context (lib/page-properties.ts contextOf).
export async function checkLinkConfig(user: Identity, workspaceId: string, def: PagePropertyDef, defs: readonly PagePropertyDef[], before?: PagePropertyDef) {
  if (!isLinkProperty(def.type)) return;
  const others = defs.filter((d) => d.id !== def.id && d.type === "relation");
  const fields = asFields([...others, def]);
  await validateDatabaseRelations(user, pseudoPage(workspaceId), fields, asFields([...others, ...(before ? [before] : [])]));
  if (def.type === "relation" && def.relationPage !== before?.relationPage) await requireUnlocked(user, await requirePage(user, def.relationPage!));
}
export function storedLinkConfig(raw: string | null | undefined): LinkConfig {
  if (!raw) return {};
  try {
    const config = JSON.parse(raw);
    return config && typeof config === "object" ? config : {};
  } catch {
    return {};
  }
}

// A record that became part of another one (merged contacts,
// lib/contact-duplicates.ts): pages linked to it link to the kept one.
export async function repointPageRelations(databaseId: string, from: string, to: string) {
  for (const v of await all<{ page_id: string; property_id: string; value: string; config: string | null }>(
    "SELECT v.page_id,v.property_id,v.value,d.config FROM page_property_values v JOIN page_property_defs d ON d.id=v.property_id WHERE d.type='relation' AND v.value LIKE ?",
    `%${from}%`,
  )) {
    if (storedLinkConfig(v.config).relationPage !== databaseId) continue;
    const ids = linkedIds(JSON.parse(v.value));
    await run("UPDATE page_property_values SET value=? WHERE page_id=? AND property_id=?", JSON.stringify([...new Set(ids.map((id) => (id === from ? to : id)))]), v.page_id, v.property_id);
  }
}
