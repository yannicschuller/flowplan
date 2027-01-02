// Sections of the options of select and multi-select properties (#2144,
// lib/option-sections.ts): what is stored, renames, removed options, type
// changes, filters by a whole section, new records in a filtered view and
// arranging them in the property's settings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Filter, Identity } from "../lib/types";
import { matches } from "../lib/database-filters";
import { cellsFromFilters } from "../lib/filter-cells";
import { filterChipText } from "../lib/database-phone";
import { colorOptions } from "../lib/option-colors";
import {
  carrySections,
  cleanSections,
  dropOption,
  groupOptions,
  orderBySections,
  placeOption,
  removeSection,
  sectionValue,
  stepOption,
  stepSection,
  withoutSections,
  type OptionSection,
} from "../lib/option-sections";

const sections: OptionSection[] = [
  { id: "todo", name: "To-do", options: ["Neu", "Geplant"] },
  { id: "empty", name: "In Arbeit", options: [] },
  { id: "done", name: "Fertig", options: ["Erledigt"] },
];
const options = ["Neu", "Geplant", "Erledigt", "Frei"];
const status = (extra: Partial<Field> = {}): Field => ({ id: "s", name: "Stand", type: "select", options, optionSections: sections, ...extra });

test("sections are cleaned: unknown and repeated options, names in use, order", () => {
  assert.deepEqual(
    cleanSections(
      [
        { id: "a", name: "  To-do ", options: ["Geplant", "Neu", "Weg", "Neu"] },
        { id: "b", name: "TO-DO", options: ["Erledigt"] },
        { id: "c", name: "   ", options: ["Frei"] },
        { id: "d", name: "Später", options: ["Neu"] },
      ],
      options,
    ),
    [
      { id: "a", name: "To-do", options: ["Neu", "Geplant", "Erledigt"] },
      { id: "d", name: "Später", options: [] },
    ],
  );
  assert.equal(cleanSections(Array.from({ length: 30 }, (_, i) => ({ id: `${i}`, name: `S${i}`, options: [] })), []).length, 20);
  assert.deepEqual(cleanSections(undefined, options), []);
  // `options` in the order shown: section by section, the rest last.
  assert.deepEqual(orderBySections(["Frei", "Erledigt", "Geplant", "Neu"], sections), ["Neu", "Geplant", "Erledigt", "Frei"]);
});

test("stored sections: kept when left out, [] removes them, renames and merges, own options only", () => {
  const stored = [status()];
  const save = (f: Field, renames: { from: string; to: string }[] = []) => {
    const next = [structuredClone(f)];
    colorOptions(next, stored, renames.map((r) => ({ field: "s", ...r })));
    return next[0];
  };
  // An older app sends the property without them, with an option added and moved.
  const old = save(status({ optionSections: undefined, options: ["Frei", "Neuer", "Geplant", "Neu", "Erledigt"] }));
  assert.deepEqual(old.optionSections?.map((s) => s.options), [["Geplant", "Neu"], [], ["Erledigt"]]);
  assert.deepEqual(old.options, ["Geplant", "Neu", "Erledigt", "Frei", "Neuer"]);
  const bare = save(status({ optionSections: [] }));
  assert.equal("optionSections" in bare, false);
  assert.deepEqual(bare.options, options);
  // Renamed: stays; merged into another: that one stays where it is.
  assert.deepEqual(save(status({ optionSections: undefined, options: ["Offen", "Geplant", "Erledigt", "Frei"] }), [{ from: "Neu", to: "Offen" }]).optionSections![0].options, ["Offen", "Geplant"]);
  const merged = save(status({ optionSections: undefined, options: ["Geplant", "Erledigt", "Frei"] }), [{ from: "Neu", to: "Frei" }]);
  assert.deepEqual(merged.optionSections!.map((s) => s.options), [["Geplant"], [], ["Erledigt"]]);
  assert.deepEqual(carrySections(sections, [{ from: "Neu", to: "Erledigt" }], options)![2].options, ["Erledigt"]);
  // Removed options leave their section.
  assert.deepEqual(save(status({ options: ["Geplant", "Frei"] })).optionSections!.map((s) => s.options), [["Geplant"], [], []]);
  // Another type with options keeps them; text and the workspace's tags have none.
  assert.equal(save(status({ type: "multiselect", optionSections: undefined })).optionSections?.length, 3);
  assert.equal(save(status({ type: "text" })).optionSections, undefined);
  assert.equal(save(status({ type: "multiselect", tagOptions: true })).optionSections, undefined);
  assert.equal(withoutSections([status()])[0].optionSections, undefined);
});

