import { z } from "zod";
// Moving a page into a database keeps its property values (#1098): what a
// page brings (its page properties and the list "In Seite umwandeln" left
// at the top of its text), matched to the database's properties
// (modules/databases/page-record-values.ts), and what the move does with it:
// - matched values become the record's cells (new select options are added
//   where the person may change the database's properties),
// - the carried list leaves the record's text,
// - what does not fit stays readable as a short list "Weitere
//   Eigenschaften" at the top of the record's text (records have no page
//   properties; their properties are the database's).
// A page that stays a page below a new record (a whiteboard …) keeps its
// own properties; the record gets the matched values only.
import { storedFieldsSchema } from "@/modules/shared/stored-fields";
import { Fragment, Node as PMNode } from "@tiptap/pm/model";
import { all, one, run } from "@/modules/platform/db";
import { requirePage } from "@/modules/workspaces/permissions";
import { hiddenRowIds } from "@/modules/record-access/row-access";
import { hiddenFieldsFor, unwritableFieldIds } from "@/modules/record-access/field-access";
import { contextProperties, pageMeta } from "@/modules/document-model/page-meta-read";
import { isComputedProperty, isEmptyValue, propertyText } from "@/modules/shared/page-properties";
import { isEncryptedPage } from "@/modules/auth/e2ee-server";
import { writable } from "@/modules/record-access/page-writable";
import { cleanHtml, escaped, htmlJson } from "@/modules/document-model/document-server";
import { rewriteDocument, rewriteSchema } from "@/modules/document-model/document-rewrite";
import { ct } from "@/modules/platform/content-locale";
import { carriedList, listValues, matchPageValues, type MatchResult, type OriginField, type PageValue, type ValueContext } from "./page-record-values";
import { ensureRowDocument } from "@/modules/document-model/row-document";
import type { Identity, Page, Row } from "@/modules/shared/types";

type Origin = { database: string; fields: OriginField[] };
async function originOf(pageId: string): Promise<Origin | null> {
  const row = await one<{ database_id: string; fields: string }>("SELECT database_id,fields FROM page_record_origins WHERE page_id=?", pageId);
  if (!row) return null;
  try {
    return { database: row.database_id, fields: z.array(z.object({ id: z.string(), name: z.string(), type: z.string(), text: z.string(), value: z.unknown(), relationPage: z.string().optional() })).parse(JSON.parse(row.fields)) };
  } catch {
    return null;
  }
}
// What "In Seite umwandeln" kept of a record (modules/databases/record-to-page.ts).
export async function rememberOrigin(pageId: string, databaseId: string, fields: OriginField[]) {
  if (!fields.length) return;
  await run(
    "INSERT INTO page_record_origins(page_id,database_id,fields,at) VALUES(?,?,?,?) ON CONFLICT(page_id) DO UPDATE SET database_id=excluded.database_id,fields=excluded.fields,at=excluded.at",
    pageId,
    databaseId,
    JSON.stringify(fields),
    Date.now(),
  );
}

const members = async (workspaceId: string) =>
  await all<{ id: string; name: string }>("SELECT u.id,u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=?", workspaceId);

// What a page brings: the carried list (only on a page made from a record,
// so a list someone wrote stays text) and its page properties.
export async function pageValues(page: Page): Promise<{ values: PageValue[]; list: boolean }> {
  if (await isEncryptedPage(page)) return { values: [], list: false };
  const values: PageValue[] = [];
  let list = false;
  const origin = page.kind === "document" ? await originOf(page.id) : null;
  if (origin) {
    const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page.id))?.html || "";
    const content = html ? htmlJson(html).content : null;
    const items = Array.isArray(content) ? carriedList({ content }) : null;
    if (items) {
      list = true;
      values.push(...listValues(items, origin));
    }
  }
  const defs = await contextProperties(page.workspace_id, page.space_id);
  const meta = await pageMeta(page.id);
  const people = new Map((await members(page.workspace_id)).map((m) => [m.id, m.name]));
  for (const def of defs) {
    const value = meta.values[def.id];
    if (isComputedProperty(def.type) || isEmptyValue(value)) continue;
    const text = def.type === "checkbox" ? ct("Ja", "Yes") : propertyText(def, value, (uid) => people.get(uid));
    values.push({ name: def.name, text, from: "property", type: def.type, value });
  }
  return { values, list };
}

