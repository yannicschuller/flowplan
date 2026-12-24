import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { z } from "zod";
import { rankCommands, slashSections, rememberSlashCommand, readSlashRecents, SUB_PAGE_KEYWORDS, type SlashCommand } from "../modules/editor-kit/slash-commands";

const commands = [
  { name: "Text", description: "Einfach losschreiben", keywords: ["p"] },
  { name: "Überschrift 1", description: "Große Überschrift", keywords: ["h1"] },
  { name: "Überschrift 2", description: "Mittlere Überschrift", keywords: ["h2"] },
  { name: "Aufgabenliste", description: "Schritt für Schritt abhaken", keywords: ["todo"] },
  { name: "Tabelle", description: "Zeilen und Spalten", keywords: ["table"] },
  { name: "Zwei Spalten", description: "Inhalte nebeneinander", keywords: ["columns"] },
];
const names = (query: string) => rankCommands(commands, query).map((c) => c.name);

test("aliases, names and descriptions find blocks, best match first", () => {
  assert.equal(names("h2")[0], "Überschrift 2");
  assert.equal(names("todo")[0], "Aufgabenliste");
  assert.equal(names("tab")[0], "Tabelle");
  assert.equal(names("ueberschrift 1")[0], "Überschrift 1");
  assert.equal(names("überschrift")[0], "Überschrift 1");
  assert.deepEqual(names("spalten"), ["Zwei Spalten", "Tabelle"]);
  assert.deepEqual(names(""), commands.map((c) => c.name));
  assert.deepEqual(names("oder"), []);
});

const grouped: SlashCommand[] = [
  { id: "ai", group: "ai", name: "KI-Assistent", description: "Text schreiben lassen", keywords: ["ai"] },
  { id: "text", group: "basic", name: "Text", description: "Einfach losschreiben", keywords: ["p"] },
  { id: "h2", group: "basic", name: "Überschrift 2", description: "Mittlere Überschrift", keywords: ["h2"] },
  { id: "todo", group: "basic", name: "Aufgabenliste", description: "Schritt für Schritt abhaken", keywords: ["todo"] },
  {
    id: "callout",
    group: "basic",
    name: "Callout",
    description: "Hervorgehobener Kasten",
    keywords: ["callout", "hinweis"],
    children: [
      { id: "callout-note", group: "basic", name: "Hinweis", description: "Nützliche Information", keywords: ["note", "hinweis"] },
      { id: "callout-warning", group: "basic", name: "Warnung", description: "Braucht Aufmerksamkeit", keywords: ["warning", "warnung"] },
    ],
  },
  { id: "table", group: "basic", name: "Tabelle", description: "Zeilen und Spalten", keywords: ["table"] },
  { id: "synced", name: "Synchronisierter Block", description: "Gleich auf mehreren Seiten", keywords: ["sync"] },
];
const commandIdsByGroup = (sections: ReturnType<typeof slashSections<SlashCommand>>) =>
  sections.map((s) => [s.group, s.items.map((i) => i.id)]);

test("without a query the menu shows recents, then the groups in order; second levels stay folded", () => {
  assert.deepEqual(commandIdsByGroup(slashSections(grouped, "")), [
    ["ai", ["ai"]],
    ["basic", ["text", "h2", "todo", "callout", "table"]],
    ["advanced", ["synced"]],
  ]);
  // Recents first, unknown ids skipped, second-level entries allowed.
  assert.deepEqual(commandIdsByGroup(slashSections(grouped, "", ["callout-warning", "gone", "h2"]))[0], [
    "recent",
    ["callout-warning", "h2"],
  ]);
});

test("/database, /table, /board, /kanban and /calendar find the new database; /db stays the linked one", () => {
  const source = readFileSync("modules/screens/ui/editor.tsx", "utf8");
  // The entries as they stand in modules/screens/ui/editor.tsx, in its order.
  const kind = (id: string) => {
    const row = source.match(new RegExp(`\\["${id}", t\\("([^"]+)", "([^"]+)"\\), t\\([^)]*\\), (\\[[^\\]]*\\])`)) ?? [];
    assert.equal(row.length, 4, id);
    return { de: row[1], en: row[2], keywords: z.array(z.string()).parse(JSON.parse(row[3])) };
  };
  const menu = (de: boolean): SlashCommand[] => [
    { id: "table", group: "basic", name: de ? "Tabelle" : "Table", description: "", keywords: ["table"] },
    {
      id: "database",
      group: "database",
      name: de ? "Datenbank" : "Database",
      description: "",
      keywords: ["datenbank", "database"],
      children: ["table", "board", "calendar"].map((id) => ({ id: `database-${id}`, group: "database" as const, name: kind(id)[de ? "de" : "en"], description: "", keywords: kind(id).keywords })),
    },
    { id: "whiteboard", group: "media", name: "Whiteboard", description: "", keywords: ["board", "canvas"] },
    { id: "linked-database", group: "database", name: de ? "Verknüpfte Datenbank" : "Linked database", description: "", keywords: ["datenbank", "db", "database", "linked"] },
  ];
  for (const de of [true, false]) {
    const found = (query: string) => rankCommands(slashSections(menu(de), query).flatMap((s) => s.items), "").map((c) => c.id);
    assert.equal(found("database")[0], "database");
    assert.equal(found("datenbank")[0], "database");
    assert.equal(found("board")[0], "database-board");
    assert.equal(found("kanban")[0], "database-board");
    assert.equal(found("calendar")[0], "database-calendar");
    assert.equal(found("kalender")[0], "database-calendar");
    assert.equal(found("db")[0], "linked-database");
    assert.deepEqual(found("table").slice(0, 2), ["table", "database-table"], "the simple table first");
  }
});

