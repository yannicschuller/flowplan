import { test } from "node:test";
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity, View } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-notes-"));
process.env.APP_URL = "https://flowplan.example.test";
const { one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { splitFrontmatter, toFrontmatter } = await import("../modules/import-export/frontmatter");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { importMarkdownRecords, markdownEntries, guessType } = await import("../modules/import-export/markdown-records");
const { captureTargets } = await import("../modules/capture/capture");
const { readExportZip } = await import("./helpers/read-export-zip");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const anna = await person("Anna"),
  ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Familie");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "viewer");
const space = (await bootstrap(anna, wid)).spaces[0].id;
function assertReply<S extends z.ZodObject>(result: Awaited<ReturnType<typeof command>>, schema: S): asserts result is z.input<S> {
  schema.parse(result);
}
const act = async <Input extends { action: string }>(user: Identity, b: Input) => command(user, { workspaceId: wid, ...b });
const { field, view } = await import("../modules/databases/database-schema");
const schema = async (pageId: string) => {
  const db = (await one<{ fields: string; views: string; record_layout: string }>("SELECT fields,views,record_layout FROM databases WHERE page_id=?", pageId))!;
  const fields: Field[] = JSON.parse(db.fields);
  const views: View[] = JSON.parse(db.views);
  field.array().parse(fields);
  view.array().parse(views);
  return { fields, views, layout: JSON.parse(db.record_layout) };
};
const rowsOf = async (pageId: string) =>
  ((await one<{ n: number }>("SELECT COUNT(*) n FROM rows WHERE page_id=?", pageId))!.n);
const newDatabase = async (title: string, databaseKind?: string) =>
  createdResult(await act(anna, { action: "page.create", spaceId: space, title, kind: "database", ...(!!databaseKind && { databaseKind }) })).id;

test("a new database starts as tasks, documents or with only a title", async () => {
  const tasks = await schema(await newDatabase("Aufgaben"));
  assert.deepEqual(tasks.fields.map((f) => f.id), ["title", "status", "priority", "date", "assignee", "tags"]);
  const documents = await schema(await newDatabase("Notizen", "documents"));
  assert.deepEqual(documents.fields.map((f) => f.type), ["text", "multiselect", "created_at", "updated_at"]);
  assert.equal(documents.views[0].type, "list");
  assert.equal(documents.layout.open, "full");
  const empty = await schema(await newDatabase("Leer", "empty"));
  assert.deepEqual(empty.fields.map((f) => f.id), ["title"]);
  await assert.rejects(async () => await newDatabase("Falsch", "kanban"));
});

test("frontmatter is read as Obsidian writes it and written back readable", () => {
  const { data, body } = splitFrontmatter(
    "---\npara: Resource\narea: House # the house\ntags: [heating, maintenance]\naliases:\n- Heizung\n- \"Heating: yearly\"\ncreated: 2026-03-14\ndone: false\ncount: 3\nflowplan:\n  id: abc\n---\n# Heating – maintenance\nText",
  );
  assert.deepEqual(data, {
    para: "Resource",
    area: "House",
    tags: ["heating", "maintenance"],
    aliases: ["Heizung", "Heating: yearly"],
    created: "2026-03-14",
    done: false,
    count: 3,
    flowplan: { id: "abc" },
  });
  assert.equal(body, "# Heating – maintenance\nText");
  const written = toFrontmatter({ title: "Plan: 2027", tags: ["a b", "true"], when: "2026-01-02", n: 4, ok: true, empty: [] });
  assert.equal(written, '---\ntitle: "Plan: 2027"\ntags:\n  - a b\n  - "true"\nwhen: 2026-01-02\nn: 4\nok: true\nempty: []\n---\n');
  assert.deepEqual(splitFrontmatter(written).data, { title: "Plan: 2027", tags: ["a b", "true"], when: "2026-01-02", n: 4, ok: true, empty: [] });
  assert.deepEqual(splitFrontmatter("No frontmatter\n---\n").data, {});
  assert.deepEqual(guessType([["a"], ["b", "c"]]), { type: "multiselect", options: ["a", "b", "c"] });
  assert.equal(guessType(["2026-03-14", "2026-01-01"]).type, "date");
  assert.equal(guessType([true, false]).type, "checkbox");
  assert.equal(guessType([1, 2.5]).type, "number");
});

const areas = await newDatabase("Bereiche", "documents");
const house = createdResult(await act(anna, { action: "row.create", pageId: areas, cells: { title: "House" } })).id;
const notes = await newDatabase("Notizen PARA", "documents");
const notesSchema = await schema(notes);
notesSchema.fields.push({ id: "area", name: "Area", type: "relation", relationPage: areas }, { id: "para", name: "PARA", type: "select", options: ["Resource", "Project"] });
notesSchema.fields[1].options = ["heating"];
await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(notesSchema.fields), notes);

