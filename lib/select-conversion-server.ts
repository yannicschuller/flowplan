// database.update (#1410): a text property that becomes a select or
// multi-select takes its records' distinct values as options, inside the
// caller's transaction. Values of records this person may not read do not
// become options (their names would show them); those records keep their
// values as they were. Shared rules: lib/select-conversion.ts.
import { all, run } from "./db";
import { rowRoleResolver } from "./row-access";
import { csvListSplitter } from "./cell-text";
import { cleanOptionName } from "./option-search";
import { CONVERTED_OPTIONS_MAX, convertCell, convertsToOptions, foldOption, optionsFromValues, plainValue } from "./select-conversion";
import { becomesNames, namedIds, typeChanges } from "./type-conversion";
import { namesFor } from "./type-conversion-server";
import type { Field, Identity, Page } from "./types";

export type OptionConversion = { field: string; multi: boolean; before: Field; capped: boolean };

// Before the options are coloured and stored: adds the values as options to
// `after` (the fields about to be stored), after the ones already given.
export async function prepareOptionConversions(user: Identity, page: Page, before: Field[], after: Field[]): Promise<OptionConversion[]> {
  const pairs = after.flatMap((f) => {
    const old = before.find((o) => o.id === f.id);
    return old && convertsToOptions(old, f) ? [{ old, next: f }] : [];
  });
  if (!pairs.length) return [];
  const readable = await rowRoleResolver(user, page);
  const rows = (await all<{ id: string; cells: string; access: string; created_by: string | null }>(
    "SELECT id,cells,access,created_by FROM rows WHERE page_id=? ORDER BY position,created_at",
    page.id,
  )).filter((r) => readable(r));
  const templates = await all<{ cells: string }>("SELECT cells FROM row_templates WHERE page_id=? ORDER BY created_at", page.id);
  const cells = [...rows, ...templates].map((r) => JSON.parse(r.cells) as Record<string, unknown>);
  // People and linked records by name, as the values are written afterwards
  // (lib/type-conversion.ts); in a multi-select each name is an option.
  const nameOf = await namesFor(user, page, typeChanges(before, after).filter(becomesNames));
  return pairs.map(({ old, next }) => {
    const multi = next.type === "multiselect";
    const named = old.type === "person" || old.type === "relation";
    const values = named ? [] : cells.flatMap((c) => {
      const v = plainValue(c[old.id], old, before);
      return v === null ? [] : [v];
    });
    const given = (next.options || []).map((o) => o.trim()).filter(Boolean);
    for (const c of named && nameOf ? cells : []) {
      const names = namedIds(c[old.id]).map((one) => cleanOptionName(nameOf!(one)));
      for (const name of multi ? names : [names.join(", ")])
        if (name && !given.some((g) => foldOption(g) === foldOption(name))) given.push(name);
    }
    const { options, capped } = optionsFromValues(values, multi, given.slice(0, CONVERTED_OPTIONS_MAX));
    next.options = options;
    return { field: next.id, multi, before: old, capped };
  });
}

// After the other value conversions (formatted text is plain by now): the
// records' values take the options' spelling, a multi-select a list.
export async function applyOptionConversions(pageId: string, conversions: OptionConversion[], after: Field[]) {
  if (!conversions.length) return;
  const plan = conversions.flatMap((c) => {
    const f = after.find((x) => x.id === c.field);
    if (!f) return [];
    const options = f.options || [];
    return [{
      ...c,
      canonical: new Map(options.map((o) => [foldOption(o), o])),
      split: csvListSplitter(options),
    }];
  });
  // The values are plain text by now (lib/formatted-text.ts ran first).
  const plain = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "string" ? v : null);
  for (const table of ["rows", "row_templates"] as const)
    for (const row of await all<{ id: string; cells: string }>(`SELECT id,cells FROM ${table} WHERE page_id=?`, pageId)) {
      const cells = JSON.parse(row.cells) as Record<string, unknown>;
      let changed = false;
      for (const p of plan) {
        if (!(p.field in cells)) continue;
        const next = convertCell(cells[p.field], p.multi, p.canonical, p.split, plain);
        if (next.changed) {
          cells[p.field] = next.value;
          changed = true;
        }
      }
      if (changed) {
        await run(`UPDATE ${table} SET cells=? WHERE id=?`, JSON.stringify(cells), row.id);
        if (table === "rows") await run("INSERT INTO search_dirty(page_id,row_id) VALUES(?,?) ON CONFLICT DO NOTHING", pageId, row.id);
      }
    }
}