test("shown by section: without the empty ones, the rest last", () => {
  const names = (found?: string[]) => groupOptions(status(), found)?.map((g) => [g.section?.name ?? null, g.options]);
  assert.deepEqual(names(), [["To-do", ["Neu", "Geplant"]], ["Fertig", ["Erledigt"]], [null, ["Frei"]]]);
  assert.deepEqual(names(["Erledigt"]), [["Fertig", ["Erledigt"]]]);
  assert.equal(groupOptions(status({ optionSections: undefined })), null);
});

const todo = sectionValue("todo");
const filter = (f: Partial<Filter>): Filter => ({ field: "s", op: "eq", value: "", ...f });

test("a filter by a section: also options it gets later; a removed one like a deleted option", () => {
  const hit = (f: Partial<Filter>, value: unknown, field = status()) => matches({ s: value }, filter(f), field);
  assert.ok(hit({ value: todo }, "Neu") && !hit({ value: todo }, "Erledigt") && !hit({ value: todo }, ""));
  assert.ok(!hit({ op: "neq", value: todo }, "Neu") && hit({ op: "neq", value: todo }, "Erledigt") && hit({ op: "neq", value: todo }, ""));
  assert.ok(hit({ op: "any_of", values: [todo, "Frei"] }, "Frei") && hit({ op: "any_of", values: [todo] }, "Geplant"));
  assert.ok(!hit({ op: "none_of", values: [todo] }, "Geplant"));
  const more = status({ optionSections: [{ ...sections[0], options: [...sections[0].options, "Frei"] }] });
  assert.ok(hit({ value: todo }, "Frei", more));
  const many = status({ type: "multiselect" });
  assert.ok(hit({ op: "all_of", values: [todo, "Frei"] }, ["Neu", "Frei"], many) && !hit({ op: "all_of", values: [todo, "Frei"] }, ["Frei"], many));
  for (const value of [sectionValue("gone"), sectionValue("empty")]) {
    assert.ok(!hit({ value }, "Neu") && hit({ op: "neq", value }, "Neu"));
  }
});

test("a new record in a view filtered by a section gets its only option, never the section", () => {
  const prefill = (f: Partial<Filter>, field = status()) => cellsFromFilters([field], { filters: [filter(f)] } as never);
  assert.deepEqual(prefill({ value: todo }), {});
  assert.deepEqual(prefill({ value: sectionValue("gone") }), {});
  assert.deepEqual(prefill({ value: sectionValue("done") }), { s: "Erledigt" });
  assert.deepEqual(prefill({ op: "any_of", values: [todo] }), {});
  assert.deepEqual(prefill({ op: "all_of", values: [todo] }, status({ type: "multiselect" })), {});
});

test("a filter's words name the section", () => {
  const de = (a: string) => a;
  const text = (value: string) => filterChipText({ field: "s", condition: { ...filter({ value }), kind: "condition" } } as never, [status()], de);
  assert.match(text(todo), /To-do/);
  assert.match(text(sectionValue("gone")), /gelöschter Abschnitt/);
});