test("an Obsidian note becomes a record with its properties", async () => {
  const note = Buffer.from(
    "---\npara: Resource\narea: \"[[House]]\"\ntags: [heating, maintenance]\nreviewed: 2026-03-14\nsource: https://example.org/heating\n---\n# Heating – maintenance\n\nBleed the radiators in **autumn**.\n",
  );
  const entries = await markdownEntries("Heating.md", note);
  const plan = await importMarkdownRecords(anna, notes, entries, { dryRun: true });
  assert.deepEqual(plan.matched.sort(), ["Area", "PARA", "Tags"]);
  assert.deepEqual(plan.missing, [
    { name: "reviewed", type: "date" },
    { name: "source", type: "url" },
  ]);
  assert.equal(await rowsOf(notes), 0, "a preview creates nothing");
  const result = await importMarkdownRecords(anna, notes, entries, { createMissing: true });
  assert.equal(result.created, 1);
  const row = (await one<{ id: string; cells: string; content: string }>("SELECT id,cells,content FROM rows WHERE page_id=?", notes))!;
  const fields = (await schema(notes)).fields;
  const byName = (name: string) => fields.find((f) => f.name === name)!;
  const cells = JSON.parse(row.cells);
  assert.equal(cells.title, "Heating – maintenance");
  assert.equal(cells.para, "Resource");
  assert.deepEqual(cells.area, [house]);
  assert.deepEqual(cells.tags, ["heating", "maintenance"]);
  assert.ok(byName("Tags").options!.includes("maintenance"), "unknown tags become options");
  assert.equal(cells[byName("reviewed").id], "2026-03-14");
  assert.equal(cells[byName("source").id], "https://example.org/heating");
  // The heading was the title; the rest is the record document.
  assert.doesNotMatch(row.content, /Heating – maintenance/);
  assert.match(row.content, /<strong>autumn<\/strong>/);
  // Viewers cannot import.
  await assert.rejects(async () => await importMarkdownRecords(ben, notes, entries), /Berechtigung/);
});

