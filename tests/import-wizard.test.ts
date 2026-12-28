// The import assistant's own logic (lib/import-wizard.ts): recognising a
// dropped file, reading a ZIP's names from its central directory only,
// what a Markdown ZIP becomes, the search over the sources, the defaults
// and the query of the source import.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ZipFile } from "yazl";
import { storedZip, storedZipParts } from "../lib/stored-zip";
import { parseCsvFile } from "../lib/database-csv";
import {
  IMPORT_SOURCES,
  bundleName,
  defaultImportOptions,
  detectImport,
  isJiraCsv,
  isTrelloJson,
  matchSources,
  pageFormat,
  parentPages,
  readZipEntries,
  sheetInBatches,
  shownOptions,
  sourceQuery,
  trackerSummary,
  zipSource,
  zipSummary,
  type ZipEntryInfo,
} from "../lib/import-wizard";

test("the parent of a new database: pages of the space that are still there", () => {
  const page = (id: string, more = {}) => ({ id, space_id: "s", kind: "document", deleted_at: null, template_draft: 0, ...more });
  const pages = [page("a"), page("trash", { deleted_at: "2027-01-01 00:00:00" }), page("db", { kind: "database" }), page("draft", { template_draft: 1 }), page("other", { space_id: "x" }), page("folder", { kind: "folder" })];
  assert.deepEqual(parentPages(pages, "s").map((p) => p.id), ["a", "folder"]);
});

const enc = new TextEncoder();
const file = (name: string, size = 10) => ({ name, size });
const entries = (...names: string[]): ZipEntryInfo[] => names.map((name) => ({ name, size: 5, dir: name.endsWith("/") }));
const blob = (parts: Uint8Array[]) => new Blob(parts as BlobPart[]);

function yazlZip(files: [string, Buffer][], comment = "") {
  const zip = new ZipFile();
  for (const [name, data] of files) zip.addBuffer(data, name);
  zip.end(comment ? ({ comment } as Parameters<ZipFile["end"]>[0]) : undefined);
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (c: Buffer) => chunks.push(c));
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on("error", reject);
  });
}

test("a single file is recognised by its name, CSV and JSON also by their start", () => {
  const cases: [string, string | null][] = [
    ["deck.apkg", "anki"],
    ["Sammlung.colpkg", "anki"],
    ["Arbeit.affine", "affine"],
    ["Notizen.enex", "evernote"],
    ["Bericht.docx", "word"],
    ["Brief.pages", "word"],
    ["Scan.pdf", "pdf"],
    ["Umsatz.xlsx", "csv"],
    ["Umsatz.numbers", "csv"],
    ["Kunden.csv", "csv"],
    ["Notiz.md", "files"],
    ["Seite.HTML", "files"],
    ["liesmich.txt", "files"],
    ["Skizze.excalidraw", "whiteboard"],
    ["Plan.drawio", "whiteboard"],
    ["foto.jpg", null],
  ];
  for (const [name, source] of cases) assert.equal(detectImport([file(name)])?.source ?? null, source, name);
  const jira = "Summary,Issue key,Issue id,Issue Type,Status\nLogin,ABC-1,1,Bug,Open\n";
  assert.equal(detectImport([file("export.csv")], { head: jira })?.source, "tracker");
  assert.ok(isJiraCsv(jira));
  assert.ok(!isJiraCsv("Name,Summary\n"));
  const trello = JSON.stringify({ name: "Board", lists: [], cards: [] });
  assert.equal(detectImport([file("board.json")], { head: trello })?.source, "tracker");
  assert.ok(isTrelloJson(trello));
  assert.equal(detectImport([file("data.json")], { head: '{"pages":[]}' }), null);
  assert.equal(detectImport([]), null);
});

test("several files: all PDFs, all text pages or all drawings; mixed is not guessed", () => {
  assert.equal(detectImport([file("a.pdf"), file("b.PDF")])?.source, "pdf");
  assert.equal(detectImport([file("a.md"), file("b.html"), file("c.txt")])?.source, "files");
  assert.equal(detectImport([file("a.excalidraw"), file("b.drawio")])?.source, "whiteboard");
  assert.equal(detectImport([file("a.md"), file("b.pdf")]), null);
});