test("arranging: options between sections by drag, step and menu; sections moved and removed", () => {
  const state = { options, sections };
  const shape = (s: { options: string[]; sections: OptionSection[] } | null) => s && [s.options, s.sections.map((x) => x.options)];
  assert.deepEqual(shape(dropOption(state, "Frei", "Geplant", "before")), [["Neu", "Frei", "Geplant", "Erledigt"], [["Neu", "Frei", "Geplant"], [], ["Erledigt"]]]);
  assert.deepEqual(shape(placeOption(state, "Neu", "empty")), [["Geplant", "Neu", "Erledigt", "Frei"], [["Geplant"], ["Neu"], ["Erledigt"]]]);
  assert.deepEqual(shape(placeOption(state, "Neu", null)), [["Geplant", "Erledigt", "Frei", "Neu"], [["Geplant"], [], ["Erledigt"]]]);
  // A step past the end goes into the next section, also an empty one.
  assert.deepEqual(shape(stepOption(state, "Geplant", 1)), [["Neu", "Geplant", "Erledigt", "Frei"], [["Neu"], ["Geplant"], ["Erledigt"]]]);
  assert.deepEqual(shape(stepOption(state, "Frei", -1)), [["Neu", "Geplant", "Erledigt", "Frei"], [["Neu", "Geplant"], [], ["Erledigt", "Frei"]]]);
  assert.equal(stepOption(state, "Neu", -1), null);
  assert.equal(stepOption(state, "Frei", 1), null);
  assert.deepEqual(shape(stepSection(state, "done", -1)), [options, [["Neu", "Geplant"], ["Erledigt"], []]]);
  assert.deepEqual(stepSection(state, "done", -1)!.sections.map((s) => s.id), ["todo", "done", "empty"]);
  assert.equal(stepSection(state, "todo", -1), null);
  assert.deepEqual(shape(removeSection(state, "todo")), [["Erledigt", "Neu", "Geplant", "Frei"], [[], ["Erledigt"]]]);
});

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-option-sections-"));
const { id, run, one } = await import("../lib/db");
const { command, database, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { transferRows } = await import("../lib/row-transfer");

test("the server keeps them: a change of the schema, a duplicated and a copied property", async () => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
  const ana: Identity = { id: uid, name: "Ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const wid = await createWorkspace(uid, "Sections");
  const space = (await bootstrap(ana, wid)).spaces[0].id;
  const act = (body: Record<string, unknown>) => command(ana, body) as Promise<Record<string, unknown>>;
  const make = async (title: string, fields: Field[]) => {
    const pageId = (await act({ action: "page.create", workspaceId: wid, spaceId: space, title, kind: "database" })).id as string;
    const d = await database(pageId);
    await act({ action: "database.update", pageId, version: d.version, fields: [d.fields[0], ...fields], views: d.views });
    return pageId;
  };
  const own = async (pageId: string) => (await database(pageId)).fields[1];
  const from = await make("Quelle", [status()]);
  assert.deepEqual((await own(from)).optionSections, sections);
  // Too many, or a name too long: refused.
  const d = await database(from);
  await assert.rejects(act({ action: "database.update", pageId: from, version: d.version, fields: [d.fields[0], status({ optionSections: Array.from({ length: 21 }, (_, i) => ({ id: `${i}`, name: `S${i}`, options: [] })) })], views: d.views }));

  const copy = (await act({ action: "page.duplicate", pageId: from })).id as string;
  assert.deepEqual((await own(copy)).optionSections?.map((s) => [s.name, s.options]), sections.map((s) => [s.name, s.options]));

  // Records copied to a database with a section of the same name: an
  // option added there goes into it.
  const to = await make("Ziel", [status({ id: "x", options: ["Alt"], optionSections: [{ id: "t2", name: "to-do", options: [] }] })]);
  await act({ action: "row.create", pageId: from, cells: { s: "Neu" } });
  const row = (await one<{ id: string }>("SELECT id FROM rows WHERE page_id=?", from))!;
  await transferRows(ana, from, { targetPageId: to, mode: "copy", rowIds: [row.id] });
  const target = await own(to);
  assert.deepEqual(target.options, ["Neu", "Alt"]);
  assert.deepEqual(target.optionSections, [{ id: "t2", name: "to-do", options: ["Neu"] }]);
});