test("records are exported with frontmatter and come back with their properties", async () => {
  const { bytes } = await exportMarkdown(anna, { pageId: notes, format: "zip", includeSubpages: false });
  const files = await readExportZip(bytes);
  const record = [...files].find(([name]) => name.startsWith("records/"))!;
  const text = record[1].toString("utf8");
  const { data, body } = splitFrontmatter(text);
  assert.equal(data.title, "Heating – maintenance");
  assert.equal(data.PARA, "Resource");
  assert.deepEqual(data.Tags, ["heating", "maintenance"]);
  assert.deepEqual(data.Area, ["House"]);
  // Computed values only below "flowplan:", with the record id.
  assert.ok(!("Erstellt" in data) && !("Bearbeitet" in data));
  const flowplan = data.flowplan;
  assertReply(flowplan, z.object({ id: z.string() }));
  assert.ok("Erstellt" in flowplan);
  assert.match(body, /^\n?# Heating – maintenance\n/);
  assert.match(body, /\*\*autumn\*\*/);
  assert.doesNotMatch(text, /\| Eigenschaft \| Wert \|/);
  // Round trip into the same database: same properties, nothing new.
  const plan = await importMarkdownRecords(anna, notes, files, { dryRun: true });
  assert.deepEqual(plan.missing, []);
  assert.ok(plan.skipped.length === 0 || plan.skipped.every((name) => ["Erstellt", "Bearbeitet"].includes(name)));
  await importMarkdownRecords(anna, notes, files, {});
  const copies = await (await import("../modules/platform/db")).all<{ cells: string }>("SELECT cells FROM rows WHERE page_id=? ORDER BY position", notes);
  assert.equal(copies.length, 2);
  const [first, second] = copies.map((c) => JSON.parse(c.cells));
  for (const key of ["title", "para", "tags", "area"]) assert.deepEqual(second[key], first[key], key);
});

test("captured items become records in the chosen or default database", async () => {
  const inbox = await newDatabase("Eingang", "documents");
  const inboxFields = (await schema(inbox)).fields;
  inboxFields.push({ id: "link", name: "Link", type: "url" });
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(inboxFields), inbox);
  // The default record template applies (e.g. a tag that puts it in the inbox view).
  await run(
    "INSERT INTO row_templates(id,page_id,name,cells,html,is_default,created_by) VALUES(?,?,?,?,?,?,?)",
    id(),
    inbox,
    "Eingang",
    JSON.stringify({ tags: [] }),
    "<p>Zum Sortieren</p>",
    1,
    anna.id,
  );
  assert.equal((await captureTargets(anna, wid)).default, null);
  await act(anna, { action: "capture.target", pageId: inbox });
  const targets = await captureTargets(anna, wid);
  assert.equal(targets.default, inbox);
  assert.ok(targets.databases.some((d) => d.id === notes));
  // Viewers have nothing to capture into.
  assert.deepEqual((await captureTargets(ben, wid)).databases, []);
  await assert.rejects(async () => await act(ben, { action: "capture.target", pageId: inbox }));

  const rowId = id();
  const captured = await act(anna, { action: "capture.record", pageId: inbox, rowId, title: "Idee", text: "Erst später sortieren\nhttps://example.org/a" });
  assertReply(captured, z.object({ rowId: z.string() }));
  assert.equal(captured.rowId, rowId);
  // Sent twice (offline queue): still one record.
  await act(anna, { action: "capture.record", pageId: inbox, rowId, title: "Idee" });
  assert.equal(await rowsOf(inbox), 1);
  const row = (await one<{ cells: string; content: string }>("SELECT cells,content FROM rows WHERE id=?", rowId))!;
  assert.deepEqual(JSON.parse(row.cells), { tags: [], title: "Idee", link: "https://example.org/a" });
  assert.match(row.content, /^<p>Zum Sortieren<\/p><p>Erst später sortieren<\/p>$/);

  // Share and web clipper: "as a record".
  const shared = await act(anna, { action: "page.fromShare", spaceId: space, as: "record", databaseId: areas, title: "Artikel", url: "https://example.org/b", article: "<p>Volltext</p>" });
  assertReply(shared, z.object({ rowId: z.string() }));
  const sharedRow = (await one<{ cells: string; content: string }>("SELECT cells,content FROM rows WHERE id=?", shared.rowId))!;
  assert.equal(JSON.parse(sharedRow.cells).title, "Artikel");
  // No URL property there: the link goes into the text.
  assert.match(sharedRow.content, /href="https:\/\/example.org\/b"/);
  assert.match(sharedRow.content, /Volltext/);
  await assert.rejects(async () => await act(ben, { action: "capture.record", pageId: inbox, title: "x" }), /Berechtigung|erfasst/);

  // A task captured by the desktop app ("As a task for today", assigned to
  // the person): under "My tasks" right away, without opening the record.
  const { myTasks } = await import("../modules/tasks/doc-tasks");
  await act(anna, {
    action: "capture.record",
    pageId: inbox,
    rowId: id(),
    title: "Anrufen",
    article: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2026-10-26"><p>Anrufen <span data-mention="${anna.id}" class="mention">@Anna</span></p></li></ul>`,
  });
  const task = (await myTasks(anna, wid)).find((t) => t.text.startsWith("Anrufen"));
  assert.ok(task, "the captured task is listed");
  assert.equal(task.due, "2026-10-26");
  assert.equal(task.pageId, inbox);
});

