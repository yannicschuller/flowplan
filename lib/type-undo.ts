// "Rückgängig" after a property changed its type (lib/undo.ts): the version
// of the database kept before the change also says, as a fingerprint per
// record, what each value became. Undoing gives a record its earlier value
// back, links to people and records included – only where the value is still
// the one the change wrote; what somebody typed since stays.
import { createHash } from "node:crypto";
import { all, id, one, run } from "./db";
import { databaseVersionJson } from "./database-operations";
import { holdsValues } from "./removed-field-values";
import { pairedFields, reconnectPairs } from "./relation-sync";
import { packVersion, versionHtml } from "./version-payload";
import type { Field, Identity, Page } from "./types";

const TABLES = ["rows", "row_templates"] as const;
type Cells = Record<string, unknown>;
type Prints = Record<string, Record<string, string>>;
const print = (value: unknown) => createHash("sha256").update(JSON.stringify(value) ?? "").digest("base64url").slice(0, 16);
// What a value depends on to be read as before: its type, rules and target.
const shape = (f: Partial<Field>) => JSON.stringify([f.type ?? null, f.access ?? null, f.relationPage ?? null]);
const eachRecord = async (pageId: string, step: (table: (typeof TABLES)[number], id: string, cells: Cells) => Promise<void> | void) => {
  for (const table of TABLES)
    for (const row of await all<{ id: string; cells: string }>(`SELECT id,cells FROM ${table} WHERE page_id=?`, pageId)) await step(table, row.id, JSON.parse(row.cells || "{}") as Cells);
};

export const retypedFields = (before: Field[], after: Field[]) =>
  after.filter((f) => before.some((old) => old.id === f.id && old.type !== f.type)).map((f) => f.id);

// Before the values change; null: there are none to bring back.
export async function versionBeforeTypes(pageId: string, before: Field[], after: Field[]) {
  const ids = retypedFields(before, after);
  return ids.length && ((await holdsValues(pageId, ids)) || (await pairedFields(pageId, ids))) ? { ids, json: await databaseVersionJson(pageId) } : null;
}
// After it: stores that version with the fingerprints; its id.
export async function keepTypeVersion(user: Identity, page: Page, { ids, json }: { ids: string[]; json: string }) {
  const prints: Prints = {};
  await eachRecord(page.id, (_table, row, cells) => {
    const held = ids.filter((f) => Object.hasOwn(cells, f));
    if (held.length) prints[row] = Object.fromEntries(held.map((f) => [f, print(cells[f])]));
  });
  const { html_gzip, html_bytes } = await packVersion(`${json.slice(0, -1)},"typeChange":${JSON.stringify(prints)}}`);
  const version = id();
  await run(
    "INSERT INTO snapshots(id,page_id,html,html_gzip,html_bytes,title,created_by) VALUES(?,?,NULL,?,?,?,?)",
    version, page.id, html_gzip, html_bytes, page.title, user.id,
  );
  return version;
}

// The values to bring back from the caller's own version `versionId`, read
// before the types change back; `values` writes them after it.
export async function valuesBeforeTypes(user: Identity, pageId: string, versionId: string, before: Field[], after: Field[]) {
  const stored = await one<{ html: string | null; html_gzip: Uint8Array | null }>(
    "SELECT html,html_gzip FROM snapshots WHERE id=? AND page_id=? AND created_by=?",
    versionId, pageId, user.id,
  );
  const data = stored && (JSON.parse(versionHtml(stored)) as { database: { fields: Field[] }; rows: { id: string; cells: Cells }[]; rowTemplates: { id?: string; cells: Cells }[]; typeChange?: Prints; relationPairs?: unknown });
  const back = new Map<string, Cells>();
  let fields: string[] = [];
  if (data?.typeChange) {
    const changed = new Set(retypedFields(before, after));
    const ids = after.filter((f) => changed.has(f.id) && data.database.fields.some((o) => o.id === f.id && shape(o) === shape(f))).map((f) => f.id);
    fields = ids;
    const old = new Map([...data.rows, ...data.rowTemplates].map((r) => [r.id, r.cells]));
    await eachRecord(pageId, (_table, row, cells) => {
      const was = old.get(row),
        prints = data.typeChange![row];
      const mine = was && prints ? ids.filter((f) => prints[f] && Object.hasOwn(cells, f) && Object.hasOwn(was, f) && print(cells[f]) === prints[f]) : [];
      if (mine.length) back.set(row, Object.fromEntries(mine.map((f) => [f, was![f]])));
    });
  }
  const values = async () => {
    if (!back.size) return;
    await eachRecord(pageId, async (table, row, cells) => {
      const values = back.get(row);
      if (!values) return;
      await run(`UPDATE ${table} SET cells=? WHERE id=?`, JSON.stringify({ ...cells, ...values }), row);
      if (table === "rows") await run("INSERT INTO search_dirty(page_id,row_id) VALUES(?,?) ON CONFLICT DO NOTHING", pageId, row);
    });
  };
  // Once the properties are stored: two-way relations follow each other again.
  const pairs = async () => await reconnectPairs(user, pageId, data?.relationPairs, new Set(fields));
  return { values, pairs };
}
