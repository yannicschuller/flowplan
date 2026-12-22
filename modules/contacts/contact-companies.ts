// The company of a contact as a link (#1444): a contacts database of the
// CRM template (modules/templates/template-catalog-crm.ts) has a relation property
// `companies` ("Firma"/"Company") to a companies database instead of the
// text property `company`. vCard's ORG then goes into that relation – the
// company record found by its name, a missing one created where the person
// may add records there – and comes back as ORG (export, CardDAV) from the
// titles of the linked records the person may read.
import { all, id, nowText, one, run } from "@/modules/platform/db";
import { pageRole } from "@/modules/workspaces/permissions";
import { journalLocked } from "@/modules/workspaces/page-lock-check";
import { visibleRows } from "@/modules/record-access/row-access";
import { cellText } from "@/modules/shared/cell-text";
import { toPlain } from "@/modules/shared/inline-markdown";
import { rowCreated } from "@/modules/workflows/automations";
import { withDefaults } from "@/modules/database-model/field-defaults";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

export const COMPANIES_FIELD = "companies";
// The relation that holds the company, when the database has one.
export const companyRelation = (fields: readonly Field[]) =>
  fields.find((f) => f.id === COMPANIES_FIELD && f.type === "relation" && !!f.relationPage);
// The company records a contact links to.
const linkedCompanies = (row: Row, field: Field): string[] => {
  const linked = row.cells[field.id];
  return Array.isArray(linked) ? linked : [];
};
const fold = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase();

async function companies(user: Identity, field: Field, write: boolean) {
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL AND kind='database'", field.relationPage!);
  if (!page) return null;
  const role = await pageRole(user, page);
  if (!role || (await journalLocked(user, page))) return null;
  const fields: Field[] = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", page.id))?.fields || "[]");
  const rows = (await all<Omit<Row, "cells"> & { cells: string }>("SELECT * FROM rows WHERE page_id=?", page.id)).map((r): Row => ({ ...r, cells: JSON.parse(r.cells) }));
  const readable = await visibleRows(user, page, rows);
  const title = fields[0]?.id || "title";
  return { page, fields, title, rows: readable, canAdd: write && role !== "viewer" && !page.locked };
}

// Per record id the names of its companies ("A GmbH, B AG"), for ORG.
export async function companyNames(user: Identity, fields: readonly Field[], rows: readonly Row[]) {
  const field = companyRelation(fields);
  const names = new Map<string, string>();
  if (!field || !rows.some((r) => linkedCompanies(r, field).length)) return names;
  const source = await companies(user, field, false);
  if (!source) return names;
  const titles = new Map(source.rows.map((r) => [r.id, toPlain(cellText(r.cells[source.title])).trim()]));
  for (const r of rows) {
    const list = linkedCompanies(r, field).map((i) => titles.get(i)).filter((t): t is string => !!t);
    if (list.length) names.set(r.id, list.join(", "));
  }
  return names;
}

// The company records for these names: found by title (letter case and
// spaces aside), missing ones created when `create` and the person may add
// records to the companies database. Names that find none stay unlinked.
export async function companyIdsFor(user: Identity, fields: readonly Field[], names: readonly string[], create: boolean) {
  const field = companyRelation(fields);
  const found = new Map<string, string>();
  const result = { ids: found, created: 0, missing: 0 };
  const wanted = [...new Set(names.map((n) => n.trim()).filter(Boolean))];
  if (!field || !wanted.length) return result;
  const source = await companies(user, field, true);
  if (!source) {
    result.missing = wanted.length;
    return result;
  }
  const byName = new Map<string, string | null>();
  for (const r of source.rows) {
    const key = fold(toPlain(cellText(r.cells[source.title])));
    if (key) byName.set(key, byName.has(key) ? null : r.id);
  }
  let position = Date.now();
  for (const name of wanted) {
    const known = byName.get(fold(name));
    if (known) found.set(name, known);
    else if (known === undefined && create && source.canAdd) {
      const rid = id();
      const cells = withDefaults(source.fields, { [source.title]: name.slice(0, 500) }, { creator: user.id, mode: "missing" });
      await run("INSERT INTO rows(id,page_id,cells,position,created_by,updated_by) VALUES(?,?,?,?,?,?)", rid, source.page.id, JSON.stringify(cells), position++, user.id, user.id);
      await rowCreated(user, source.page, rid);
      byName.set(fold(name), rid);
      found.set(name, rid);
      result.created++;
    } else result.missing++;
  }
  if (result.created) await run("UPDATE pages SET updated_at=? WHERE id=?", nowText(), source.page.id);
  return result;
}
