// Fills "Letzter Kontakt" and "Nächster Schritt" (CRM, #1440,
// modules/shared/record-contact.ts) into the records of databases that have such a
// property, and gathers what a record's History shows (modules/mail/record-history.ts).
//
// The values are stored in the records' cells like the SLA state
// (modules/sla/sla-server.ts), so filters, sorting, views, exports and the API read
// them as any date; a change moves the record's version, so open tabs load
// it. They are written again:
// - when an entry of the record changes (modules/databases/record-entries.ts),
// - when a record that links others changes or is created (its old and new
//   links, modules/workflows/automations.ts rowChanged / rowCreated),
// - when such a property is added (database.update),
// - and every few minutes for all such databases, so tasks in the record's
//   content and the passing of time (an appointment that began) count too.
// The values are the same for everyone who reads the record, so only linked
// records all of them may know count (sharedView); the History works its
// own out with the reader's rights (modules/mail/record-history.ts).
import { all, one, run } from "@/modules/platform/db";
import { cellText } from "@/modules/shared/cell-text";
import { doneRule, isDone } from "@/modules/database-model/database-settings-schema";
import { databaseSettings } from "@/modules/databases/database-settings-store";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { workersPaused } from "@/modules/instance/instance-read-only";
import { validDateValue } from "@/modules/shared/date-values";
import { isContactType, lastContact, nextStep, type ContactSources, type LinkedDated } from "@/modules/shared/record-contact";
import { readRestricted } from "@/modules/record-access/field-access";
import { shieldsCover } from "@/modules/workspaces/page-locks";
import { isCellText } from "@/modules/database-model/empty-value";
import { storedFieldsSchema } from "@/modules/shared/stored-fields";
import { storedObject } from "@/modules/shared/stored-object";
import type { Field, Page, Row } from "@/modules/shared/types";

