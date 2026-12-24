// "Filter beim Auswählen" (#1709, modules/database-model/relation-default-filter.ts) on the
// server: what a person gets to see of the conditions and what is stored.
import { all, one, run, sql } from "@/modules/platform/db";
import { hiddenFieldsFor } from "@/modules/record-access/field-access";
import { journalLocked } from "@/modules/workspaces/page-lock-check";
import { pageRole } from "@/modules/workspaces/permissions";
import { changePickerFilters, usableConditions, withPickerRules, type PickerCondition } from "./relation-default-filter";
import type { Field, Filter, Identity, Page } from "@/modules/shared/types";

type Target = { fields: Field[]; hidden: Set<string> };
// The linked database's properties, and those hidden from this person; null
// where they cannot open it.
async function readTarget(user: Identity, pageId: string): Promise<Target | null> {
  const page = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", pageId);
  const role = page ? await pageRole(user, page) : null;
  if (!page || !role || (await journalLocked(user, page))) return null;
  const stored = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId);
  if (!stored) return null;
  const fields: Field[] = JSON.parse(stored.fields);
  return { fields, hidden: await hiddenFieldsFor(user, page, fields, role) };
}
function targets(user: Identity) {
  const read = new Map<string, Promise<Target | null>>();
  return (pageId: string) => {
    if (!read.has(pageId)) read.set(pageId, readTarget(user, pageId));
    return read.get(pageId)!;
  };
}
const visible = (target: Target | null) => (target ? target.fields.filter((f) => !target.hidden.has(f.id)) : []);

// The schema with only the conditions this person can use: whatever the
// reason one is missing, it is missing the same way.
export async function readablePickerFilters(user: Identity, fields: Field[]): Promise<Field[]> {
  if (!fields.some((f) => f.pickerFilter)) return fields;
  const target = targets(user);
  const out: Field[] = [];
  for (const f of fields)
    out.push(f.pickerFilter ? withPickerRules(f, f.type === "relation" && f.relationPage ? usableConditions(f.pickerFilter, visible(await target(f.relationPage))) : []) : f);
  return out;
}

// database.update: the conditions of `next` (the schema about to be stored,
// changed in place) as they are kept.
// - Only those that work and that the person may see, with the type their
//   property has now. The others are dropped without an error, so nothing
//   tells a hidden property from one that does not exist.
// - The ones on properties hidden from the person stay (they never saw them).
// - Another linked database: the old conditions go. Conditions sent along as
//   they were have the type written here, newly set ones have none.
export async function keepPickerFilters(user: Identity, page: Page, next: Field[], previous: Field[]) {
  if (![...next, ...previous].some((f) => f.pickerFilter)) return;
  const target = targets(user);
  // Relations to the database itself follow the schema about to be stored.
  const own: Target = { fields: next, hidden: await hiddenFieldsFor(user, page, next) };
  // The parent record of subtasks is always one of this database.
  const linked = (f: Field) => (f.type !== "relation" ? undefined : f.parent ? page.id : f.relationPage);
  for (const [index, f] of next.entries()) {
    const old = previous.find((p) => p.id === f.id);
    if (!f.pickerFilter && !old?.pickerFilter) continue;
    const pageId = linked(f);
    const same = !!pageId && !!old && linked(old) === pageId;
    let rules: PickerCondition[] = [];
    if (pageId) {
      const now = pageId === page.id ? own : await target(pageId);
      if (!now) {
        // Not theirs to read: as it was.
        rules = same ? (old!.pickerFilter?.rules ?? []) : [];
      } else {
        const given = (f.pickerFilter?.rules ?? []).filter((r) => same || !r.type);
        const types = new Map(now.fields.map((p) => [p.id, p.type]));
        rules = [
          ...(same ? (old!.pickerFilter?.rules ?? []).filter((r) => now.hidden.has(r.field)) : []),
          ...usableConditions({ kind: "group", join: "and", rules: given }, visible(now)).map((r) => ({ ...r, type: types.get(r.field) })),
        ];
      }
    }
    next[index] = withPickerRules(f, rules);
  }
}

// Options or tags renamed in `target`: the relations of the workspace's
// other databases that filter by them follow, as linked views do.
export async function followInPickerFilters(target: Page, change: (condition: Filter) => Filter | null, except?: string) {
  for (const db of await all<{ page_id: string; fields: string }>(
    `SELECT d.page_id,d.fields FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=? AND ${sql.instr("d.fields", `'"pickerFilter"'`)}>0 AND ${sql.instr("d.fields", "?")}>0`,
    target.workspace_id,
    target.id,
  )) {
    if (db.page_id === except) continue;
    const fields: Field[] = JSON.parse(db.fields);
    const next = changePickerFilters(fields, target.id, change);
    if (next !== fields) await run("UPDATE databases SET fields=?,version=version+1 WHERE page_id=?", JSON.stringify(next), db.page_id);
  }
}
