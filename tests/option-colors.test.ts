// Colours of select and multi-select options (#242): what is stored, how
// new options get theirs, renames, imports and the API.
import { test } from "node:test";
import type { OptionRename } from "../modules/databases/option-renames";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../modules/shared/types";
import { AUTO_COLORS, autoColors, carryColors, choiceChipClass, colorOptions, columnTint, fillOptionColors, newOptionColor, nextColor, placeColor, withOptionColors } from "../modules/database-model/option-colors";
import { databaseSetup } from "../modules/database-model/database-setup";
import { catalogFor } from "../modules/templates/template-catalogs";
import { notionOptionColors } from "../modules/import-export/importers/notion-html";
import { addImportedOptions } from "../modules/databases/database-operations";
import { createdResult } from "./helpers/created-result";
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

const status = (extra: Partial<Field> = {}): Field => ({ id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt"], ...extra });

test("existing options keep their look, new ones get the next colour in turn", () => {
  // An existing database without colours: nothing changes.
  const [same] = colorOptions([status()], [status()]);
  assert.equal(same.optionColors, undefined);
  // Two options added: colours in turn, by their place in the list.
  const [grown] = colorOptions([status({ options: ["Offen", "In Arbeit", "Erledigt", "Wartet", "Archiv"] })], [status()]);
  // (Their places' colours stand for fixed words: the next ones that do not.)
  assert.deepEqual(grown.optionColors, { Wartet: "orange", Archiv: "purple" });
  // After a coloured option the next one follows its colour.
  const [after] = colorOptions(
    [status({ options: ["Offen", "Neu"], optionColors: { Offen: "purple" } })],
    [status({ options: ["Offen"], optionColors: { Offen: "purple" } })],
  );
  assert.deepEqual(after.optionColors, { Offen: "purple", Neu: nextColor("purple", 1) });
  assert.equal(nextColor("purple", 1), "pink");
  // A new property: every option coloured; the fixed words keep the
  // colour tables always gave them (#868), the others go in turn and skip
  // the colours already taken – never blue twice – and, while others are
  // free, the colours of the fixed words (green, blue, red, yellow).
  const [created] = colorOptions([status()]);
  assert.deepEqual(created.optionColors, { Offen: "orange", "In Arbeit": "blue", Erledigt: "green" });
  const [phases] = colorOptions([status({ options: ["Idee", "Review", "Done", "Später", "High", "Archiv"] })]);
  assert.deepEqual(phases.optionColors, { Idee: "orange", Review: "purple", Done: "green", Später: "pink", High: "red", Archiv: "teal" });
  // Mixed: a stored colour and a fixed word's (uncoloured, known) both count as taken.
  const [mixed] = colorOptions(
    [status({ options: ["Offen", "Erledigt", "Neu"], optionColors: { Offen: "blue" } })],
    [status({ options: ["Offen", "Erledigt"], optionColors: { Offen: "blue" } })],
  );
  assert.deepEqual(mixed.optionColors, { Offen: "blue", Neu: "orange" });
  // The fixed words' colours once the others are taken; more options than
  // colours: the round goes on (nextColor).
  const many = Array.from({ length: AUTO_COLORS.length + 2 }, (_, i) => `Option ${i + 1}`);
  const [full] = colorOptions([status({ options: many })]);
  assert.deepEqual(Object.values(full.optionColors!), ["orange", "purple", "pink", "teal", "blue", "green", "red", "yellow", "orange", "purple"]);
  // Deterministic: the same property, the same colours.
  assert.deepEqual(colorOptions([status()])[0].optionColors, created.optionColors);
  assert.deepEqual(autoColors(["a", "b"]), { a: "blue", b: "green" });
  assert.equal(AUTO_COLORS.includes("gray"), false);
});

test("stored colours: kept when left out, cleared with {}, pruned, renamed along", () => {
  const stored = status({ optionColors: { Offen: "red", Erledigt: "green" } });
  // An API client that does not know colours keeps them.
  assert.deepEqual(colorOptions([status()], [stored])[0].optionColors, { Offen: "red", Erledigt: "green" });
  // {} clears them (the key goes).
  assert.equal("optionColors" in colorOptions([status({ optionColors: {} })], [stored])[0], false);
  // A removed option's colour goes.
  assert.deepEqual(colorOptions([status({ options: ["Offen", "In Arbeit"] })], [stored])[0].optionColors, { Offen: "red" });
  // optionRenames: the colour goes along; an uncoloured renamed option stays uncoloured.
  const renamed = colorOptions(
    [status({ options: ["Neu", "Läuft", "Erledigt"] })],
    [stored],
    [
      { field: "status", from: "Offen", to: "Neu" },
      { field: "status", from: "In Arbeit", to: "Läuft" },
    ],
  )[0];
  assert.deepEqual(renamed.optionColors, { Neu: "red", Erledigt: "green" });
  // Typing in the options text carries the colour too.
  assert.deepEqual(carryColors({ Offen: "red" }, [{ from: "Offen", to: "Offe" }]), { Offen: "red", Offe: "red" });
  // Tag-backed properties and other types carry none.
  const tags = colorOptions([{ id: "t", name: "Tags", type: "multiselect", tagOptions: true, options: ["a"], optionColors: { a: "red" } }])[0];
  assert.equal(tags.optionColors, undefined);
  const text = colorOptions([{ id: "t", name: "T", type: "text", optionColors: { a: "red" } }], [stored])[0];
  assert.equal(text.optionColors, undefined);
});

test("new options: the fixed words first, then the colour after the previous one (#868)", () => {
  assert.equal(newOptionColor("Erledigt", "purple", 5), "green");
  assert.equal(newOptionColor("In progress", undefined, 0), "blue");
  assert.equal(newOptionColor("Hoch", undefined, 0), "red");
  assert.equal(newOptionColor("Medium", undefined, 0), "yellow");
  assert.equal(newOptionColor("Neu", "purple", 5), "pink");
  assert.equal(newOptionColor("Neu", undefined, 2), "orange");
  assert.equal(newOptionColor("Neu", undefined, 2, new Set(["orange", "purple", "pink", "teal"])), "red");
  // The colour an option had on the timeline before (its place), the fixed words as in tables.
  assert.equal(placeColor("Offen", 0), "orange");
  assert.equal(placeColor("Neu", 5), "purple");
  assert.equal(placeColor("Neu", 5, new Set(["purple"])), "pink");
  assert.equal(placeColor("Done", 3), "green");
});

test("options from before get the colour of their place, once; tags and coloured options stay", () => {
  const fields: Field[] = [
    { id: "title", name: "Name", type: "text" },
    status({ options: ["Offen", "In Arbeit", "Erledigt", "Wartet"], optionColors: { Wartet: "teal" } }),
    { id: "tags", name: "Tags", type: "multiselect", tagOptions: true, options: ["a", "b"] },
    { id: "multi", name: "Bereich", type: "multiselect", options: ["Web", "App", "Hoch"] },
    { id: "empty", name: "Leer", type: "select", options: [] },
  ];
  assert.equal(fillOptionColors(fields), true);
  // Offen's place (blue) is In Arbeit's colour: the next free one no fixed word stands for.
  assert.deepEqual(fields[1].optionColors, { Offen: "orange", "In Arbeit": "blue", Erledigt: "green", Wartet: "teal" });
  assert.equal(fields[2].optionColors, undefined);
  assert.deepEqual(fields[3].optionColors, { Web: "orange", App: "purple", Hoch: "red" });
  assert.equal(fields[4].optionColors, undefined);
  // Nothing left to do: unchanged.
  assert.equal(fillOptionColors(fields), false);
  // A copy for storing; the original stays.
  const old = [status()];
  assert.deepEqual(withOptionColors(old)[0].optionColors, { Offen: "orange", "In Arbeit": "blue", Erledigt: "green" });
  // A stored colour and a fixed word's together.
  const mixed: Field[] = [status({ options: ["A", "Done", "B", "C"], optionColors: { A: "red" } })];
  fillOptionColors(mixed);
  assert.deepEqual(mixed[0].optionColors, { A: "red", Done: "green", B: "orange", C: "purple" });
  assert.equal(old[0].optionColors, undefined);
});

test("new databases and the templates' databases come with colours (#868)", () => {
  const tr = (de: string) => de;
  for (const kind of ["tasks", "documents", "contacts", "flashcards", "empty"] as const)
    for (const f of databaseSetup(kind, tr).fields)
      if ((f.type === "select" || f.type === "multiselect") && !f.tagOptions)
        for (const o of f.options || []) assert.ok(f.optionColors?.[o], `${kind}: ${f.name} – ${o}`);
  const status = databaseSetup("tasks", tr).fields.find((f) => f.name === "Status")!;
  assert.deepEqual(status.optionColors, { "Nicht begonnen": "orange", "In Arbeit": "blue", Erledigt: "green" });
  // No colour twice in a property of the built-in kinds and templates (fewer options than colours).
  const distinct = (f: Field, where: string) => {
    const colors = (f.options || []).map((o) => f.optionColors?.[o]);
    if (colors.length <= AUTO_COLORS.length) assert.equal(new Set(colors).size, colors.length, `${where}: ${f.name} ${JSON.stringify(f.optionColors)}`);
  };
  for (const kind of ["tasks", "documents", "contacts", "flashcards", "empty"] as const) databaseSetup(kind, tr).fields.forEach((f) => distinct(f, kind));
  for (const locale of ["de", "en"] as const)
    for (const [key, t] of Object.entries(catalogFor(locale)))
      for (const f of t.fields || [])
        if ((f.type === "select" || f.type === "multiselect") && !f.tagOptions)
          for (const o of f.options || []) assert.ok(f.optionColors?.[o], `${locale} ${key}: ${f.name} – ${o}`);
});

test("chip classes: own colour, tag colour, otherwise the earlier look", () => {
  assert.equal(choiceChipClass(status({ optionColors: { Offen: "teal" } }), "Offen"), "tag tag-choice tag-colored opt-teal");
  assert.equal(choiceChipClass(status(), "Erledigt"), "tag tag-choice tag-green");
  assert.equal(choiceChipClass(status(), "Offen"), "tag tag-choice tag-gray");
  assert.equal(choiceChipClass({ type: "multiselect", tagOptions: true }, "x", () => "pink"), "tag tag-choice tag-colored opt-pink");
});

test("imported values that become options get colours", () => {
  const rows = [{ status: "Wartet" }, { status: "offen" }];
  const { fields } = addImportedOptions([status({ optionColors: { Offen: "red" } }), { id: "title", name: "Name", type: "text" }], rows);
  assert.deepEqual(fields[0].optionColors, { Offen: "red", Wartet: "orange" });
  assert.equal(rows[1].status, "Offen");
});

test("Notion's HTML: colours of the values in the table and on record pages", () => {
  const table =
    '<table class="collection-content"><thead><tr><th><span class="icon property-icon"><svg></svg></span>Name</th><th>Status</th><th>Tags</th></tr></thead>' +
    '<tbody><tr><td class="cell-title">A</td><td><span class="status-value select-value-color-green"><div class="status-dot"></div>Done</span></td>' +
    '<td><span class="selected-value select-value-color-brown">Kunde</span><span class="selected-value select-value-color-default">Intern</span></td></tr></tbody></table>';
  const record = '<table class="properties"><tbody><tr class="property-row property-row-select"><th>Phase</th><td><span class="selected-value select-value-color-purple">Plan</span></td></tr></tbody></table>';
  const colors = notionOptionColors(`<html><body>${table}</body></html>`);
  notionOptionColors(`<html><body>${record}</body></html>`, colors);
  assert.deepEqual(Object.fromEntries([...colors].map(([k, v]) => [k, Object.fromEntries(v)])), {
    Status: { Done: "green" },
    Tags: { Kunde: "orange", Intern: "gray" },
    Phase: { Plan: "purple" },
  });
});

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-option-colors-"));
const { id, run } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { writeZip } = await import("../modules/import-export/archive");
const { importZip } = await import("../modules/import-export/zip-import");
const { openApiDocument } = await import("../modules/api/openapi");
async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  wid = await createWorkspace(owner.id, "Option colours"),
  boot = await bootstrap(owner, wid);
const act = <Input extends { action: string }>(body: Input): Promise<any> => command(owner, body);

test("database.update stores, colours, renames and checks the colours", async () => {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Farben", kind: "database" })).id;
  type InvalidColorField = Omit<Field, "optionColors"> & { optionColors: { Offen: "brown" } };
  const update = async (fields: (Field | InvalidColorField)[], extra: { optionRenames?: OptionRename[] } = {}) => {
    const d = await database(pageId);
    return act({ action: "database.update", pageId, version: d.version, fields, views: d.views, ...extra });
  };
  const title: Field = { id: "title", name: "Name", type: "text" };
  // Not the default "status" (its options exist): a property of its own.
  const status = (extra: Partial<Field> = {}): Field => ({ id: "phase", name: "Phase", type: "select", options: ["Offen", "In Arbeit", "Erledigt"], ...extra });
  // A new property through the API: every option coloured in turn.
  await update([title, status()]);
  assert.deepEqual((await database(pageId)).fields[1].optionColors, { Offen: "orange", "In Arbeit": "blue", Erledigt: "green" });
  // Colours set; an option added without one gets the next.
  await update([title, status({ options: ["Offen", "In Arbeit", "Erledigt", "Wartet"], optionColors: { Offen: "teal", "In Arbeit": "green", Erledigt: "red" } })]);
  assert.deepEqual((await database(pageId)).fields[1].optionColors, { Offen: "teal", "In Arbeit": "green", Erledigt: "red", Wartet: "orange" });
  // Left out: kept. A rename takes the colour along.
  await update([title, status({ options: ["Neu", "In Arbeit", "Erledigt", "Wartet"] })], { optionRenames: [{ field: "phase", from: "Offen", to: "Neu" }] });
  assert.deepEqual((await database(pageId)).fields[1].optionColors, { Neu: "teal", "In Arbeit": "green", Erledigt: "red", Wartet: "orange" });
  // {} clears them: the options look as before colours existed.
  await update([title, status({ options: ["Neu", "In Arbeit", "Erledigt", "Wartet"], optionColors: {} })]);
  assert.equal((await database(pageId)).fields[1].optionColors, undefined);
  // Unknown colours are refused.
  await assert.rejects(update([title, { ...status(), optionColors: { Offen: "brown" } }]));
  // The API documents them.
  assert.match(JSON.stringify(openApiDocument()), /optionColors/);
});

test("ZIP import: Notion's colours where the export has them, the rest in turn", async () => {
  const csv = "Name,Status,Phase\nA,Done,Eins\nB,Done,Zwei\nC,Open,Eins\nD,Open,Zwei\n";
  const html =
    '<html><body><article class="page sans"><header><h1 class="page-title">Liste</h1></header><table class="collection-content"><thead><tr><th>Name</th><th>Status</th><th>Phase</th></tr></thead>' +
    '<tbody><tr><td>A</td><td><span class="selected-value select-value-color-purple">Done</span></td><td>Eins</td></tr>' +
    '<tr><td>C</td><td><span class="selected-value select-value-color-red">Open</span></td><td>Eins</td></tr></tbody></table></article></body></html>';
  const bytes = await writeZip(new Map([["Liste 1a2b3c4d5e6f70811a2b3c4d5e6f7081.csv", Buffer.from(csv)], ["Liste 1a2b3c4d5e6f70811a2b3c4d5e6f7081.html", Buffer.from(html)]]));
  await importZip(owner, wid, boot.spaces[0].id, bytes);
  const page = (await (await import("../modules/platform/db")).one<{ id: string }>("SELECT id FROM pages WHERE workspace_id=? AND title=? AND kind='database'", wid, "Liste"))!;
  const fields = (await database(page.id)).fields;
  assert.deepEqual(fields.find((f) => f.name === "Status")!.optionColors, { Done: "purple", Open: "red" });
  assert.deepEqual(fields.find((f) => f.name === "Phase")!.optionColors, { Eins: "orange", Zwei: "purple" });
});

test("options created in a cell, on the board, by an import, a survey or the contacts get colours (#868)", async () => {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Neu angelegt", kind: "database" })).id;
  const fields = (await database(pageId)).fields;
  const status = fields.find((f) => f.type === "select" && f.name === "Status")!;
  // A value typed into a cell or a new board column: database.update with the option added.
  await act({ action: "database.update", pageId, version: (await database(pageId)).version, fields: fields.map((f) => (f.id === status.id ? { ...f, options: [...f.options!, "Blockiert"] } : f)), views: (await database(pageId)).views });
  const after = (await database(pageId)).fields.find((f) => f.id === status.id)!;
  // After Erledigt (green) comes red, a fixed word's colour, then orange – Nicht begonnen's – so purple.
  assert.equal(after.optionColors?.Blockiert, "purple");
  assert.equal(new Set(Object.values(after.optionColors!)).size, after.options!.length);
  // rows.import (the API's and MCP's newOptions).
  const imported = await act({ action: "rows.import", pageId, rows: [{ [status.id]: "Wartet auf Kunde" }] });
  assert.deepEqual(imported.newOptions[0].options, ["Wartet auf Kunde"]);
  assert.ok((await database(pageId)).fields.find((f) => f.id === status.id)!.optionColors?.["Wartet auf Kunde"]);
  // A survey's answers.
  const { newQuestion } = await import("../modules/database-model/survey");
  const surveyPage = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Umfrage", kind: "database", databaseKind: "empty" })).id;
  const choice = newQuestion("single", "de");
  choice.title = "Wie oft?";
  choice.options = ["Täglich", "Wöchentlich", "Selten"];
  const saved = await act({
    action: "survey.save",
    pageId: surveyPage,
    version: (await database(surveyPage)).version,
    survey: { enabled: true, items: [choice.question] },
    questions: { [choice.question.id]: { title: choice.title, options: choice.options } },
    form: { submitLabel: "Senden" },
  });
  const question = (await database(surveyPage)).fields.find((f) => f.id === saved.fields[choice.question.field])!;
  assert.deepEqual(question.optionColors, { Täglich: "orange", Wöchentlich: "purple", Selten: "pink" });
  // Categories of imported contacts.
  const { ensureOptions } = await import("../modules/contacts/contacts");
  const { CONTACT_FIELDS } = await import("../modules/database-model/database-setup");
  const contacts = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Kontakte", kind: "database", databaseKind: "contacts" })).id;
  await ensureOptions(contacts, CONTACT_FIELDS.tags, ["Kunde", "Done"]);
  assert.deepEqual((await database(contacts)).fields.find((f) => f.id === CONTACT_FIELDS.tags)!.optionColors, { Kunde: "orange", Done: "green" });
});

test("data step option-colors-163: options from before get their colours once (#868)", async () => {
  const { dataSteps, OPTION_COLORS_STEP } = await import("../modules/api/data-steps");
  const { one } = await import("../modules/platform/db");
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Von früher", kind: "database", databaseKind: "empty" })).id;
  const old: Field[] = [
    { id: "title", name: "Name", type: "text" },
    { id: "phase", name: "Phase", type: "select", options: ["Offen", "In Arbeit", "Erledigt", "Wartet", "Hoch"] },
    { id: "area", name: "Bereich", type: "multiselect", options: ["Web", "App"], optionColors: { App: "teal" } },
    { id: "tags", name: "Tags", type: "multiselect", tagOptions: true, options: ["x"] },
  ];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(old), pageId);
  // Not a list: left alone.
  const broken = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, title: "Kaputt", kind: "database", databaseKind: "empty" })).id;
  await run("UPDATE databases SET fields=? WHERE page_id=?", "{}", broken);
  const version = (await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", pageId))!.version;
  const step = dataSteps().find((s) => s.name === OPTION_COLORS_STEP)!;
  await step.run();
  const fields = (await database(pageId)).fields;
  // "Offen / In Arbeit" not both blue: the places' colours skip the taken ones.
  assert.deepEqual(fields[1].optionColors, { Offen: "orange", "In Arbeit": "blue", Erledigt: "green", Wartet: "purple", Hoch: "red" });
  assert.equal(new Set(Object.values(fields[1].optionColors!)).size, 5);
  assert.deepEqual(fields[2].optionColors, { Web: "orange", App: "teal" });
  assert.equal(fields[3].optionColors, undefined);
  // The version goes up: an older copy on a device is loaded again first.
  assert.equal(Number((await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", pageId))!.version), Number(version) + 1);
  assert.equal((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", broken))!.fields, "{}");
  // Again: nothing changes.
  await step.run();
  assert.equal(Number((await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", pageId))!.version), Number(version) + 1);
  // The bar on the timeline and the chip in the table show the same colour.
  const { barColor } = await import("../modules/databases/timeline-groups");
  assert.equal(barColor(fields[1], { cells: { phase: "Wartet" } }), "purple");
  assert.equal(choiceChipClass(fields[1], "Wartet"), "tag tag-choice tag-colored opt-purple");
  // The bar's safety net (an option without a colour) follows the same rule.
  assert.equal(barColor(old[1], { cells: { phase: "Offen" } }), "orange");
  assert.equal(choiceChipClass(fields[1], "Erledigt"), "tag tag-choice tag-colored opt-green");
});

// #1014: board columns take the light tint of their option's colour;
// columns without one (people, "no value") stay neutral.
test("a board column's tint is its option's colour", () => {
  const status: Field = { id: "s", name: "Status", type: "select", options: ["Geplant", "Erledigt", "Neu"], optionColors: { Geplant: "purple" } };
  assert.equal(columnTint(status, "Geplant"), "purple");
  // The earlier look of the fixed words, grey for the others.
  assert.equal(columnTint(status, "Erledigt"), "green");
  assert.equal(columnTint(status, "Neu"), "gray");
  assert.equal(columnTint(status, null), undefined);
  assert.equal(columnTint({ type: "person" }, "Ben"), undefined);
  assert.equal(columnTint(undefined, "Geplant"), undefined);
  const tags: Field = { id: "t", name: "Tags", type: "multiselect", tagOptions: true };
  assert.equal(columnTint(tags, "Wichtig", () => "red"), "red");
});