test("the blocks of a group follow Notion's order, not the order they were registered in", () => {
  const registered: SlashCommand[] = [
    { id: "divider", group: "basic", name: "Trennlinie", description: "", keywords: [] },
    { id: "quote", group: "basic", name: "Zitat", description: "", keywords: [] },
    { id: "plugin", group: "basic", name: "Eigener Block", description: "", keywords: [] },
    { id: "h1", group: "basic", name: "Überschrift 1", description: "", keywords: [] },
    { id: "text", group: "basic", name: "Text", description: "", keywords: [] },
  ];
  assert.deepEqual(commandIdsByGroup(slashSections(registered, "")), [["basic", ["text", "h1", "quote", "divider", "plugin"]]]);
});

test("a query gives one flat list of the matches, the best first; matches of the name hide those of keywords and descriptions", () => {
  assert.deepEqual(commandIdsByGroup(slashSections(grouped, "warn")), [["filtered", ["callout-warning"]]]);
  assert.deepEqual(commandIdsByGroup(slashSections(grouped, "h2", ["todo"])), [["filtered", ["h2"]]]);
  // The entry of that name comes before the one with the word as an alias.
  assert.deepEqual(commandIdsByGroup(slashSections(grouped, "hinweis")), [["filtered", ["callout-note", "callout"]]]);
  // Only the description knows "schreiben": then it counts.
  assert.deepEqual(commandIdsByGroup(slashSections(grouped, "schreiben")), [["filtered", ["ai", "text"]]]);
  // "/head" finds headings, not the block whose description says "headings".
  const headings: SlashCommand[] = [
    { id: "toc", group: "advanced", name: "Inhaltsverzeichnis", description: "Die Überschriften dieser Seite", keywords: ["toc", "headings"] },
    { id: "h1", group: "basic", name: "Heading 1", description: "", keywords: ["h1"] },
    { id: "h2", group: "basic", name: "Heading 2", description: "", keywords: ["h2"] },
  ];
  assert.deepEqual(commandIdsByGroup(slashSections(headings, "head")), [["filtered", ["h1", "h2"]]]);
  assert.deepEqual(slashSections(grouped, "nothing"), []);
});

test("recently used blocks are kept, newest first, at most five; without storage nothing breaks", () => {
  // No localStorage in Node: reading gives nothing and remembering still returns the list.
  assert.deepEqual(readSlashRecents(), []);
  let recents = rememberSlashCommand("h2", []);
  for (const id of ["todo", "table", "h2", "text", "callout-note", "synced"]) recents = rememberSlashCommand(id, recents);
  assert.deepEqual(recents, ["synced", "callout-note", "text", "h2", "table"]);
});

test("/page, /newpage, /subpage, /seite, /unterseite and /neue seite find the new sub-page first (#444)", () => {
  // The neighbours that share words with it, as in modules/screens/ui/editor.tsx.
  const menu = (de: boolean): SlashCommand[] => [
    { id: "subpage", group: "basic", name: de ? "Seite" : "Page", description: de ? "Neue Unterseite erstellen und hier verlinken" : "Create a sub-page and link it here", keywords: SUB_PAGE_KEYWORDS },
    { id: "mention", group: "inline", name: de ? "Seite, Eintrag oder Person erwähnen" : "Mention a page, record or person", description: "", keywords: ["mention", "link", "@", "seite", "person", "eintrag", "record"] },
    { id: "page-break", group: "advanced", name: de ? "Seitenumbruch" : "Page break", description: "", keywords: ["seitenumbruch", "pagebreak", "page break", "umbruch", "newpage", "break", "drucken", "print", "pdf"] },
  ];
  for (const de of [true, false])
    for (const query of ["page", "newpage", "subpage", "seite", "unterseite", "neue seite", "Neue Seite", "sub-page"])
      assert.equal(rankCommands(menu(de), query)[0].id, "subpage", `${de ? "de" : "en"} /${query}`);
  // Page breaks are still found by their own words.
  assert.equal(rankCommands(menu(true), "seitenumbruch")[0].id, "page-break");
  assert.equal(rankCommands(menu(false), "pagebreak")[0].id, "page-break");
});

test("an exact name comes before an alias, an alias before a beginning (#1587)", () => {
  const menu: SlashCommand[] = [
    { id: "citation", group: "advanced", name: "Literaturzitat", description: "", keywords: ["zitat", "cite", "citation"] },
    { id: "quote", group: "basic", name: "Zitat", description: "", keywords: ["quote", ">"] },
    { id: "embed-page", group: "advanced", name: "Seite einbetten", description: "", keywords: ["einbetten", "embed"] },
    { id: "embed", group: "media", name: "Einbetten", description: "", keywords: ["iframe"] },
    { id: "embedded-thing", group: "media", name: "Embedded", description: "", keywords: [] },
  ];
  const first = (query: string) => slashSections(menu, query)[0].items[0].id;
  assert.equal(first("Zitat"), "quote");
  assert.equal(first("einbetten"), "embed");
  assert.equal(first("citation"), "citation");
  assert.equal(first("embed"), "embed-page");
  assert.deepEqual(rankCommands(menu, "zit").map((c) => c.id), ["quote", "citation"]);
});

test("the editor lists the quote before the citation: languages with one word for both insert the quote (#1587)", () => {
  const source = readFileSync("modules/screens/ui/editor.tsx", "utf8");
  assert.ok(source.indexOf('id: "quote",') > 0);
  assert.ok(source.indexOf('id: "quote",') < source.indexOf('id: "citation",'));
});