test("one record is exported with frontmatter, and a re-import updates it", async () => {
  const [row] = await (await import("../modules/platform/db")).all<{ id: string }>("SELECT id FROM rows WHERE page_id=? ORDER BY position LIMIT 1", notes);
  const single = await exportMarkdown(anna, { pageId: notes, format: "markdown", includeSubpages: false, rowId: row.id });
  assert.match(single.name, /^Heating . maintenance\.md$/);
  const text = single.bytes.toString("utf8");
  const { data } = splitFrontmatter(text);
  assertReply(data.flowplan, z.object({ id: z.string() }));
  assert.equal(data.flowplan.id, row.id);
  assert.match(text, /\n# Heating – maintenance\n/);
  assert.doesNotMatch(text, /\| Eigenschaft/);
  await assert.rejects(() => exportMarkdown(anna, { pageId: notes, format: "markdown", includeSubpages: false, rowId: id() }), /fehlt/);
  // For a prompt, values from other databases stay out (they may be closed to the AI).
  assert.match(text, /Area: House|Area:\n  - House/);
  const forAi = (await exportMarkdown(anna, { pageId: notes, format: "markdown", includeSubpages: false, rowId: row.id, forAi: true })).bytes.toString("utf8");
  assert.doesNotMatch(forAi, /House/);
  assert.match(forAi, /PARA: Resource/);
  // Edited outside and imported again: the same record changes.
  const edited = Buffer.from(text.replace("PARA: Resource", "PARA: Project").replace("**autumn**", "**spring**"));
  const entries = new Map([["Heating.md", edited]]);
  const before = await rowsOf(notes);
  assert.equal((await importMarkdownRecords(anna, notes, entries, { dryRun: true })).existing, 1);
  const result = await importMarkdownRecords(anna, notes, entries, { updateExisting: true });
  assert.equal(result.updated, 1);
  assert.equal(result.created, 0);
  assert.equal(await rowsOf(notes), before);
  const changed = (await one<{ cells: string; content: string }>("SELECT cells,content FROM rows WHERE id=?", row.id))!;
  assert.equal(JSON.parse(changed.cells).para, "Project");
  assert.match(changed.content, /spring/);
  // The previous state is kept as a version.
  assert.ok(await one("SELECT 1 FROM row_snapshots WHERE row_id=? AND html LIKE '%autumn%'", row.id));
});

test("a page moves into a database with its content, links and comments", async () => {
  const create = async (title: string, parentId?: string) =>
    createdResult(await act(anna, { action: "page.create", spaceId: space, title, kind: "document", ...(!!parentId && { parentId }) })).id;
  const parent = await create("Haus");
  const guide = await create("Heizung entlüften", parent);
  const child = await create("Fotos", guide);
  const other = await create("Übersicht");
  const { htmlState } = await import("../modules/document-model/document-server");
  const write = async (pageId: string, html: string) => await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
  await write(guide, "<p>Ventil <strong>vorsichtig</strong> öffnen.</p>");
  await write(other, `<p>Siehe <a href="/#page=${guide}">Heizung entlüften</a>.</p>`);
  const fid = id();
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, guide, "foto.png", "image/png", 1, anna.id);
  await act(anna, { action: "comment.create", pageId: guide, body: "Im Herbst machen" });
  await run("INSERT INTO grants(resource_id,user_id,role) VALUES(?,?,?)", guide, ben.id, "editor");
  await run("INSERT INTO favorites(user_id,page_id) VALUES(?,?)", anna.id, guide);

  const { pageToRecordPlan } = await import("../modules/databases/page-to-record");
  const plan = await pageToRecordPlan(anna, guide);
  assert.equal(plan.subpages, 1);
  assert.equal(plan.grants, 1);
  assert.equal(plan.comments, 1);
  assert.ok(plan.databases.some((d) => d.id === notes));
  // Viewers cannot move it; a database cannot go into a database.
  await assert.rejects(async () => await act(ben, { action: "page.toRecord", pageId: other, databaseId: notes }));
  await assert.rejects(async () => await act(anna, { action: "page.toRecord", pageId: notes, databaseId: areas }), /Datenbank lässt sich nicht/);

  const moved = await act(anna, { action: "page.toRecord", pageId: guide, databaseId: notes });
  assertReply(moved, z.object({ rowId: z.string() }));
  const rid = moved.rowId;
  const record = (await one<{ cells: string; content: string }>("SELECT cells,content FROM rows WHERE id=? AND page_id=?", rid, notes))!;
  assert.equal(JSON.parse(record.cells).title, "Heizung entlüften");
  assert.match(record.content, /<strong>vorsichtig<\/strong>/);
  assert.match(String((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", rid))!.html), /vorsichtig/);
  // Same file, now of the database; comment, favourite and links follow.
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", fid))!.page_id, notes);
  assert.equal((await one<{ row_id: string }>("SELECT row_id FROM comments WHERE body='Im Herbst machen'"))!.row_id, rid);
  assert.ok(await one("SELECT 1 FROM row_favorites WHERE user_id=? AND row_id=?", anna.id, rid));
  assert.match(String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", other))!.html), new RegExp(`href="/#page=${notes}&amp;row=${rid}"`));
  // Sub-pages become the record's sub-pages (#231; the database is in the
  // same space); sharing of the page ends; the page is in the trash.
  const childNow = (await one<{ parent_id: string; parent_row_id: string | null }>("SELECT parent_id,parent_row_id FROM pages WHERE id=?", child))!;
  assert.deepEqual([childNow.parent_id, childNow.parent_row_id], [notes, rid]);
  // What was shared on the page still holds for them: neither wider nor narrower.
  assert.equal((await one<{ role: string }>("SELECT role FROM grants WHERE resource_id=? AND user_id=?", child, ben.id))?.role, "editor");
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM grants WHERE resource_id=?", guide))!.n, 0);
  assert.ok((await one<{ deleted_at: string | null }>("SELECT deleted_at FROM pages WHERE id=?", guide))!.deleted_at);
});

test("a record turns into a page with its content, links, comments and versions", async () => {
  const { htmlState } = await import("../modules/document-model/document-server");
  const { recordToPagePlan } = await import("../modules/databases/record-to-page");
  const { all } = await import("../modules/platform/db");
  const parent = createdResult(await act(anna, { action: "page.create", spaceId: space, title: "Wissen", kind: "document" })).id;
  await run("UPDATE pages SET parent_id=? WHERE id=?", parent, notes);
  const make = async (title: string) =>
    createdResult(await act(anna, { action: "row.create", pageId: notes, cells: { title, para: "Resource", area: [house], tags: ["heating"] } })).id;
  const rid = await make("Wasser nachfüllen");
  const fid = id();
  const uploads = join(process.env.FLOWPLAN_DATA_DIR!, "uploads");
  mkdirSync(uploads, { recursive: true });
  writeFileSync(join(uploads, fid), "png-bytes");
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, notes, "druck.png", "image/png", 9, anna.id);
  const html = `<p>Druck auf <strong>1,5 bar</strong>.</p><p><img src="/api/files/${fid}"></p><p><a href="/api/files/${fid}">druck.png</a></p>`;
  await run("DELETE FROM row_documents WHERE row_id=?", rid);
  await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", rid, htmlState(html), html, "gen-1");
  await run("UPDATE rows SET content=?,icon=?,cover=? WHERE id=?", html, "drop", "#3366ff", rid);
  await run("INSERT INTO row_snapshots(id,row_id,state,html,created_by,kind) VALUES(?,?,?,?,?,?)", id(), rid, htmlState("<p>alt</p>"), "<p>alt</p>", anna.id, "manual");
  const oldHtml = `<p>alt <a href="/api/files/${fid}">druck.png</a></p>`;
  await run("INSERT INTO row_snapshots(id,row_id,state,html,created_by,kind) VALUES(?,?,?,?,?,?)", id(), rid, htmlState(oldHtml), oldHtml, anna.id, "manual");
  await act(anna, { action: "comment.create", pageId: notes, rowId: rid, body: `Jeden Herbst prüfen /api/files/${fid}` });
  const thread = id();
  await run("INSERT INTO inline_threads(id,page_id,row_id,author_id,anchor) VALUES(?,?,?,?,?)", thread, notes, rid, anna.id, "{}");
  await run("INSERT INTO row_favorites(user_id,row_id,page_id) VALUES(?,?,?)", anna.id, rid, notes);
  // Links from a page and from another record.
  const overview = createdResult(await act(anna, { action: "page.create", spaceId: space, title: "Hausübersicht", kind: "document" })).id;
  const link = `/#page=${notes}&amp;row=${rid}`;
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", `<p><a href="${link}">Wasser</a></p>`, htmlState(`<p><a href="${link}">Wasser</a></p>`), overview);
  const other = await make("Heizung");
  const otherHtml = `<p>Siehe <a href="${link}">Wasser</a>.</p>`;
  await run("DELETE FROM row_documents WHERE row_id=?", other);
  await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", other, htmlState(otherHtml), otherHtml, "gen-2");

  const plan = await recordToPagePlan(anna, notes, rid);
  assert.equal(plan.title, "Wasser nachfüllen");
  assert.deepEqual(plan.target, { spaceId: space, parentId: parent }, "by default where the database is");
  assert.equal(plan.comments, 1);
  assert.equal(plan.versions, 2);
  assert.deepEqual(
    plan.properties.map((p) => `${p.name}: ${p.text}`),
    ["Tags: heating", "Area: House", "PARA: Resource"],
  );
  // Viewers cannot turn records into pages, nor go to a place they cannot write.
  await assert.rejects(async () => await act(ben, { action: "record.toPage", pageId: notes, rowId: rid, spaceId: space, parentId: null }), /Berechtigung/);
  await assert.rejects(async () => await recordToPagePlan(ben, notes, rid), /Berechtigung/);
  await assert.rejects(async () => await act(anna, { action: "record.toPage", pageId: notes, rowId: rid, spaceId: space, parentId: notes }), /diesen Ort/);

  const moved = await act(anna, { action: "record.toPage", pageId: notes, rowId: rid, spaceId: space, parentId: parent });
  const pageId = createdResult(moved).id;
  const page = (await one<{ title: string; icon: string; cover: string; parent_id: string; kind: string }>("SELECT title,icon,cover,parent_id,kind FROM pages WHERE id=?", pageId))!;
  assert.deepEqual({ ...page }, { title: "Wasser nachfüllen", icon: "drop", cover: "#3366ff", parent_id: parent, kind: "document" });
  const doc = (await one<{ html: string; generation: string }>("SELECT html,generation FROM documents WHERE page_id=?", pageId))!;
  assert.match(doc.html, /<strong>1,5 bar<\/strong>/);
  assert.equal(doc.generation, "gen-1", "text comments keep their anchors");
  // Properties as a list at the top, with a link to the related record.
  assert.match(doc.html, /^<ul><li><p><strong>Tags:<\/strong> heating<\/p><\/li>/);
  assert.match(doc.html, new RegExp(`<strong>Area:</strong> <a [^>]*href="/#page=${areas}&amp;row=${house}"`));
  const md = (await exportMarkdown(anna, { pageId, format: "markdown", includeSubpages: false })).bytes.toString("utf8");
  assert.match(md, /- \*\*PARA:\*\* Resource/);
  // The page refers to its own copy of the file (image, link, comment and
  // version alike); the original stays with the database, so the record in
  // the trash keeps it. Comments, text comments, versions and favourites follow.
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", fid))!.page_id, notes, "the record's file stays with the database");
  const copy = await one<{ id: string; name: string; mime: string; size: number }>("SELECT id,name,mime,size FROM files WHERE page_id=?", pageId);
  assert.ok(copy && copy.id !== fid, "the page gets a copy");
  assert.deepEqual({ name: copy.name, mime: copy.mime, size: copy.size }, { name: "druck.png", mime: "image/png", size: 9 });
  assert.equal(readFileSync(join(uploads, copy.id), "utf8"), "png-bytes");
  assert.doesNotMatch(doc.html, new RegExp(fid));
  assert.match(doc.html, new RegExp(`<img src="/api/files/${copy.id}"`));
  assert.match(doc.html, new RegExp(`<a [^>]*href="/api/files/${copy.id}"[^>]*>druck.png</a>`));
  const comment = (await one<{ page_id: string; row_id: string | null; body: string }>("SELECT page_id,row_id,body FROM comments WHERE body LIKE 'Jeden Herbst prüfen%'"))!;
  assert.deepEqual({ ...comment }, { page_id: pageId, row_id: null, body: `Jeden Herbst prüfen /api/files/${copy.id}` });
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM inline_threads WHERE id=?", thread))!.page_id, pageId);
  assert.equal((await all("SELECT 1 FROM snapshots WHERE page_id=? AND html='<p>alt</p>'", pageId)).length, 1);
  const version = (await one<{ html: string; state: Uint8Array }>("SELECT html,state FROM snapshots WHERE page_id=? AND html LIKE '%druck.png%'", pageId))!;
  assert.match(version.html, new RegExp(`href="/api/files/${copy.id}"`));
  assert.ok(Buffer.from(version.state).toString("latin1").includes(copy.id), "the version's state refers to the copy too");
  assert.ok(await one("SELECT 1 FROM favorites WHERE user_id=? AND page_id=?", anna.id, pageId));
  // Links point to the page now, from pages and records.
  assert.match((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", overview))!.html, new RegExp(`href="/#page=${pageId}"`));
  assert.match((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", other))!.html, new RegExp(`href="/#page=${pageId}"`));
  // The record is in the trash and can come back.
  assert.equal(await one("SELECT 1 FROM rows WHERE id=?", rid), undefined);
  await act(anna, { action: "row.trash.restore", trashId: rid });
  assert.ok(await one("SELECT 1 FROM rows WHERE id=? AND page_id=?", rid, notes));
  // Back from the trash, the record still has its file and its original text.
  assert.match((await one<{ content: string }>("SELECT content FROM rows WHERE id=?", rid))!.content, new RegExp(`/api/files/${fid}`));
  assert.equal((await one<{ page_id: string }>("SELECT page_id FROM files WHERE id=?", fid))!.page_id, notes);
  assert.equal(readFileSync(join(uploads, fid), "utf8"), "png-bytes");

  // Without properties: the content stays as it is; the top of the space works too.
  const plain = await make("Ohne Eigenschaften");
  const bare = createdResult(await act(anna, { action: "record.toPage", pageId: notes, rowId: plain, spaceId: space, parentId: null, keepProperties: false })).id;
  assert.doesNotMatch((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", bare))!.html, /PARA/);
  assert.equal((await one<{ parent_id: string | null }>("SELECT parent_id FROM pages WHERE id=?", bare))!.parent_id, null);
});

test("the capture target changes and is cleared again (one row per person and workspace)", async () => {
  const first = await newDatabase("Eingang A");
  const second = await newDatabase("Eingang B");
  await act(anna, { action: "capture.target", pageId: first });
  await act(anna, { action: "capture.target", pageId: second });
  assert.equal((await captureTargets(anna, wid)).default, second);
  const stored = async () => (await one<{ n: number }>("SELECT COUNT(*) n FROM capture_targets WHERE user_id=? AND workspace_id=?", anna.id, wid))!.n;
  assert.equal(Number(await stored()), 1);
  await act(anna, { action: "capture.target", pageId: null });
  assert.equal((await captureTargets(anna, wid)).default, null);
  assert.equal(Number(await stored()), 0);
});
