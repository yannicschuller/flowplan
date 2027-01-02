// The records of "Relationen als Diagramm" (#1073): the relation
// properties a start record offers and the graph along the chosen ones
// (GET /api/whiteboards/{id}/relation-graph). Only what the person may
// read: databases they have a role on (not behind a journal PIN not
// entered), records not hidden from them (lib/row-access.ts), properties
// not hidden from them (lib/field-access.ts) – a hidden property is never
// followed, a hidden record never shown, not even as a step in between.
// The walk itself is lib/whiteboard-relation-graph.ts.
import { all, one } from "./db";
import { HttpError } from "./auth";
import { pageRole, requirePage } from "./permissions";
import { journalLocked, requireUnlocked } from "./journal-extras";
import { rowRoleResolver } from "./row-access";
import { visibleFields } from "./field-access";
import { recordTitle } from "./record-title";
import { titleForReaders } from "./link-labels-server";
import { relationPairs } from "./relation-sync";
import {
  refKey,
  traverseRelations,
  type FollowSpec,
  type RelationProperty,
  type RelationSource,
  type RowRef,
  type TraverseOptions,
} from "./whiteboard-relation-graph";
import type { Field, Identity, Page } from "./types";

type Database = { page: Page; fields: Field[]; visible: (row: { id: string; access?: string; created_by?: string | null }) => boolean };
type Row = { id: string; cells: Record<string, unknown> };
// Links per record and property, at most (a relation cell can be long).
const MAX_LINKS = 500;

// Readable databases and records of one workspace, each read once.
function reader(user: Identity, workspaceId: string) {
  const databases = new Map<string, Promise<Database | null>>();
  const rows = new Map<string, Row | null>();
  const database = (pageId: string) => {
    if (!databases.has(pageId))
      databases.set(
        pageId,
        (async () => {
          const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL AND kind='database'", pageId);
          if (!page || page.workspace_id !== workspaceId) return null;
          const role = await pageRole(user, page);
          if (!role || (await journalLocked(user, page))) return null;
          const stored = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields || "[]") as Field[];
          const resolve = await rowRoleResolver(user, page, role);
          return { page, fields: await visibleFields(user, page, stored), visible: (r) => !!resolve(r) };
        })(),
      );
    return databases.get(pageId)!;
  };
  const remember = (db: Database, r: { id: string; cells: string; access: string; created_by: string | null }) => {
    const row = db.visible(r) ? { id: r.id, cells: JSON.parse(r.cells) as Record<string, unknown> } : null;
    rows.set(`${db.page.id}:${r.id}`, row);
    return row;
  };
  const row = async (ref: RowRef): Promise<Row | null> => {
    const key = refKey(ref);
    if (rows.has(key)) return rows.get(key)!;
    const db = await database(ref.pageId);
    if (!db) return null;
    const stored = await one<{ id: string; cells: string; access: string; created_by: string | null }>(
      "SELECT id,cells,access,created_by FROM rows WHERE id=? AND page_id=?",
      ref.rowId,
      ref.pageId,
    );
    if (!stored) {
      rows.set(key, null);
      return null;
    }
    return remember(db, stored);
  };
  // A visible relation property of a readable database.
  const relation = async (pageId: string, fieldId: string) => {
    const db = await database(pageId);
    const field = db?.fields.find((f) => f.id === fieldId && f.type === "relation" && f.relationPage);
    return db && field ? { db, field } : null;
  };
  const ids = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").slice(0, MAX_LINKS) : []);
  const source: RelationSource = {
    async outgoing(ref, spec) {
      if (ref.pageId !== spec.pageId) return [];
      const found = await relation(spec.pageId, spec.fieldId);
      const own = found && (await row(ref));
      if (!found || !own) return [];
      const out: RowRef[] = [];
      for (const id of ids(own.cells[found.field.id])) {
        const target = { pageId: found.field.relationPage!, rowId: id };
        if (await row(target)) out.push(target);
      }
      return out;
    },
    async incoming(ref, spec) {
      const found = await relation(spec.pageId, spec.fieldId);
      if (!found || found.field.relationPage !== ref.pageId || !(await row(ref))) return [];
      const out: RowRef[] = [];
      for (const stored of await all<{ id: string; cells: string; access: string; created_by: string | null }>(
        "SELECT id,cells,access,created_by FROM rows WHERE page_id=? AND cells LIKE ? ORDER BY position",
        spec.pageId,
        `%${ref.rowId}%`,
      )) {
        const r = rows.has(`${spec.pageId}:${stored.id}`) ? rows.get(`${spec.pageId}:${stored.id}`)! : remember(found.db, stored);
        if (r && ids(r.cells[found.field.id]).includes(ref.rowId)) out.push({ pageId: spec.pageId, rowId: r.id });
        if (out.length >= MAX_LINKS) break;
      }
      return out;
    },
  };
  const names = new Map<string, string>();
  const title = async (ref: RowRef) => {
    const db = await database(ref.pageId),
      r = await row(ref);
    return db && r ? recordTitle(db.fields, r.cells, undefined, { reader: user, names }) : "";
  };
  // The title the frame on the board keeps, for everybody who reads the board.
  const frameTitle = async (ref: RowRef, board: string) => {
    const db = await database(ref.pageId),
      r = await row(ref);
    return db && r ? titleForReaders({ pageId: board }, db.fields, r.cells) : "";
  };
  return { database, row, relation, source, title, frameTitle };
}

