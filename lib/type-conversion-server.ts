// database.update: the records and record templates follow a property that
// changes its type (lib/type-conversion.ts), inside the caller's
// transaction (the version from before: lib/type-undo.ts). People and linked
// records become names the acting person may read, others "not available".
import { workspaceMembers } from "./bootstrap-pages";
import { ct } from "./content-locale";
import { computedCells } from "./database";
import { all, run } from "./db";
import { localeTag } from "./i18n";
import { decimalSeparator } from "./number-input";
import { isGuest } from "./permissions";
import { relatedForRows, schemaReader } from "./related-data";
import { visibleRows } from "./row-access";
import { titleDisplayText } from "./title-input";
import { becomesNames, convertStored, namedIds, typeChanges, type TypeChange } from "./type-conversion";
import { userLocale } from "./user-locale";
import type { Field, Identity, Page, Row } from "./types";

async function linkedTitles(user: Identity, page: Page, databaseId: string, ids: string[], members: { id: string; name: string; email: string }[]) {
  const titles = new Map<string, string>();
  const schema = await schemaReader(user, page)(databaseId);
  const title = schema?.fields[0];
  if (!schema || !title) return titles;
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    const stored = await all<Row & { cells: string }>(`SELECT * FROM rows WHERE page_id=? AND id IN (${part.map(() => "?").join(",")})`, databaseId, ...part);
    const rows = (await visibleRows(user, schema.page, stored.map((r) => ({ ...r, cells: JSON.parse(r.cells) as Row["cells"] })))) as Row[];
    // A title worked out by a formula or rollup is stored nowhere.
    const linked = title.type === "formula" || title.type === "rollup" ? await relatedForRows(user, schema.page, schema.fields, rows) : null;
    for (const r of rows) {
      const cells = linked ? computedCells(r, schema.fields, linked.related, linked.relatedSchemas) : r.cells;
      titles.set(r.id, titleDisplayText(title, cells[title.id], { members, fields: schema.fields, schemas: linked?.relatedSchemas }) || ct("Ohne Titel", "Untitled"));
    }
  }
  return titles;
}
// How the people and linked records of these changes are called.
export async function namesFor(user: Identity, page: Page, changes: TypeChange[]) {
  const wanted = changes.filter(becomesNames);
  if (!wanted.length) return undefined;
  const ids = new Map(wanted.map((c) => [c, new Set<string>()]));
  for (const table of ["rows", "row_templates"] as const)
    for (const row of await all<{ cells: string }>(`SELECT cells FROM ${table} WHERE page_id=?`, page.id)) {
      const cells = JSON.parse(row.cells || "{}") as Record<string, unknown>;
      for (const [c, set] of ids) for (const one of namedIds(cells[c.after.id])) set.add(one);
    }
  const { members } = await workspaceMembers(user, page.workspace_id, await isGuest(user, page.workspace_id));
  const names = new Map(members.map((m) => [m.id, m.name.trim() || m.email]));
  for (const [c, set] of ids)
    if (c.before.type === "relation" && c.before.relationPage)
      for (const [row, title] of await linkedTitles(user, page, c.before.relationPage, [...set], members)) names.set(row, title);
  return (one: string) => names.get(one) || ct("Nicht verfügbar", "Not available");
}

export async function convertTypes(user: Identity, page: Page, before: Field[], after: Field[]) {
  const changes = typeChanges(before, after);
  if (!changes.length) return;
  const decimal = decimalSeparator(localeTag(await userLocale(user.id)));
  const nameOf = await namesFor(user, page, changes),
    pageId = page.id;
  for (const table of ["rows", "row_templates"] as const)
    for (const row of await all<{ id: string; cells: string }>(`SELECT id,cells FROM ${table} WHERE page_id=?`, pageId)) {
      const cells = JSON.parse(row.cells || "{}") as Record<string, unknown>;
      let changed = false;
      for (const c of changes) {
        if (!Object.hasOwn(cells, c.after.id)) continue;
        const next = convertStored(cells[c.after.id], c, decimal, nameOf);
        if (next === cells[c.after.id]) continue;
        cells[c.after.id] = next;
        changed = true;
      }
      if (!changed) continue;
      await run(`UPDATE ${table} SET cells=? WHERE id=?`, JSON.stringify(cells), row.id);
      if (table === "rows") await run("INSERT INTO search_dirty(page_id,row_id) VALUES(?,?) ON CONFLICT DO NOTHING", pageId, row.id);
    }
}