type Cells = Row["cells"];
// Stored JSON; what cannot be read counts as nothing.
function cellsOf(text: string | null | undefined): Cells {
  try {
    return storedObject.safeParse(JSON.parse(text || "{}")).data ?? {};
  } catch {
    return {};
  }
}
function storedFields(text: string | null | undefined): Field[] {
  try {
    return storedFieldsSchema.safeParse(JSON.parse(text || "[]")).data ?? [];
  } catch {
    return [];
  }
}
const fieldsOf = async (pageId: string) => storedFields((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields);
const dateOf = (fields: Field[], cells: Cells) => {
  for (const f of fields) {
    const value = cells[f.id];
    if (f.type === "date" && validDateValue(value)) return value;
  }
  return null;
};
const idsOf = (value: Cells[string]) => (Array.isArray(value) ? value : [value]).filter(isCellText);

// Which linked records count: the properties of a database that may be read
// (null: the database does not count at all) and the records left out.
export type LinkedView = (page: Page, fields: Field[]) => Promise<{ fields: Field[]; hidden: ReadonlySet<string> } | null>;

// For the stored values, which everyone who reads the record sees: nothing
// that some of them may not know. Private records, dates and relations with
// their own reading rights, databases behind a PIN or password the record
// does not lie behind, and databases of another space that is not open to
// the whole workspace do not count. The History (modules/mail/record-history.ts)
// shows them to the people who may read them.
export async function sharedView(target: Page): Promise<LinkedView> {
  const spaces = new Map<string, boolean>();
  const openSpace = async (spaceId: string | null) => {
    const start = spaceId ?? "";
    if (!spaces.has(start)) {
      let open = true;
      let next: string | null = start;
      for (let depth = 0; open && next && depth < 10; depth++) {
        const space: { visibility: string; parent_id: string | null; deleted_at: string | null } | undefined = await one("SELECT visibility,parent_id,deleted_at FROM spaces WHERE id=?", next);
        open = !!space && !space.deleted_at && space.visibility === "team";
        next = space?.parent_id ?? null;
      }
      spaces.set(start, open && !next);
    }
    return spaces.get(start)!;
  };
  // A database below a private record is as private as the record.
  const belowPrivate = async (page: Page) => {
    let current: Page | undefined = page;
    for (let depth = 0; current && depth < 50; depth++) {
      if (current.template_draft) return true;
      if (current.parent_row_id && (await one<{ access: string }>("SELECT access FROM rows WHERE id=?", current.parent_row_id))?.access === "private") return true;
      current = current.parent_id ? await one<Page>("SELECT * FROM pages WHERE id=?", current.parent_id) : undefined;
    }
    return false;
  };
  return async (page, fields) => {
    if (page.space_id !== target.space_id && !(await openSpace(page.space_id))) return null;
    if (!(await shieldsCover(page.id, target.id)) || (await belowPrivate(page))) return null;
    const hidden = (await all<{ id: string }>("SELECT id FROM rows WHERE page_id=? AND access<>'inherit' AND access='private'", page.id)).map((r) => r.id);
    return { fields: fields.filter((f, i) => i === 0 || !readRestricted(f)), hidden: new Set(hidden) };
  };
}

// Up to this many records are looked up by their id in the text of the
// linking records; more read the linking database in full.
const LOOKUP_MAX = 40;
const marks = (n: number) => Array(n).fill("?").join(",");

// Records with a date that link records of `pageId`, by the linked record:
// records whose relation points at this database, and the targets of this
// database's own one-way relations.
export async function linkedDated(pageId: string, view: LinkedView, only?: ReadonlySet<string>): Promise<Map<string, LinkedDated[]>> {
  const out = new Map<string, LinkedDated[]>();
  if (only && !only.size) return out;
  const add = (target: string, item: LinkedDated) => {
    if (only && !only.has(target)) return;
    const list = out.get(target) ?? [];
    if (list.length < 500) list.push(item);
    out.set(target, list);
  };
  const ids = only && only.size <= LOOKUP_MAX ? [...only] : null;
  const sources = await all<Page & { fields: string }>(
    "SELECT p.*,d.fields FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.workspace_id=(SELECT workspace_id FROM pages WHERE id=?) AND p.deleted_at IS NULL AND d.fields LIKE ?",
    pageId,
    `%${pageId}%`,
  );
  for (const source of sources) {
    const every = storedFields(source.fields);
    if (!every.some((f) => f.type === "relation" && f.relationPage === pageId) || !every.some((f) => f.type === "date")) continue;
    const seen = await view(source, every);
    if (!seen) continue;
    const { fields, hidden } = seen;
    const relations = fields.filter((f) => f.type === "relation" && f.relationPage === pageId);
    if (!relations.length || !fields.some((f) => f.type === "date")) continue;
    // Whether they are tasks, and done, tells a property that may be read.
    const rule = doneRule(every, await databaseSettings(source.id));
    if (rule && !fields.some((f) => f.id === rule.field.id)) continue;
    for (const row of await all<{ id: string; cells: string }>(
      `SELECT id,cells FROM rows WHERE page_id=?${ids ? ` AND (${ids.map(() => "cells LIKE ?").join(" OR ")})` : ""}`,
      source.id,
      ...(ids ?? []).map((i) => `%${i}%`),
    )) {
      if (hidden.has(row.id)) continue;
      const cells = cellsOf(row.cells);
      const date = dateOf(fields, cells);
      if (!date) continue;
      const item = { pageId: source.id, rowId: row.id, title: cellText(cells[fields[0]?.id || "title"]).slice(0, 200), date, task: !!rule, done: isDone(rule, cells) };
      const targets = new Set(relations.flatMap((f) => idsOf(cells[f.id])));
      for (const target of targets) if (target !== row.id) add(target, item);
    }
  }
  // One-way relations of this database to records with a date.
  const self = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  if (!self) return out;
  const selfFields = await fieldsOf(pageId);
  if (!selfFields.some((f) => f.type === "relation" && f.relationPage && !f.relationField && f.relationPage !== pageId)) return out;
  const own = (await view(self, selfFields))?.fields ?? [];
  for (const f of own) {
    if (f.type !== "relation" || !f.relationPage || f.relationField || f.relationPage === pageId) continue;
    const targetPage = await one<Page>("SELECT * FROM pages WHERE id=? AND deleted_at IS NULL", f.relationPage);
    if (!targetPage || targetPage.workspace_id !== self.workspace_id) continue;
    const every = await fieldsOf(f.relationPage);
    if (!every.some((t) => t.type === "date")) continue;
    const seen = await view(targetPage, every);
    if (!seen?.fields.some((t) => t.type === "date")) continue;
    const rule = doneRule(every, await databaseSettings(f.relationPage));
    if (rule && !seen.fields.some((t) => t.id === rule.field.id)) continue;
    const links: [string, string][] = [];
    for (const row of await all<{ id: string; cells: string }>(`SELECT id,cells FROM rows WHERE page_id=?${ids ? ` AND id IN (${marks(ids.length)})` : ""}`, pageId, ...(ids ?? [])))
      if (!only || only.has(row.id)) for (const target of idsOf(cellsOf(row.cells)[f.id])) if (!seen.hidden.has(target)) links.push([row.id, target]);
    const wanted = [...new Set(links.map(([, target]) => target))];
    const targets = new Map<string, Cells>();
    for (let at = 0; at < wanted.length; at += 200) {
      const some = wanted.slice(at, at + 200);
      for (const r of await all<{ id: string; cells: string }>(`SELECT id,cells FROM rows WHERE page_id=? AND id IN (${marks(some.length)})`, f.relationPage, ...some)) targets.set(r.id, cellsOf(r.cells));
    }
    for (const [rowId, target] of links) {
      const cells = targets.get(target);
      const date = cells && dateOf(seen.fields, cells);
      if (cells && date) add(rowId, { pageId: f.relationPage, rowId: target, title: cellText(cells[seen.fields[0]?.id || "title"]).slice(0, 200), date, task: !!rule, done: isDone(rule, cells) });
    }
  }
  return out;
}

// What the values of the records of `pageId` come from.
export async function contactSources(pageId: string, rowIds?: readonly string[]): Promise<Map<string, ContactSources>> {
  const only = rowIds ? new Set(rowIds) : undefined;
  const out = new Map<string, ContactSources>();
  if (only && !only.size) return out;
  const slot = (rowId: string) => {
    let s = out.get(rowId);
    if (!s) out.set(rowId, (s = { entries: [], linked: [], tasks: [] }));
    return s;
  };
  const ids = only && only.size <= LOOKUP_MAX ? [...only] : null;
  const within = ids ? ` AND row_id IN (${marks(ids.length)})` : "";
  for (const e of await all<{ row_id: string; at: number }>(`SELECT row_id,MAX(at) at FROM record_entries WHERE page_id=? AND kind<>'note' AND at<=?${within} GROUP BY row_id`, pageId, Date.now(), ...(ids ?? [])))
    if (!only || only.has(e.row_id)) slot(e.row_id).entries.push({ at: Number(e.at) });
  const page = await one<Page>("SELECT * FROM pages WHERE id=?", pageId);
  if (page) for (const [rowId, list] of await linkedDated(pageId, await sharedView(page), only)) slot(rowId).linked.push(...list);
  for (const task of await all<{ row_id: string; text: string; due: string | null; checked: number }>(`SELECT row_id,text,due,checked FROM doc_tasks WHERE page_id=? AND row_id<>''${within}`, pageId, ...(ids ?? [])))
    if (!only || only.has(task.row_id)) slot(task.row_id).tasks.push({ text: task.text, due: task.due, checked: !!task.checked });
  return out;
}

// Writes the values into the records (only those that changed); returns
// how many records changed.
export async function refreshRecordContacts(pageId: string, rowIds?: readonly string[], now = Date.now()): Promise<number> {
  const fields = (await fieldsOf(pageId)).filter((f) => isContactType(f.type));
  if (!fields.length) return 0;
  const sources = await contactSources(pageId, rowIds);
  type Stored = { id: string; cells: string; version: number };
  const rows = rowIds
    ? (await Promise.all(rowIds.map((rid) => one<Stored>("SELECT id,cells,version FROM rows WHERE id=? AND page_id=?", rid, pageId)))).filter((r): r is Stored => !!r)
    : await all<Stored>("SELECT id,cells,version FROM rows WHERE page_id=?", pageId);
  let changed = 0;
  for (const row of rows) {
    const cells = cellsOf(row.cells);
    const s = sources.get(row.id) ?? { entries: [], linked: [], tasks: [] };
    const values = { last_contact: lastContact(s, now), next_step: nextStep(s, now)?.date ?? null };
    const next = { ...cells };
    let dirty = false;
    for (const f of fields) {
      if (!isContactType(f.type)) continue;
      const value = values[f.type];
      if ((cells[f.id] ?? null) === value) continue;
      if (value) next[f.id] = value;
      else delete next[f.id];
      dirty = true;
    }
    if (!dirty) continue;
    // Only over the version read: a write in between wins, the next round
    // catches up.
    const done = await run("UPDATE rows SET cells=?,version=version+1 WHERE id=? AND version=?", JSON.stringify(next), row.id, row.version);
    if (done.changes) changed++;
  }
  return changed;
}

// The databases with a contact property that records of `pageId` link to.
async function contactDatabasesLinkedFrom(fields: Field[]) {
  const targets = new Set<string>();
  for (const f of fields) if (f.type === "relation" && f.relationPage) targets.add(f.relationPage);
  const out: string[] = [];
  for (const target of targets) if ((await fieldsOf(target)).some((f) => isContactType(f.type))) out.push(target);
  return out;
}

// A record changed or was created: the records it linked before and links
// now get their values again (an appointment or task moved, done, removed).
export async function contactLinksChanged(pageId: string, fields: Field[], before: Cells | null, after: Cells) {
  try {
    const targets = await contactDatabasesLinkedFrom(fields);
    for (const target of targets) {
      const ids = new Set<string>();
      for (const f of fields)
        if (f.type === "relation" && f.relationPage === target) for (const id of [...idsOf(before?.[f.id]), ...idsOf(after[f.id])]) ids.add(id);
      if (ids.size) await refreshRecordContacts(target, [...ids].slice(0, 200));
    }
  } catch (error) {
    // Never fails the write that caused it; the next round catches up.
    console.error("Contact values not updated", error);
  }
}

export async function contactRowCreated(pageId: string, rowId: string) {
  const row = await one<{ cells: string }>("SELECT cells FROM rows WHERE id=? AND page_id=?", rowId, pageId);
  if (row) await contactLinksChanged(pageId, await fieldsOf(pageId), null, cellsOf(row.cells));
}

// The round: every database with such a property.
export async function processRecordContacts(now = Date.now()) {
  let changed = 0;
  const databases = await all<{ page_id: string }>(
    "SELECT d.page_id FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.deleted_at IS NULL AND (d.fields LIKE '%\"last_contact\"%' OR d.fields LIKE '%\"next_step\"%')",
  );
  for (const { page_id } of databases) {
    try {
      changed += await refreshRecordContacts(page_id, undefined, now);
    } catch (error) {
      console.error("Contact values round failed", error);
    }
  }
  return changed;
}

declare global {
  var flowplanContactTimer: ReturnType<typeof setInterval> | undefined;
}
export function startRecordContactWorker() {
  if (globalThis.flowplanContactTimer) return;
  const tick = () =>
    leaderDuty("record-contacts", async () => {
      // Cluster mode: the leader only (modules/platform/cluster/leader.ts).
      if (await workersPaused()) return;
      await processRecordContacts();
    });
  globalThis.flowplanContactTimer = setInterval(tick, 5 * 60_000);
  globalThis.flowplanContactTimer.unref();
  setTimeout(tick, 40_000).unref();
}
