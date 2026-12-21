// Fills "Letzter Kontakt" and "Nächster Schritt" (CRM, #1440,
// lib/record-contact.ts) into the records of databases that have such a
// property, and gathers what a record's History shows (lib/record-history.ts).
//
// The values are stored in the records' cells like the SLA state
// (lib/sla-server.ts), so filters, sorting, views, exports and the API read
// them as any date; a change moves the record's version, so open tabs load
// it. They are written again:
// - when an entry of the record changes (lib/record-entries.ts),
// - when a record that links others changes or is created (its old and new
//   links, lib/automations.ts rowChanged / rowCreated),
// - when such a property is added (database.update),
// - and every few minutes for all such databases, so tasks in the record's
//   content and the passing of time (an appointment that began) count too.
// The sources are read without the reader's rights: the values are dates
// only; titles of linked records show only in the History, which checks
// the reader's rights (lib/record-history.ts).
import { all, one, run } from "./db";
import { cellText } from "./cell-text";
import { doneRule, isDone } from "./database-settings-schema";
import { databaseSettings } from "./database-settings";
import { leaderDuty } from "./cluster/leader";
import { workersPaused } from "./instance-read-only";
import { validDateValue } from "./date-values";
import { isContactType, lastContact, nextStep, type ContactSources, type LinkedDated } from "./record-contact";
import type { Field } from "./types";

type Cells = Record<string, unknown>;
const parse = <T>(text: string | null | undefined, fallback: T): T => {
  try {
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
};
const fieldsOf = async (pageId: string) => parse<Field[]>((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", pageId))?.fields, []);
const dateOf = (fields: Field[], cells: Cells) => {
  for (const f of fields) if (f.type === "date" && typeof cells[f.id] === "string" && validDateValue(cells[f.id])) return cells[f.id] as string;
  return null;
};
const idsOf = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : typeof value === "string" ? [value] : []);

// Records with a date that link records of `pageId`, by the linked record:
// records whose relation points at this database, and the targets of this
// database's own one-way relations.
export async function linkedDated(pageId: string, only?: ReadonlySet<string>): Promise<Map<string, LinkedDated[]>> {
  const out = new Map<string, LinkedDated[]>();
  const add = (target: string, item: LinkedDated) => {
    if (only && !only.has(target)) return;
    const list = out.get(target) ?? [];
    if (list.length < 500) list.push(item);
    out.set(target, list);
  };
  const sources = await all<{ page_id: string; fields: string }>(
    "SELECT d.page_id,d.fields FROM databases d JOIN pages p ON p.id=d.page_id WHERE p.deleted_at IS NULL AND d.fields LIKE ?",
    `%${pageId}%`,
  );
  for (const source of sources) {
    const fields = parse<Field[]>(source.fields, []);
    const relations = fields.filter((f) => f.type === "relation" && f.relationPage === pageId);
    if (!relations.length || !fields.some((f) => f.type === "date")) continue;
    const rule = doneRule(fields, await databaseSettings(source.page_id));
    for (const row of await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", source.page_id)) {
      const cells = parse<Cells>(row.cells, {});
      const date = dateOf(fields, cells);
      if (!date) continue;
      const item = { pageId: source.page_id, rowId: row.id, title: cellText(cells[fields[0]?.id || "title"]).slice(0, 200), date, task: !!rule, done: isDone(rule, cells) };
      for (const f of relations) for (const target of idsOf(cells[f.id])) if (target !== row.id) add(target, item);
    }
  }
  // One-way relations of this database to records with a date.
  const own = await fieldsOf(pageId);
  for (const f of own) {
    if (f.type !== "relation" || !f.relationPage || f.relationField || f.relationPage === pageId) continue;
    const targetFields = await fieldsOf(f.relationPage);
    if (!targetFields.some((t) => t.type === "date")) continue;
    const rule = doneRule(targetFields, await databaseSettings(f.relationPage));
    const targets = new Map((await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", f.relationPage)).map((r) => [r.id, parse<Cells>(r.cells, {})]));
    for (const row of await all<{ id: string; cells: string }>("SELECT id,cells FROM rows WHERE page_id=?", pageId)) {
      if (only && !only.has(row.id)) continue;
      for (const id of idsOf(parse<Cells>(row.cells, {})[f.id])) {
        const cells = targets.get(id);
        const date = cells && dateOf(targetFields, cells);
        if (cells && date) add(row.id, { pageId: f.relationPage, rowId: id, title: cellText(cells[targetFields[0]?.id || "title"]).slice(0, 200), date, task: !!rule, done: isDone(rule, cells) });
      }
    }
  }
  return out;
}

// What the values of the records of `pageId` come from.
export async function contactSources(pageId: string, rowIds?: readonly string[]): Promise<Map<string, ContactSources>> {
  const only = rowIds ? new Set(rowIds) : undefined;
  const out = new Map<string, ContactSources>();
  const slot = (rowId: string) => {
    let s = out.get(rowId);
    if (!s) out.set(rowId, (s = { entries: [], linked: [], tasks: [] }));
    return s;
  };
  for (const e of await all<{ row_id: string; at: number }>("SELECT row_id,MAX(at) at FROM record_entries WHERE page_id=? AND at<=? GROUP BY row_id", pageId, Date.now()))
    if (!only || only.has(e.row_id)) slot(e.row_id).entries.push({ at: Number(e.at) });
  for (const [rowId, list] of await linkedDated(pageId, only)) slot(rowId).linked.push(...list);
  for (const task of await all<{ row_id: string; text: string; due: string | null; checked: number }>("SELECT row_id,text,due,checked FROM doc_tasks WHERE page_id=? AND row_id<>''", pageId))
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
    const cells = parse<Cells>(row.cells, {});
    const s = sources.get(row.id) ?? { entries: [], linked: [], tasks: [] };
    const values = { last_contact: lastContact(s, now), next_step: nextStep(s, now)?.date ?? null };
    const next = { ...cells };
    let dirty = false;
    for (const f of fields) {
      const value = values[f.type as "last_contact" | "next_step"];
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
  if (row) await contactLinksChanged(pageId, await fieldsOf(pageId), null, parse<Cells>(row.cells, {}));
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

const runtime = globalThis as typeof globalThis & { flowplanContactTimer?: ReturnType<typeof setInterval> };
export function startRecordContactWorker() {
  if (runtime.flowplanContactTimer) return;
  const tick = () =>
    leaderDuty("record-contacts", async () => {
      // Cluster mode: the leader only (lib/cluster/leader.ts).
      if (await workersPaused()) return;
      await processRecordContacts();
    });
  runtime.flowplanContactTimer = setInterval(tick, 5 * 60_000);
  runtime.flowplanContactTimer.unref();
  setTimeout(tick, 40_000).unref();
}