test("a ZIP by its names: Slack, Obsidian, AFFiNE, Confluence, Evernote, Word, Google, PDFs, Notion, Markdown", () => {
  const cases: [string[], string, boolean][] = [
    [["users.json", "channels.json", "allgemein/2024-01-02.json"], "slack", true],
    [["Tresor/.obsidian/app.json", "Tresor/Start.md"], "obsidian", true],
    [["space/doc.snapshot.json"], "affine", true],
    [["entities.xml", "attachments/1/2"], "confluence", true],
    [["index.html", "attachments/1234/bild.png", "Seite_1.html"], "confluence", true],
    [["a.enex", "b.enex"], "evernote", true],
    [["Ordner/Bericht.docx", "Brief.docx"], "word", true],
    [["Takeout/Drive/Doc.docx", "Takeout/Drive/Notiz.html"], "gdocs", true],
    [["Hefte/Mathe.pdf", "Hefte/Physik.pdf"], "pdf", true],
    [[`Start ${"a".repeat(32)}.md`, `Kunden ${"b".repeat(32)}.csv`], "notion-export", true],
    [["Wiki/Start.md", "Wiki/bild.png"], "markdown", true],
    [["Tabelle.csv"], "markdown", true],
    [["collection.anki21", "media"], "anki", true],
    [["readme.bin"], "markdown", false],
  ];
  for (const [names, source, sure] of cases) assert.deepEqual(zipSource(names), { source, sure }, names.join(", "));
  // The system's own files do not count.
  assert.equal(zipSource(["__MACOSX/._a.enex", "a.enex", ".DS_Store"]).source, "evernote");
  // A ZIP not read yet: Markdown, unsure.
  assert.deepEqual(detectImport([file("export.zip")]), { source: "markdown", sure: false });
  assert.equal(detectImport([file("export.zip")], { zip: entries("users.json", "channels.json") })?.source, "slack");
});

test("the names of a ZIP come from its central directory: stored, deflated, with a comment and UTF-8 names", async () => {
  const stored = storedZipParts(
    [
      { name: "Ordner/Erste Seite.md", data: enc.encode("# Hallo") },
      { name: "Ordner/Unter/Übersicht.csv", data: enc.encode("Name\nA\n") },
      { name: "bild.png", data: new Uint8Array(300) },
    ],
    { paths: true },
  );
  const read = await readZipEntries(blob(stored));
  assert.deepEqual(
    read?.map((e) => [e.name, e.size]),
    [
      ["Ordner/Erste Seite.md", 7],
      ["Ordner/Unter/Übersicht.csv", 7],
      ["bild.png", 300],
    ],
  );
  const deflated = await yazlZip(
    [
      ["Wiki/Start.md", Buffer.from("x".repeat(5000))],
      ["Wiki/Plan.drawio", Buffer.from("<mxfile/>")],
    ],
    "ein Kommentar am Ende",
  );
  const named = await readZipEntries(new Blob([new Uint8Array(deflated)]));
  assert.deepEqual(
    named?.map((e) => [e.name, e.size]),
    [
      ["Wiki/Start.md", 5000],
      ["Wiki/Plan.drawio", 9],
    ],
  );
  assert.equal(await readZipEntries(new Blob([enc.encode("kein zip")])), null);
  assert.deepEqual(await readZipEntries(blob([storedZip([])])), []);
});

test("what a Markdown ZIP becomes: pages, databases, whiteboards, files", () => {
  const summary = zipSummary([
    ...entries("Wiki/", "Wiki/Start.md", "Wiki/Team/Ablauf.html", "Wiki/Team/Kunden.csv", "Wiki/Skizze.excalidraw", "Wiki/bild.png", "__MACOSX/Wiki/._Start.md", ".DS_Store"),
  ]);
  assert.deepEqual(summary, { pages: 2, databases: 1, whiteboards: 1, files: 1, bytes: 25, notion: false });
  assert.equal(zipSummary(entries(`Start ${"c".repeat(32)}.md`)).notion, true);
  // Notion: records apart from pages, in a folder named like the
  // database with or without its id (#1719).
  const nid = (c: string) => c.repeat(32);
  for (const folder of ["Projets", `Projets ${nid("b")}`]) {
    const notion = zipSummary(
      entries(`Base ${nid("a")}.html`, `Base/Projets ${nid("b")}.csv`, `Base/Projets ${nid("b")}_all.csv`, `Base/Projets ${nid("b")}.html`, `Base/${folder}/Alpha ${nid("c")}.html`, `Base/${folder}/Alpha/Cahier ${nid("d")}.html`),
    );
    assert.deepEqual([notion.pages, notion.databases, notion.records], [2, 1, 1]);
  }
});

test("the search over the sources: by name, by keywords, every word, without accents", () => {
  const label = (id: string) => ({ csv: "CSV, Excel oder Numbers", files: "Markdown-, Text- oder HTML-Dateien", tracker: "Jira oder Trello" })[id] || id;
  const ids = (query: string) => matchSources(query, label as never).map((s) => s.id);
  assert.equal(ids("").length, IMPORT_SOURCES.length);
  assert.deepEqual(ids("excel"), ["csv"]);
  assert.deepEqual(ids("TRELLO"), ["tracker"]);
  assert.ok(ids("notion").includes("notion") && ids("notion").includes("notion-export"));
  assert.deepEqual(ids("notion api"), ["notion"]);
  assert.deepEqual(ids("kanäle"), ["slack"]);
  assert.deepEqual(ids("kanale"), ["slack"]);
  assert.deepEqual(ids("gibt es nicht"), []);
});