// The start record, readable, or 404 (as if it were not there).
async function startRecord(user: Identity, start: RowRef) {
  const page = await requirePage(user, start.pageId);
  await requireUnlocked(user, page);
  if (page.kind !== "database") throw new HttpError(400, "Keine Datenbank.");
  const read = reader(user, page.workspace_id);
  if (!(await read.row(start))) throw new HttpError(404, "Eintrag nicht gefunden.");
  return read;
}

// The relation properties to offer: those of the start record's database
// and of the databases they lead to, each with the other side of its
// two-way relation when the person sees that too.
export async function relationGraphProperties(user: Identity, board: string, start: RowRef) {
  const read = await startRecord(user, start);
  const db = (await read.database(start.pageId))!;
  const pages = [start.pageId];
  for (const f of db.fields) if (f.type === "relation" && f.relationPage && !pages.includes(f.relationPage)) pages.push(f.relationPage);
  // …and the databases whose relations lead to it (followed backwards).
  for (const other of await all<{ page_id: string }>(
    `SELECT d.page_id FROM databases d JOIN pages p ON p.id=d.page_id
     WHERE p.workspace_id=? AND p.deleted_at IS NULL AND d.fields LIKE ? ORDER BY p.title`,
    db.page.workspace_id,
    `%${start.pageId}%`,
  ))
    if (!pages.includes(other.page_id)) pages.push(other.page_id);
  const properties: RelationProperty[] = [];
  for (const pageId of pages.slice(0, 20)) {
    const other = await read.database(pageId);
    if (!other) continue;
    for (const f of other.fields) {
      if (f.type !== "relation" || !f.relationPage || !(await read.database(f.relationPage))) continue;
      // Of another database only what leads to the start record's database or from it.
      if (pageId !== start.pageId && f.relationPage !== start.pageId && !db.fields.some((s) => s.type === "relation" && s.relationPage === pageId)) continue;
      properties.push({ pageId, database: other.page.title, fieldId: f.id, name: f.name, targetPageId: f.relationPage });
    }
  }
  for (const pair of await pairsAmong(pages))
    for (const [side, otherSide] of [
      [{ pageId: pair.left_page, fieldId: pair.left_field }, { pageId: pair.right_page, fieldId: pair.right_field }],
      [{ pageId: pair.right_page, fieldId: pair.right_field }, { pageId: pair.left_page, fieldId: pair.left_field }],
    ]) {
      const property = properties.find((p) => p.pageId === side.pageId && p.fieldId === side.fieldId);
      if (property && (await read.relation(otherSide.pageId, otherSide.fieldId))) property.inverse = otherSide;
    }
  return { start: { ...start, title: await read.title(start), frame: await read.frameTitle(start, board), database: db.page.title }, properties };
}

async function pairsAmong(pages: string[]) {
  const seen = new Set<string>();
  const out: Awaited<ReturnType<typeof relationPairs>> = [];
  for (const pageId of pages)
    for (const pair of await relationPairs(pageId))
      if (!seen.has(pair.id)) {
        seen.add(pair.id);
        out.push(pair);
      }
  return out;
}

// The graph along the chosen properties, with the records' titles.
export async function relationGraphFor(user: Identity, board: string, start: RowRef, follow: FollowSpec[], options: Omit<TraverseOptions, "inverses">) {
  const read = await startRecord(user, start);
  const pages = [...new Set(follow.map((f) => f.pageId))];
  const inverses: TraverseOptions["inverses"] = (await pairsAmong(pages)).map((p) => ({
    a: { pageId: p.left_page, fieldId: p.left_field },
    b: { pageId: p.right_page, fieldId: p.right_field },
  }));
  const graph = await traverseRelations(read.source, start, follow, { ...options, inverses });
  for (const node of graph.nodes) node.title = await read.title(node);
  for (const edge of graph.edges) edge.name = (await read.relation(edge.pageId, edge.fieldId))?.field.name || "";
  const db = (await read.database(start.pageId))!;
  return { start: { ...start, title: await read.title(start), frame: await read.frameTitle(start, board), database: db.page.title }, ...graph };
}
