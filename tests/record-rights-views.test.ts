import { test } from "node:test";
import assert from "node:assert/strict";
import type { Field, View } from "../lib/types";

// Every view with every kind of right: a control that changes a record (or
// the view) is there only for who may do it – the class of #1836 and #1837.
// The server refuses the change anyway; here the interface must not offer it.
const { fieldWritable, recordsWritable, recordWritable, scheduleEdge, scheduleWritable } = await import("../lib/record-rights");
const { makeRow, renderDatabase, DATABASE_ID } = await import("./helpers/render-database");
const today = new Date().toISOString().slice(0, 10);
const SPRINT = "5b0c0c4e-3f6e-4b44-9d43-2c2f1a6a7b11";
const fields: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] },
  { id: "done", name: "Erledigt", type: "checkbox" },
  { id: "day", name: "Tag", type: "date" },
  { id: "end", name: "Bis", type: "date" },
  { id: "after", name: "Nach", type: "relation", relationPage: DATABASE_ID },
  { id: "sprint", name: "Sprint", type: "sprint" },
];
const cells = (title: string) => ({ title, status: "Offen", done: false, day: today, end: today, sprint: SPRINT });
const rows = [makeRow(1, cells("Meiner")), makeRow(2, cells("Fremder"), { role: "viewer" })];
const settings = { sprints: [{ id: SPRINT, name: "Sprint 4", start: today, end: today, state: "active" }] };
const timed = { startField: "day", endField: "end" };
const VIEWS: Record<Exclude<View["type"], "form" | "chart" | "study" | "flowlet">, Record<string, unknown>[]> = {
  table: [{}, { groupBy: "status" }, { groupBy: "status", subgroupBy: "sprint" }],
  board: [{ groupBy: "status" }, { groupBy: "status", subgroupBy: "sprint" }],
  list: [{}, { groupBy: "status" }],
  gallery: [{}, { groupBy: "status" }],
  feed: [{}],
  checklist: [{}, { groupBy: "status" }],
  calendar: ["month", "week"].map((mode) => ({ dateField: "day", endDateField: "end", calendar: { mode, timeZone: "UTC", showWeekends: true } })),
  timeline: [{ ...timed, dateField: "day", endDateField: "end", timeline: { scale: "month", showWeekends: true, dependencyField: "after" } }],
  sprint: [{}],
};
const all = Object.entries(VIEWS).flatMap(([type, options]) => options.map((o, i) => ({ type: type as View["type"], at: `${type} ${i}`, view: { type: type as View["type"], ...o } })));
const draw = (view: Partial<View> & { type: View["type"] }, data = {}, props = {}) => renderDatabase({ fields, rows, view, settings, data, props });
// What a control is called: its label or its title, disabled ones left out.
const controls = (html: string) =>
  [...html.matchAll(/<(button|input|select|textarea)\b([^>]*)>([^<]*)/g)]
    .filter(([, , attrs]) => !/\sdisabled=""|aria-disabled="true"/.test(attrs))
    .map(([, tag, attrs, text]) => /aria-label="([^"]*)"/.exec(attrs)?.[1] || /title="([^"]*)"/.exec(attrs)?.[1] || text || `<${tag}${attrs}>`);
const CHANGES = /verschieben|bearbeiten|hinzufügen|ziehen|entfernen|löschen|erstellen|umbenennen|abhaken|einplanen|Neuer? |Ganztägig/i;

test("the matrix has every control it looks for, for someone who may change everything", async () => {
  const seen = new Map<string, string[]>();
  for (const { at, view } of all) seen.set(at, controls(await draw(view)).filter((c) => CHANGES.test(c)));
  for (const [at, found] of seen) assert.ok(found.some((c) => /Fremder|Meiner|Eintrag|Neu/.test(c)), `${at}: ${found.join(" | ")}`);
});

test("a record this person only reads offers no change in any view", async () => {
  const wrong: string[] = [];
  for (const { at, view } of all)
    for (const c of controls(await draw(view)))
      // The order is the view's, not the record's, where no group comes with
      // it; an arrow from a record is written on the one it points to.
      if (/Fremder/.test(c) && CHANGES.test(c) && !/^Abhängigkeit von/.test(c) && !(/^Eintrag verschieben/.test(c) && !("groupBy" in view))) wrong.push(`${at}: ${c}`);
  assert.deepEqual(wrong, []);
});

test("read-only properties: no moving between their groups, no new record in one, no dates to drag", async () => {
  const wrong: string[] = [];
  for (const { at, view } of all) {
    const html = await draw(view, { readOnlyFields: ["status", "day", "end", "sprint", "done"] });
    for (const c of controls(html)) {
      if (/^Eintrag (in|zu) .* hinzufügen/.test(c)) wrong.push(`${at}: ${c}`);
      if (/^(calendar|timeline|sprint)/.test(at) && CHANGES.test(c) && /Meiner|Fremder|Eintrag|Termin|Ganztägig/.test(c)) wrong.push(`${at}: ${c}`);
    }
  }
  assert.deepEqual(wrong, []);
  // "Neue Aufgabe" at the end of a board's column (two options, "Ohne Gruppe") is one of them.
  const columns = async (readOnlyFields: string[]) => ((await draw({ type: "board", groupBy: "status" }, { readOnlyFields })).match(/class="new-record"/g) || []).length;
  assert.deepEqual([await columns([]), await columns(["status"])], [3, 0]);
});

test("a database open for reading only, or a locked page: nothing that changes it", async () => {
  const wrong: string[] = [];
  for (const { at, view } of all)
    for (const c of controls(await draw(view, { role: "viewer" }, { editable: false }))) if (CHANGES.test(c)) wrong.push(`${at}: ${c}`);
  assert.deepEqual(wrong, []);
});

test("reading mode of an embedded database: records change, the view does not (#1347)", async () => {
  const wrong: string[] = [];
  for (const { at, view } of all)
    for (const c of controls(await draw(view, {}, { viewEditable: false, allowFieldChanges: false })))
      if (/^Eintrag verschieben|^Gruppe .*(ziehen|verschieben)|^Ansicht (hinzufügen|umbenennen|löschen)|Eigenschaft hinzufügen/.test(c)) wrong.push(`${at}: ${c}`);
  assert.deepEqual(wrong, []);
});

test("the rules behind it: records, properties and the edges of a period", () => {
  const mine = { role: undefined, cells: { day: today, end: today } } as never,
    read = { role: "viewer", cells: {} } as never;
  const [, , , day, end] = fields;
  const who = { editable: true, readOnlyFields: ["end"] };
  assert.equal(recordsWritable({ editable: true }, [mine, read]), false, "all or none");
  assert.equal(recordsWritable({ editable: true }, []), false);
  assert.equal(recordWritable({ editable: false }, mine), false);
  assert.equal(fieldWritable({ editable: true }, { id: "x", type: "formula" }), false);
  assert.equal(fieldWritable(who, end), false);
  // Moving writes both dates, an edge only its own.
  assert.deepEqual((["move", "resize-start", "resize-time-end", "clear"] as const).map((o) => scheduleWritable(who, mine, day, end, scheduleEdge(o))), [false, true, false, false]);
  assert.equal(scheduleWritable(who, { cells: { day: today } } as never, day, end), true, "no end that would change");
  assert.equal(scheduleWritable({ editable: true }, read, day, end), false);
});