test("defaults: pages, links below, daily notes and templates on, embeds off, PDFs as file pages", () => {
  assert.deepEqual(defaultImportOptions(), { mode: "pages", nestLinked: true, dailyNotes: true, templates: true, embeds: false, pdfAs: "file" });
});

test("the options shown follow the preview; other routes have none", () => {
  const o = defaultImportOptions();
  assert.deepEqual(shownOptions("markdown", null, o), []);
  assert.deepEqual(shownOptions("csv", null, o), []);
  assert.deepEqual(shownOptions("notion", null, o), []);
  assert.deepEqual(shownOptions("affine", { linkedBelow: 2 }, o), ["mode", "nestLinked"]);
  assert.deepEqual(shownOptions("affine", { linkedBelow: 2 }, { ...o, mode: "database" }), ["mode"]);
  assert.deepEqual(shownOptions("obsidian", { dailyNotes: 3, templateNotes: 1, noteEmbeds: 2 }, o), ["mode", "dailyNotes", "templates", "embeds"]);
  assert.deepEqual(shownOptions("pdf", { pdfAs: "file" }, o), ["pdfAs"]);
  assert.deepEqual(shownOptions("goodnotes", {}, o), []);
});

test("the source import's query: preview with dryRun, import with the options and the kept upload", () => {
  const base = { workspaceId: "w", spaceId: "s", name: "Tresor.zip", options: defaultImportOptions() };
  const preview = sourceQuery({ ...base, source: "obsidian", dryRun: true });
  assert.equal(preview.get("source"), "obsidian");
  assert.equal(preview.get("dryRun"), "1");
  assert.equal(preview.get("background"), "1");
  assert.equal(preview.get("pdfAs"), null);
  assert.equal(preview.get("embeds"), null);
  const run = sourceQuery({ ...base, source: "obsidian", dryRun: false, upload: "u1", options: { ...base.options, dailyNotes: false, templates: false, embeds: true, nestLinked: false } });
  assert.equal(run.get("dryRun"), null);
  assert.equal(run.get("upload"), "u1");
  assert.equal(run.get("dailyNotes"), "0");
  assert.equal(run.get("templates"), "0");
  assert.equal(run.get("embeds"), "1");
  assert.equal(run.get("nestLinked"), "0");
  const pdf = sourceQuery({ ...base, name: "a.pdf", source: "pdf", dryRun: true, options: { ...base.options, pdfAs: "notebook", mode: "database" } });
  assert.equal(pdf.get("source"), "auto");
  assert.equal(pdf.get("pdfAs"), "notebook");
  assert.equal(pdf.get("mode"), "pages", "notebooks only come as pages");
  assert.equal(sourceQuery({ ...base, source: "goodnotes", dryRun: true, options: { ...base.options, mode: "database" } }).get("mode"), "pages");
  assert.equal(sourceQuery({ ...base, source: "word", dryRun: true, options: { ...base.options, mode: "database" } }).get("mode"), "database");
});

test("Jira and Trello exports are counted before the import", () => {
  const trello = JSON.stringify({ name: "Board", lists: [{}, {}], cards: [{}, {}, {}], actions: [{ type: "commentCard" }, { type: "updateCard" }] });
  assert.deepEqual(trackerSummary("board.json", trello, parseCsvFile), { kind: "trello", name: "Board", records: 3, lists: 2, comments: 1 });
  const jira = 'Summary,Issue key,Comment,Comment\nA,X-1,"hi",\nB,X-2,"a","b"\n';
  assert.deepEqual(trackerSummary("jira.csv", jira, parseCsvFile), { kind: "jira", name: "jira", records: 2, comments: 3 });
  assert.equal(trackerSummary("kaputt.json", "{", parseCsvFile), null);
});

test("files as pages and CSVs in batches", () => {
  assert.equal(pageFormat("a.md"), "markdown");
  assert.equal(pageFormat("a.htm"), "html");
  assert.equal(pageFormat("a.txt"), "text");
  assert.equal(sheetInBatches(file("a.csv", 1000), 4000), false);
  assert.equal(sheetInBatches(file("a.csv", 1000), 5001), true);
  assert.equal(sheetInBatches(file("a.csv", 30 * 1024 * 1024), null), true);
  assert.equal(sheetInBatches(file("a.xlsx", 30 * 1024 * 1024), 9000), false);
  assert.equal(bundleName("pdf", [file("a.pdf")]), "a.pdf");
  assert.equal(bundleName("pdf", [file("a.pdf"), file("b.pdf")]), "PDFs.zip");
  assert.equal(bundleName("whiteboard", [file("a.excalidraw")]), "Whiteboards.zip");
});
