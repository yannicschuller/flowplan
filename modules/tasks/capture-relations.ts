// Quick capture: the relation properties of a target database (#821) and
// the records behind them, only those the person may read (cut out of
// modules/capture/capture-fields.ts, which keeps the field endpoints).
import { isOneOf } from "@/modules/shared/is-one-of";
import { desc, eq, sql } from "drizzle-orm";
import { one } from "@/modules/platform/db";
import { orm } from "@/modules/platform/orm";
import { rowsTable } from "@/modules/platform/db-schema/rows";
import { spacesTable } from "@/modules/platform/db-schema/spaces";
import { database } from "@/modules/databases/database-row";
import { pageRole } from "@/modules/workspaces/permissions";
import { unwritableFieldIds } from "@/modules/record-access/field-access";
import { visibleFields } from "@/modules/database-model/visible-fields";
import { rowRoleResolver } from "@/modules/record-access/row-access";
import { cellText } from "@/modules/shared/cell-text";
import { norm, relationQueries, type CaptureProperty, type CaptureRecord } from "@/modules/database-model/capture-parse";
import type { Field, Identity, Page, Row } from "@/modules/shared/types";

// What a small picker can set. Files need an upload, checklists and aliases
// a list editor, sprints the database's sprint list: not offered here.
export const CAPTURE_FIELD_TYPES = ["text", "number", "date", "select", "multiselect", "checkbox", "url", "email", "phone", "person", "relation"] as const;
// Records of a database looked at for a title (the most recently changed).
export const MAX_SCANNED = 5000;
// Records per relation property handed to the shorthand.
const MAX_RELATION_CANDIDATES = 200;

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
    if (f.id === titleId || unwritable.has(f.id) || f.ai || !isOneOf(CAPTURE_FIELD_TYPES, f.type)) continue;
    if (f.type === "relation") {
      const target = await relationTarget(user, f);
      if (target) out.push({ field: f, target });
    } else out.push({ field: f, target: null });
  }
  return out;
}

type RelationTarget = { page: Page; titleId: string };
// The database a relation links to, when the person may read it and its
// titles; never one of an end-to-end encrypted space (no titles on the server).
async function relationTarget(user: Identity, f: Field): Promise<RelationTarget | null> {
  if (!f.relationPage) return null;
  // Raw: the whole row, read as a Page.
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL AND kind='database'", f.relationPage);
  if (!page || !(await pageRole(user, page))) return null;
  const [space] = await orm
    .select({ encrypted: sql<number>`coalesce(${spacesTable.encrypted},0)` })
    .from(spacesTable)
    .where(eq(spacesTable.id, page.space_id))
    .limit(1);
  if (space?.encrypted) return null;
  const fields = (await database(page.id)).fields;
  const title = fields[0];
  if (!title || !(await visibleFields(user, page, fields)).some((v) => v.id === title.id)) return null;
  return { page, titleId: title.id };
}

// Records of the relation's database the person may read, with their
// titles, most recently changed first; `keep` decides by the normalised title.
export async function readableRecords(user: Identity, target: RelationTarget, keep: (key: string) => boolean, limit: number): Promise<(CaptureRecord & { key: string })[]> {
  const rows = await orm
    .select({ id: rowsTable.id, access: rowsTable.access, created_by: rowsTable.created_by, cells: rowsTable.cells })
    .from(rowsTable)
    .where(eq(rowsTable.page_id, target.page.id))
    .orderBy(desc(rowsTable.updated_at))
    .limit(MAX_SCANNED);
  const readable = await rowRoleResolver(user, target.page);
  const out: (CaptureRecord & { key: string })[] = [];
  for (const row of rows) {
    let title = "";
    try {
      const cells: Row["cells"] = JSON.parse(row.cells);
      title = cellText(cells[target.titleId]).replace(/\s+/g, " ").trim().slice(0, 300);
    } catch {
      continue;
    }
    const key = norm(title);
    if (!key || !keep(key) || !readable(row)) continue;
    out.push({ id: row.id, title, key });
    if (out.length >= limit) break;
  }
  return out;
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
