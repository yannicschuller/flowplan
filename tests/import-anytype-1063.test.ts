// Anytype import (#1063): a space export "Any-Block" in its JSON form,
// built here the way anytype-heart writes it (core/converter/pbjson: jsonpb
// of pb.SnapshotWithType, one `<id>.pb.json` per object in objects/,
// types/, relations/, relationsOptions/, templates/, filesObjects/, the
// files in files/). No network.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { JSONType } from "zod";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-anytype-"));
const { all, one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { bootstrap } = await import("../modules/api/api");
const { writeZip } = await import("../modules/import-export/archive");
const { importFromSource, parseImport, detectSource, zipEntries } = await import("../modules/import-export/importers");
const { detectImport, zipSource } = await import("../modules/import-export/import-wizard");
const { englishMessage } = await import("../modules/i18n/i18n-errors");
const { portableMeta } = await import("../modules/documents/page-properties-server");
const { listPageTemplates } = await import("../modules/templates/page-templates");

/* ---------- the fixture: snapshots as anytype-heart exports them ---------- */

type Block = Record<string, JSONType> & { id: string; childrenIds?: string[] };
type Mark = { from: number; to: number; type: string; param?: string };
const restrictions = { read: false, edit: false, remove: false, drag: false, dropOn: false };
const block = (id: string, content: Record<string, JSONType>, childrenIds: string[] = []): Block => ({
  id,
  fields: null,
  restrictions,
  childrenIds,
  backgroundColor: "",
  align: "AlignLeft",
  verticalAlign: "VerticalAlignTop",
  ...content,
});
const text = (id: string, value: string, style = "Paragraph", options: { marks?: Mark[]; checked?: boolean; iconEmoji?: string; children?: string[]; bg?: string; fields?: Record<string, JSONType> } = {}) => ({
  ...block(
    id,
    {
      text: {
        text: value,
        style,
        marks: { marks: (options.marks || []).map((m) => ({ range: { from: m.from, to: m.to }, type: m.type, param: m.param || "" })) },
        checked: options.checked ?? false,
        color: "",
        iconEmoji: options.iconEmoji || "",
        iconImage: "",
      },
    },
    options.children || [],
  ),
  ...(!!options.bg && { backgroundColor: options.bg }),
  ...(!!options.fields && { fields: options.fields }),
});
// An object's blocks: its own block holds the header (title, description,
// featured relations) and the content.
function objectBlocks(objectId: string, content: Block[], top: string[]) {
  return [
    block(objectId, { smartblock: {} }, ["header", ...top]),
    block("header", { layout: { style: "Header" } }, ["title", "description", "featuredRelations"]),
    text("title", "", "Title", { fields: { _detailsKey: ["name", "done"] } }),
    text("description", "", "Description"),
    block("featuredRelations", { featuredRelations: {} }),
    ...content,
  ];
}
const snapshot = (sbType: string, details: Record<string, JSONType>, blocks: Block[] = [], extra: Record<string, JSONType> = {}) =>
  Buffer.from(
    JSON.stringify(
      { sbType, snapshot: { data: { blocks, details, objectTypes: extra.objectTypes ?? [], collections: extra.collections ?? null, relationLinks: [], key: "", originalCreatedTimestamp: "0", fileInfo: null } } },
      null,
      " ",
    ),
  );
const PNG = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
const PDF = Buffer.from("%PDF-1.4\n%fixture\n");
const T = { page: "bafytypepage", note: "bafytypenote", task: "bafytypetask", book: "bafytypebook", person: "bafytypeperson", set: "bafytypeset", coll: "bafytypecoll" };
const R = { status: "bafyrelstatus", tag: "bafyreltag", due: "bafyreldue", done: "bafyreldone", author: "bafyrelauthor", pages: "bafyrelpages", desc: "bafyreldesc" };
const created = 1_790_000_000;

function sampleExport(top = "Anytype.20261211.101010.42/") {
  const files = new Map<string, Buffer>();
  const put = (path: string, data: Buffer) => files.set(top + path, data);
  // Types, relations, options.
  const type = (id: string, name: string, uniqueKey: string, extra: Record<string, JSONType> = {}) =>
    put(`types/${id}.pb.json`, snapshot("STType", { id, name, uniqueKey, recommendedLayout: 0, ...extra }));
  type(T.page, "Page", "ot-page");
  type(T.note, "Note", "ot-note");
  type(T.task, "Task", "ot-task", { iconEmoji: "✅", recommendedRelations: [R.status, R.due, R.done] });
  type(T.book, "Book", "ot-book", { recommendedRelations: [R.author, R.pages] });
  type(T.person, "Person", "ot-human", { iconEmoji: "🧑" });
  type(T.set, "Set", "ot-set");
  type(T.coll, "Collection", "ot-collection");
  const relation = (id: string, relationKey: string, name: string, relationFormat: number, extra: Record<string, JSONType> = {}) =>
    put(`relations/${id}.pb.json`, snapshot("STRelation", { id, relationKey, name, relationFormat, uniqueKey: `rel-${relationKey}`, ...extra }));
  relation(R.status, "status", "Status", 3);
  relation(R.tag, "tag", "Tag", 11);
  relation(R.due, "dueDate", "Due date", 4);
  relation(R.done, "done", "Done", 6);
  relation(R.author, "6a1author", "Autor", 100);
  relation(R.pages, "6a1pages", "Seiten", 2);
  relation(R.desc, "description", "Description", 0);
  relation("bafyrelhidden", "internalThing", "Intern", 1, { isHidden: true });
  const option = (id: string, relationKey: string, name: string, relationOptionColor: string) =>
    put(`relationsOptions/${id}.pb.json`, snapshot("STRelationOption", { id, relationKey, name, relationOptionColor }));
  option("optOpen", "status", "Offen", "blue");
  option("optDone", "status", "Erledigt", "lime");
  option("optImportant", "tag", "wichtig", "red");
  option("optIdea", "tag", "Idee", "ice");
  // Files.
  put("filesObjects/bafyfileimg.pb.json", snapshot("FileObject", { id: "bafyfileimg", name: "bild", fileExt: "png", fileMimeType: "image/png", source: "files/bild.png", layout: 8 }));
  put("filesObjects/bafyfilepdf.pb.json", snapshot("FileObject", { id: "bafyfilepdf", name: "Bericht.pdf", fileExt: "pdf", fileMimeType: "application/pdf", source: "files/Bericht.pdf", layout: 20 }));
  put("files/bild.png", PNG);
  put("files/Bericht.pdf", PDF);
  // The space.
  put("objects/bafyworkspace.pb.json", snapshot("Workspace", { id: "bafyworkspace", name: "Mein Raum" }));
  put("profile", Buffer.from(JSON.stringify({ name: "Ada", address: "A1", profileId: "bafyprofile" })));
  // A page with every kind of block.
  const plan = "bafyplan";
  const line = "Fett kursiv Notizen Web 🙂 Aufgabe";
  const content: Block[] = [
    text("h1", "Ziele", "Header1"),
    text("p1", line, "Paragraph", {
      marks: [
        { from: 0, to: 4, type: "Bold" },
        { from: 5, to: 11, type: "Italic" },
        { from: 12, to: 19, type: "Mention", param: "bafynotes" },
        { from: 20, to: 23, type: "Link", param: "https://example.com/a" },
        { from: 24, to: 26, type: "Emoji", param: "🙂" },
        { from: 27, to: 34, type: "Object", param: "bafytask1" },
        { from: 0, to: 4, type: "TextColor", param: "red" },
      ],
    }),
    text("c1", "Erledigt", "Checkbox", { checked: true, children: ["c1a"] }),
    text("c1a", "darunter", "Marked"),
    text("c2", "Offen", "Checkbox"),
    text("n1", "Erstens", "Numbered"),
    text("q1", "Zitat", "Quote"),
    text("code", "const x: number = 1;", "Code", { fields: { lang: "typescript" } }),
    text("call", "Achtung", "Callout", { iconEmoji: "💡", bg: "red" }),
    block("div1", { div: { style: "Line" } }),
    text("tog", "Mehr", "Toggle", { children: ["togc"] }),
    text("togc", "Versteckt", "Paragraph"),
    block("tbl", { table: {} }, ["cols", "rows"]),
    block("cols", { layout: { style: "TableColumns" } }, ["colA", "colB"]),
    block("colA", { tableColumn: {} }),
    block("colB", { tableColumn: {} }),
    block("rows", { layout: { style: "TableRows" } }, ["rowH", "row1"]),
    block("rowH", { tableRow: { isHeader: true } }, ["rowH-colA", "rowH-colB"]),
    text("rowH-colA", "Name", "Paragraph"),
    text("rowH-colB", "Wert", "Paragraph"),
    block("row1", { tableRow: { isHeader: false } }, ["row1-colA", "row1-colB"]),
    text("row1-colA", "a", "Paragraph"),
    text("row1-colB", "1", "Paragraph"),
    block("img", { file: { hash: "", name: "bild.png", type: "Image", mime: "image/png", size: "42", addedAt: "0", targetObjectId: "bafyfileimg", state: "Done", style: "Embed" } }),
    block("pdf", { file: { hash: "", name: "Bericht.pdf", type: "PDF", mime: "application/pdf", size: "20", addedAt: "0", targetObjectId: "bafyfilepdf", state: "Done", style: "Embed" } }),
    block("gone", { file: { hash: "", name: "Fehlt.png", type: "Image", mime: "image/png", size: "1", addedAt: "0", targetObjectId: "bafyfilegone", state: "Done", style: "Embed" } }),
    block("lnk", { link: { targetBlockId: "bafynotes", style: "Page", fields: null, iconSize: "SizeSmall", cardStyle: "Text", description: "None", relations: [] } }),
    block("bm", { bookmark: { url: "https://example.org/artikel", title: "Artikel", description: "", imageHash: "", faviconHash: "", type: "Unknown", targetObjectId: "", state: "Done" } }),
    block("math", { latex: { text: "a^2+b^2", processor: "Latex" } }),
    block("mer", { latex: { text: "graph TD; A-->B", processor: "Mermaid" } }),
    block("row", { layout: { style: "Row" } }, ["colL"]),
    block("colL", { layout: { style: "Column" } }, ["inCol"]),
    text("inCol", "In einer Spalte", "Paragraph"),
    block("dv", { dataview: { source: [], views: [], relationLinks: [], TargetObjectId: "bafyset", isCollection: false } }),
    block("odd", { unknownThing: { x: 1 } }),
    text("evil", "<img src=x onerror=alert(1)>", "Paragraph"),
  ];
  const top1 = ["h1", "p1", "c1", "c2", "n1", "q1", "code", "call", "div1", "tog", "tbl", "img", "pdf", "gone", "lnk", "bm", "math", "mer", "row", "dv", "odd", "evil"];
  const page = (oid: string, details: Record<string, JSONType>, blocks: Block[] = [], topIds: string[] = []) =>
    put(`objects/${oid}.pb.json`, snapshot("Page", { id: oid, createdDate: created, lastModifiedDate: created + 60, layout: 0, ...details }, objectBlocks(oid, blocks, topIds), { objectTypes: ["ot-page"] }));
  page(plan, { name: "Projektplan", type: T.page, iconEmoji: "🚀", tag: ["optImportant", "optIdea"], description: "Worum es geht", internalThing: "x", coverId: "bafyfileimg", coverType: 1 }, content, top1);
  page("bafynotes", { name: "Notizen", type: T.page, createdDate: created + 3600 }, [text("np", "Zurück zum Plan", "Paragraph", { marks: [{ from: 10, to: 18, type: "Mention", param: plan }] })], ["np"]);
  page("bafynote1", { name: "", type: T.note, layout: 9, snippet: "Kurze Notiz über etwas\nzweite Zeile" }, [text("nn", "Kurze Notiz über etwas", "Paragraph")], ["nn"]);
  page("bafyarchived", { name: "Altes Zeug", type: T.page, isArchived: true });
  // Tasks in a set; a book in a collection; a person of its own type.
  page("bafytask1", { name: "Einkaufen", type: T.task, layout: 2, status: "optOpen", dueDate: 1_796_083_200, done: false, iconEmoji: "🛒" }, [text("t1", "Milch und Brot", "Paragraph")], ["t1"]);
  page("bafytask2", { name: "Putzen", type: T.task, layout: 2, status: ["optDone"], done: true }, [], []);
  page("bafybook", { name: "Buch A", type: T.book, "6a1author": ["bafyada"], "6a1pages": 320 }, [text("b1", "Gelesen im Urlaub", "Paragraph")], ["b1"]);
  page("bafyada", { name: "Ada", type: T.person }, [], []);
  const views: JSONType[] = [
    {
      id: "v1",
      type: "Table",
      name: "Alle",
      sorts: [{ RelationKey: "dueDate", type: "Desc" }],
      filters: [{ RelationKey: "done", condition: "Equal", value: false }],
      relations: [
        { key: "name", isVisible: true, width: 300 },
        { key: "status", isVisible: true, width: 150 },
        { key: "dueDate", isVisible: true, width: 200 },
        { key: "done", isVisible: false, width: 100 },
      ],
    },
    { id: "v2", type: "Kanban", name: "Board", relations: [{ key: "name", isVisible: true }, { key: "status", isVisible: true }], groupRelationKey: "status" },
    { id: "v3", type: "Calendar", name: "Kalender", relations: [], groupRelationKey: "dueDate" },
    { id: "v4", type: "Gallery", name: "Galerie", relations: [] },
  ];
  put(
    "objects/bafyset.pb.json",
    snapshot("Page", { id: "bafyset", name: "Aufgaben", type: T.set, layout: 3, setOf: [T.task], iconEmoji: "📋" }, [
      block("bafyset", { smartblock: {} }, ["header", "dataview"]),
      block("header", { layout: { style: "Header" } }, []),
      block("dataview", { dataview: { source: [T.task], views, relationLinks: [{ key: "status", format: "status" }, { key: "dueDate", format: "date" }, { key: "done", format: "checkbox" }], TargetObjectId: "", isCollection: false } }),
    ]),
  );
  put(
    "objects/bafycoll.pb.json",
    snapshot(
      "Page",
      { id: "bafycoll", name: "Leseliste", type: T.coll, layout: 14 },
      [
        block("bafycoll", { smartblock: {} }, ["header", "dataview"]),
        block("header", { layout: { style: "Header" } }, []),
        block("dataview", { dataview: { source: [], views: [{ id: "c1", type: "List", name: "Liste", relations: [{ key: "name", isVisible: true }, { key: "6a1author", isVisible: true }] }], relationLinks: [], TargetObjectId: "", isCollection: true } }),
      ],
      { collections: { objects: ["bafybook", "bafymissing"] } },
    ),
  );
  put("templates/bafytpl.pb.json", snapshot("Template", { id: "bafytpl", name: "Besprechung", targetObjectType: T.page }, objectBlocks("bafytpl", [text("tp", "Agenda", "Header2")], ["tp"])));
  return files;
}

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await account("anytype-owner");
const wid = await createWorkspace(owner.id, "Anytype-Import");
const space = (await bootstrap(owner, wid)).spaces[0].id;
type PageRow = { id: string; parent_id: string | null; kind: string; title: string; icon: string; cover: string | null };
const pageByTitle = async (title: string) =>
  (await one<PageRow>("SELECT id,parent_id,kind,title,icon,cover FROM pages WHERE workspace_id=? AND title=? AND deleted_at IS NULL ORDER BY seq DESC LIMIT 1", wid, title))!;
const html = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html.replace(/ data-block-id="[^"]*"/g, "");
const tagsOf = async (pageId: string) =>
  (await all<{ name: string }>("SELECT t.name FROM page_tag_links l JOIN page_tags t ON t.id=l.tag_id WHERE l.page_id=? ORDER BY l.position", pageId)).map((t) => t.name);
type Fields = { id: string; name: string; type: string; options?: string[]; optionColors?: Record<string, string>; relationPage?: string }[];

test("an Anytype export is recognised – in the assistant by its names, on the server by its entries", async () => {
  const zip = await writeZip(sampleExport());
  const entries = await zipEntries(zip);
  assert.equal(detectSource("Anytype.20261211.zip", zip, entries), "anytype");
  const names = [...sampleExport().keys()];
  assert.deepEqual(zipSource(names), { source: "anytype", sure: true });
  assert.deepEqual(detectImport([{ name: "Anytype.20261211.zip", size: zip.length }], { zip: names.map((name) => ({ name, size: 1, dir: false })) }), { source: "anytype", sure: true });
  // Not an Anytype export: a Markdown ZIP with an "objects" folder of notes.
  assert.notEqual(zipSource(["objects/notiz.md"]).source, "anytype");
});

test("an objects-only Anytype ZIP keeps its format directory in memory and on disk", async () => {
  const object = snapshot("Page", { id: "bafynote", name: "Single note" }, objectBlocks("bafynote", [], []));
  const zip = await writeZip(new Map([["objects/bafynote.pb.json", object]]));
  const path = join(process.env.FLOWPLAN_DATA_DIR!, "single-note.zip");
  writeFileSync(path, zip);
  for (const input of [zip, { path }]) {
    const tree = await parseImport("single-note.zip", input);
    assert.equal(tree.source, "anytype");
    assert.ok(tree.pages.some((page) => page.title === "Single note"));
  }
});

test("the protobuf form and AnyBlock 2.0 are refused with what to do instead", async () => {
  const pb = await writeZip(new Map([["objects/bafyx.pb", Buffer.from([0x08, 0x10])], ["types/bafyt.pb", Buffer.from([0x08])]]));
  assert.equal(detectSource("pb.zip", pb, await zipEntries(pb)), "anytype");
  await assert.rejects(parseImport("pb.zip", pb), (error: Error & { status?: number }) => {
    assert.equal(error.status, 400);
    assert.match(error.message, /Protobuf-Format.*„Any-Block“ im Format JSON/);
    assert.match(englishMessage(error.message), /export the space in Anytype again as “Any-Block” in the JSON format/);
    return true;
  });
  const v2 = await writeZip(new Map([["index.json", Buffer.from('{"formatVersion":"2.0"}')], ["objects/a.anyblock.json", Buffer.from("{}")]]));
  assert.deepEqual(zipSource(["index.json", "objects/a.anyblock.json"]), { source: "anytype", sure: true });
  await assert.rejects(parseImport("v2.zip", v2, "anytype"), /AnyBlock 2\.0/);
});

test("Anytype space: pages with their blocks, properties and links; sets, collections and types as databases; files and templates", async () => {
  const { enterContentLocale } = await import("../modules/platform/content-locale");
  enterContentLocale("de");
  const zip = await writeZip(sampleExport());
  // The tree: objects, records, the nesting.
  const tree = await parseImport("Anytype.20261211.zip", zip);
  assert.equal(tree.source, "anytype");
  assert.equal(tree.title, "Mein Raum");
  assert.ok(!tree.pages.some((p) => p.title === "Altes Zeug"), "archived objects stay behind");
  assert.ok(tree.warnings.some((w) => /1 archivierte Anytype-Objekte/.test(w)));
  assert.ok(tree.warnings.some((w) => /Ansichten haben in Anytype Filter/.test(w)));
  assert.equal(englishMessage("1 Ansichten haben in Anytype Filter; sie werden ohne Filter übernommen."), "1 views have filters in Anytype; they are imported without filters.");
  assert.equal(tree.templates?.length, 1);

  const preview = await importFromSource(owner, wid, space, { name: "Anytype.20261211.zip", bytes: zip }, { dryRun: true });
  assert.equal(preview.source, "anytype");
  assert.equal(preview.databases, 3, "the set, the collection and the type Person");
  assert.equal(preview.templates, 1);
  assert.ok((preview.linkedBelow || 0) >= 1);
  assert.equal(preview.rowDocuments, 4, "two tasks, the book and the person are their records' content");

  const result = await importFromSource(owner, wid, space, { name: "Anytype.20261211.zip", bytes: zip });
  const root = await pageByTitle("Mein Raum");
  assert.ok(result.rootIds.includes(root.id));
  const plan = await pageByTitle("Projektplan"),
    notes = await pageByTitle("Notizen"),
    tasks = await pageByTitle("Aufgaben"),
    reading = await pageByTitle("Leseliste"),
    people = await pageByTitle("Person");
  assert.equal(plan.parent_id, root.id);
  assert.equal(notes.parent_id, plan.id, "the page only the plan links to goes below it");
  assert.equal(plan.icon, "🚀");
  assert.ok(plan.cover, "the cover image");
  assert.equal((await pageByTitle("Kurze Notiz über etwas")).parent_id, root.id, "a note is titled by its first line");
  for (const db of [tasks, reading, people]) assert.equal(db.kind, "database");
  assert.equal((await all("SELECT id FROM pages WHERE workspace_id=? AND title IN ('Einkaufen','Putzen','Buch A','Ada')", wid)).length, 0, "records have no pages of their own");

  // Blocks and marks.
  const planHtml = await html(plan.id);
  assert.match(planHtml, /<h1>Ziele<\/h1>/);
  assert.match(planHtml, /<strong><span style="color:#e03131">Fett<\/span><\/strong>/);
  assert.match(planHtml, /<em>kursiv<\/em>/);
  assert.ok(planHtml.includes(`href="/#page=${notes.id}"`), "a mention links to the page");
  assert.match(planHtml, /href="https:\/\/example\.com\/a"/);
  assert.match(planHtml, /🙂/);
  assert.match(planHtml, /href="\/#page=[^"&]+&amp;row=[^"]+"[^>]*>Aufgabe<\/a>|href="\/#page=[^"&]+&row=[^"]+"[^>]*>Aufgabe<\/a>/, "a link to a task leads to its record");
  assert.match(planHtml, /data-type="taskList"/);
  assert.match(planHtml, /data-checked="true"/);
  assert.match(planHtml, /<li[^>]*><label>.*?<\/label><div><p>Erledigt<\/p><ul><li><p>darunter<\/p><\/li><\/ul><\/div><\/li>/, "children of a list item are nested in it");
  assert.match(planHtml, /<ol><li><p>Erstens<\/p><\/li><\/ol>/);
  assert.match(planHtml, /<blockquote><p>Zitat<\/p><\/blockquote>/);
  assert.match(planHtml, /<code class="language-typescript">/);
  assert.match(planHtml, /<aside(?=[^>]* data-callout="caution")[^>]* data-callout-icon="💡"/);
  assert.match(planHtml, /<hr/);
  assert.match(planHtml, /<details[^>]*><summary>Mehr<\/summary>/);
  assert.match(planHtml, /<th[^>]*><p>Name<\/p><\/th>/);
  assert.match(planHtml, /<td[^>]*><p>1<\/p><\/td>/);
  assert.match(planHtml, /<img src="\/api\/files\/[0-9a-f-]{36}"/);
  assert.match(planHtml, /data-pdf="\/api\/files\/[0-9a-f-]{36}" data-title="Bericht\.pdf"/);
  assert.match(planHtml, /<p>Fehlt\.png<\/p>/, "a missing file stays its name");
  assert.match(planHtml, /href="https:\/\/example\.org\/artikel"[^>]*>Artikel/);
  assert.match(planHtml, /data-math="a\^2\+b\^2"/);
  assert.match(planHtml, /language-mermaid/);
  assert.match(planHtml, /In einer Spalte/);
  const embedded = /data-linked-database="[^"]+" data-linked-source="([^"]+)"/.exec(planHtml);
  assert.equal(embedded?.[1], tasks.id, "an inline set embeds its database");
  assert.match(planHtml, /\[Anytype: unknownThing nicht übernommen\]/, "an unknown block becomes a short note");
  assert.match(planHtml, /&lt;img src=x/);
  assert.doesNotMatch(planHtml, /<img src=x|fp-import:|data-import-file/);
  assert.doesNotMatch(planHtml, /Worum es geht/, "the header (title, description) is not repeated in the text");
  assert.ok((await html(notes.id)).includes(`href="/#page=${plan.id}"`));

  // Relations as properties and tags with Anytype's colours.
  assert.deepEqual((await tagsOf(plan.id)).sort(), ["Idee", "wichtig"]);
  const meta = (await portableMeta(plan.id))!;
  const props = Object.fromEntries((meta.properties || []).map((p) => [p.name, p.value]));
  assert.equal(props.Description, "Worum es geht");
  assert.equal(props.Intern, undefined, "hidden relations stay behind");
  const colors = await all<{ name: string; color: string }>("SELECT name,color FROM page_tags WHERE workspace_id=? AND name IN ('wichtig','Idee') ORDER BY name", wid);
  assert.deepEqual(colors.map((c) => [c.name, c.color]), [["Idee", "blue"], ["wichtig", "red"]]);

  // The set: its fields, views and records.
  const db = (await one<{ fields: string; views: string }>("SELECT fields,views FROM databases WHERE page_id=?", tasks.id))!;
  const fields: Fields = JSON.parse(db.fields);
  const byName = Object.fromEntries(fields.map((f) => [f.name, f]));
  assert.equal(byName.Status.type, "select");
  assert.deepEqual(byName.Status.options, ["Offen", "Erledigt"]);
  assert.deepEqual(byName.Status.optionColors, { Offen: "blue", Erledigt: "green" });
  assert.equal(byName["Due date"].type, "date");
  assert.equal(byName.Done.type, "checkbox");
  const views: { name: string; type: string; groupBy?: string; dateField?: string; sorts: { field: string; direction: string }[]; hiddenFields?: string[]; columnWidths?: Record<string, number> }[] = JSON.parse(db.views);
  assert.deepEqual(views.map((v) => [v.name, v.type]), [["Alle", "table"], ["Board", "board"], ["Kalender", "calendar"], ["Galerie", "gallery"]]);
  assert.deepEqual(views[0].sorts, [{ field: byName["Due date"].id, direction: "desc" }]);
  assert.ok(views[0].hiddenFields?.includes(byName.Done.id));
  assert.equal(views[0].columnWidths?.[byName["Due date"].id], 200);
  assert.equal(views[1].groupBy, byName.Status.id);
  assert.equal(views[2].dateField, byName["Due date"].id);
  const rows = await all<{ id: string; cells: string; content: string; icon: string }>("SELECT id,cells,content,icon FROM rows WHERE page_id=? ORDER BY position", tasks.id);
  const cells = rows.map((r): Record<string, JSONType> => JSON.parse(r.cells));
  assert.deepEqual(cells.map((c) => c.title), ["Einkaufen", "Putzen"]);
  assert.equal(cells[0][byName.Status.id], "Offen");
  assert.equal(cells[1][byName.Status.id], "Erledigt", "a status as a list of one option");
  assert.equal(cells[0][byName["Due date"].id], "2026-12-01");
  assert.equal(cells[1][byName.Done.id], true);
  assert.match(rows[0].content, /Milch und Brot/, "the task's content is the record's");
  assert.equal(rows[0].icon, "🛒");
  assert.ok(planHtml.includes(`row=${rows[0].id}`), "the link to the task leads to its record");

  // The collection: its object, a relation to the type database.
  const coll = (await one<{ fields: string; views: string }>("SELECT fields,views FROM databases WHERE page_id=?", reading.id))!;
  const collFields: Fields = JSON.parse(coll.fields);
  const author = collFields.find((f) => f.name === "Autor")!;
  assert.equal(author.type, "relation");
  assert.equal(author.relationPage, people.id);
  assert.equal(collFields.find((f) => f.name === "Seiten")?.type, "number");
  const collectionViews: { type: string }[] = JSON.parse(coll.views);
  assert.equal(collectionViews[0].type, "list");
  const book = (await all<{ cells: string; content: string }>("SELECT cells,content FROM rows WHERE page_id=?", reading.id));
  assert.equal(book.length, 1, "objects missing from the export are left out");
  const ada = (await one<{ id: string }>("SELECT id FROM rows WHERE page_id=?", people.id))!;
  assert.deepEqual(JSON.parse(book[0].cells)[author.id], [ada.id]);
  assert.equal(JSON.parse(book[0].cells)[collFields.find((f) => f.name === "Seiten")!.id], 320);
  assert.match(book[0].content, /Gelesen im Urlaub/);

  // The template, saved as one of the workspace.
  const templates = await listPageTemplates(owner, wid);
  assert.ok(templates.some((t: { name: string }) => t.name === "Besprechung"));

  // The import report: the unknown block, the missing file, the bookmark.
  assert.ok(result.report && result.report.total >= 3);
  const report = await one<{ title: string; html: string }>("SELECT p.title,d.html FROM pages p JOIN documents d ON d.page_id=p.id WHERE p.id=?", result.report!.pageId);
  assert.equal(report!.title, "Importbericht: Anytype – Mein Raum");
  assert.match(report!.html, /unknownThing/);
  assert.match(report!.html, /Fehlt\.png/);
});

test("Anytype: nesting can be switched off; limits of one import", async () => {
  const zip = await writeZip(sampleExport(""));
  const flat = await parseImport("Anytype.zip", zip, "anytype", { nestLinked: false });
  assert.equal(flat.pages.find((p) => p.title === "Notizen")?.parent, "anytype:root");
  assert.ok((flat.linkedBelow || 0) >= 1, "still counted for the preview");
  // A large upload arrives on disk: read where it lies, files only when written.
  const path = join(process.env.FLOWPLAN_DATA_DIR!, "anytype-upload.zip");
  writeFileSync(path, zip);
  const disk = await parseImport("Anytype.zip", { path });
  assert.equal(disk.source, "anytype");
  const image = [...disk.files.values()].find((f) => f.name === "bild.png")!;
  assert.ok(!("data" in image) && "zip" in image && image.zip, "the image stays in the ZIP until it is written");
  const before = process.env.FLOWPLAN_IMPORT_MAX_DOCS;
  process.env.FLOWPLAN_IMPORT_MAX_DOCS = "3";
  try {
    const tree = await parseImport("Anytype.zip", zip, "anytype");
    assert.equal(tree.tooMany, true, "more pages than allowed: counted, not converted");
  } finally {
    if (before === undefined) delete process.env.FLOWPLAN_IMPORT_MAX_DOCS;
    else process.env.FLOWPLAN_IMPORT_MAX_DOCS = before;
  }
});