// Matches a page's values to a database for this person.
export async function matchForDatabase(user: Identity, page: Page, database: Page, brought?: { values: PageValue[]; list: boolean }) {
  const { values, list } = brought ?? (await pageValues(page));
  const fields = storedFieldsSchema.parse(JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", database.id))?.fields || "[]"));
  if (!values.length) return { match: { cells: {}, options: {}, matched: [], unmatched: [] } satisfies MatchResult, list, fields };
  const unwritable = await unwritableFieldIds(user, database, fields);
  const hidden = await hiddenFieldsFor(user, database, fields);
  const ok = new Set(fields.filter((f) => !unwritable.has(f.id) && !hidden.has(f.id)).map((f) => f.id));
  const files = new Set(
    (await all<{ id: string }>("SELECT id FROM files WHERE page_id=? AND deleted_at IS NULL", page.id)).map((f) => f.id.toLowerCase()),
  );
  const ctx: ValueContext = {
    members: await members(database.workspace_id),
    canAddOptions: await writable(user, database),
    files,
    rows: async (target, ids) => {
      // Only records the person reads.
      // A relation's database the person cannot open: none of its records.
      const [opened] = await Promise.allSettled([requirePage(user, target)]);
      const related = opened.status === "fulfilled" ? opened.value : null;
      if (!related || related.kind !== "database" || related.workspace_id !== database.workspace_id) return new Set();
      const hiddenRows = await hiddenRowIds(user, related);
      const found = new Set<string>();
      for (const rid of ids)
        if (!hiddenRows.has(rid) && (await one("SELECT 1 FROM rows WHERE id=? AND page_id=?", rid, related.id))) found.add(rid);
      return found;
    },
  };
  return { match: await matchPageValues(database.id, fields, ok, values, ctx), list, fields };
}

// For the confirmation: which values come along and which do not fit, by
// name (each name once over several pages).
export async function valuesPreview(user: Identity, pages: Page[], database: Page) {
  const matched = new Map<string, string>(),
    unmatched = new Set<string>();
  for (const page of pages) {
    if (page.kind === "database") continue;
    const { match } = await matchForDatabase(user, page, database);
    for (const m of match.matched) matched.set(m.name, m.field);
    for (const u of match.unmatched) unmatched.add(u.name);
  }
  return {
    matched: [...matched].map(([name, field]) => ({ name, field })),
    unmatched: [...unmatched].filter((name) => !matched.has(name)).map((name) => ({ name })),
  };
}

// New options of select properties, before the record takes them.
export async function addOptions(database: Page, options: Record<string, string[]>) {
  if (!Object.keys(options).length) return;
  const stored = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", database.id);
  const fields = storedFieldsSchema.parse(JSON.parse(stored!.fields));
  for (const f of fields) if (options[f.id]) f.options = [...(f.options || []), ...options[f.id].filter((o) => !(f.options || []).includes(o))];
  await run("UPDATE databases SET fields=?,version=version+1 WHERE page_id=?", JSON.stringify(fields), database.id);
}

// The record's text: without the carried list, with what did not fit as a
// short list at the top.
export function recordDocument(doc: PMNode, list: boolean, unmatched: PageValue[]): PMNode | null {
  if (!list && !unmatched.length) return null;
  const carried = list && doc.firstChild?.type.name === "bulletList" ? doc.firstChild : null;
  let rest = carried ? doc.content.cut(carried.nodeSize) : doc.content;
  const blocks: PMNode[] = [];
  if (unmatched.length) {
    const items = unmatched.map((u) => {
      if (u.from === "list" && carried && u.item !== undefined && u.item < carried.childCount) return carried.child(u.item);
      const html = `<ul><li><p><strong>${escaped(u.name)}:</strong> ${escaped(u.text)}</p></li></ul>`;
      return PMNode.fromJSON(rewriteSchema(), htmlJson(cleanHtml(html))).firstChild!.firstChild!;
    });
    const head = PMNode.fromJSON(rewriteSchema(), htmlJson(cleanHtml(`<p><strong>${escaped(ct("Weitere Eigenschaften", "Other properties"))}</strong></p><ul><li><p></p></li></ul>`)));
    blocks.push(head.firstChild!, head.child(1).type.create(head.child(1).attrs, Fragment.from(items)));
  }
  // An empty text keeps one empty line to write in.
  if (!rest.size && !blocks.length) rest = Fragment.from(doc.type.schema.nodes.paragraph.create());
  return doc.type.create(doc.attrs, Fragment.from(blocks).append(rest));
}
export async function rewriteRecordDocument(user: Identity, database: Page, rowId: string, list: boolean, unmatched: PageValue[]) {
  if (!list && !unmatched.length) return null;
  // A record made by row.create may have no stored document yet.
  const row = await one<Row>("SELECT * FROM rows WHERE id=?", rowId);
  if (row) await ensureRowDocument(row);
  return await rewriteDocument(database.id, rowId, user.id, (doc) => recordDocument(doc, list, unmatched), { touch: false });
}
