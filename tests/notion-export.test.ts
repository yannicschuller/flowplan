import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Field } from "../modules/shared/types";
import { jsonMembers, parsedJson, type JsonMembers, type JsonValue } from "../modules/shared/json-value";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-notion-export-"));
const { one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, database } = await import("../modules/api/api");
const { exportArchive, readZip, archiveSchema } = await import("../modules/import-export/archive");
const { replaceRowDocument } = await import("../modules/document-model/row-document");
const { htmlState } = await import("../modules/document-model/document-server");
const { exportToNotion } = await import("../modules/import-export/exporters/notion-export");
const { parseNotionApi } = await import("../modules/import-export/importers/notion-api");
const { importFileData } = await import("../modules/import-export/importers/types");
const { notionMock } = await import("./helpers/notion.test-utils");

// The export to Notion against an in-memory Notion (tests/helpers/notion.test-utils.ts):
// a workspace goes there and comes back through the Notion import, with its
// pages, text, databases, properties, relations and files.

const TOKEN = "ntn_" + "T0k3nS3cr3t".repeat(4);
const mock = await notionMock(TOKEN);
after(() => mock.close());
const options = { base: mock.base, minIntervalMs: 0, sleep: async () => {} };

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Pilot", "pilot@example.test");
const owner: Identity = { id: uid, name: "Pilot", email: "pilot@example.test", disabled: 0, created_at: "", groups: [], isAdmin: false };
const wid = await createWorkspace(owner.id, "Pilot workspace");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!;
const create = async (title: string, extra: Record<string, JsonValue | undefined> = {}) =>
  createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space.id, title, ...extra }));

const guide = await create("Guide");
const child = await create("Child page", { parentId: guide.id });
const projects = await create("Projects", { parentId: guide.id, kind: "database" });
const tasks = await create("Tasks", { parentId: guide.id, kind: "database" });

// A small PNG, uploaded to the guide.
const png = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082",
  "hex",
);
const fid = id();
mkdirSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads"), { recursive: true });
writeFileSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads", fid), png);
await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, guide.id, "dot.png", "image/png", png.length, owner.id);

const html = [
  "<h1>Pilot guide</h1>",
  `<p>Some <strong>bold</strong>, <em>italic</em> and <a href="https://example.com">a link</a> to <a href="/#page=${child.id}">the child</a>.</p>`,
  "<ul><li><p>First</p><ul><li><p>Nested</p></li></ul></li><li><p>Second</p></li></ul>",
  "<ol><li><p>One</p></li><li><p>Two</p></li></ol>",
  '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Done task</p></li><li data-type="taskItem" data-checked="false"><p>Open task</p></li></ul>',
  '<pre><code class="language-ts">const answer = 42;</code></pre>',
  "<blockquote><p>Quoted</p></blockquote>",
  "<table><tbody><tr><th><p>Name</p></th><th><p>Value</p></th></tr><tr><td><p>A</p></td><td><p>1</p></td></tr></tbody></table>",
  `<img src="/api/files/${fid}" alt="Dot">`,
  "<hr>",
  "<p>The end</p>",
].join("");
await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), guide.id);

// Projects: one property of each kind; Tasks point at Projects.
const projectsDb = await database(projects.id);
const title = projectsDb.fields[0];
const projectFields: Field[] = [
  title,
  { id: "status", name: "Status", type: "select", options: ["Planned", "Running"] },
  { id: "tags", name: "Tags", type: "multiselect", options: ["Web", "Mobile"] },
  { id: "due", name: "Due", type: "date" },
  { id: "done", name: "Done", type: "checkbox" },
  { id: "budget", name: "Budget", type: "number" },
  { id: "site", name: "Site", type: "url" },
  { id: "score", name: "Score", type: "formula", formula: "prop(\"Budget\") * 2" },
];
await command(owner, { action: "database.update", pageId: projects.id, version: projectsDb.version, fields: projectFields, views: projectsDb.views });
const tasksDb = await database(tasks.id);
await command(owner, {
  action: "database.update",
  pageId: tasks.id,
  version: tasksDb.version,
  fields: [tasksDb.fields[0], { id: "project", name: "Project", type: "relation", relationPage: projects.id }],
  views: tasksDb.views,
});
const website = createdResult(await command(owner, {
  action: "row.create",
  pageId: projects.id,
  cells: { [title.id]: "Website", status: "Running", tags: ["Web", "Mobile"], due: "2026-12-24", done: true, budget: 1200, site: "https://example.com" },
}));
await command(owner, { action: "row.create", pageId: projects.id, cells: { [title.id]: "App", status: "Planned" } });
await replaceRowDocument(website.id, "<h2>Kick-off</h2><p>Notes of the record</p>", owner.id);
await create("Meeting notes", { parentId: projects.id, parentRowId: website.id });
await command(owner, { action: "row.create", pageId: tasks.id, cells: { [tasksDb.fields[0].id]: "Design", project: [website.id] } });

const zip = await readZip(await exportArchive(owner, wid));
const archive = archiveSchema.parse(JSON.parse(zip.get("flowplan.json")!.toString("utf8")));
const result = await exportToNotion(TOKEN, mock.rootId, archive, { ...options, fileData: (fileId) => zip.get(`files/${fileId}`) });

const byTitle = (name: string) => [...mock.pages.values()].find((p) => mock.titleOf(p) === name);
const plainTexts = z.array(z.object({ plain_text: z.string() }));
const databaseNamed = (name: string) => [...mock.databases.values()].find((d) => plainTexts.parse(d.title).map((t) => t.plain_text).join("") === name);
const idOf = (item: JsonMembers | undefined) => z.string().parse(item?.id);
const titleIn = (block: JsonMembers, kind: "child_page" | "child_database") => z.object({ title: z.string() }).optional().parse(block[kind])?.title;
const richTextIn = (block: JsonMembers, kind: string) =>
  z.object({ rich_text: z.array(z.object({ plain_text: z.string(), href: z.string().nullable(), annotations: z.object({ bold: z.boolean() }) })) }).parse(block[kind]).rich_text;
const recordValues = z.object({
  Status: z.object({ select: z.object({ name: z.string() }) }),
  Tags: z.object({ multi_select: z.array(z.object({ name: z.string() })) }),
  Due: z.object({ date: z.object({ start: z.string() }) }),
  Done: z.object({ checkbox: z.boolean() }),
  Budget: z.object({ number: z.number() }),
});

test("the export creates the page tree below the chosen page", () => {
  assert.equal(result.databases, 2);
  assert.equal(result.records, 3);
  assert.equal(result.files, 1);
  const root = mock.childrenOf(mock.rootId);
  assert.equal(root.length, 1);
  assert.match(titleIn(root[0], "child_page") ?? "", /^Pilot workspace \(Flowplan \d{4}-\d{2}-\d{2}\)$/);
  const guidePage = byTitle("Guide")!;
  const kids = mock.childrenOf(idOf(guidePage)).filter((b) => b.type === "child_page" || b.type === "child_database");
  assert.deepEqual(
    kids.map((b) => titleIn(b, "child_page") || titleIn(b, "child_database")).sort(),
    ["Child page", "Projects", "Tasks"],
  );
});

test("document blocks keep their kind, marks and links", () => {
  const blocks = mock.childrenOf(idOf(byTitle("Guide"))).filter((b) => b.type !== "child_page" && b.type !== "child_database");
  assert.deepEqual(
    blocks.map((b) => b.type),
    ["heading_1", "paragraph", "bulleted_list_item", "bulleted_list_item", "numbered_list_item", "numbered_list_item", "to_do", "to_do", "code", "quote", "table", "image", "divider", "paragraph"],
  );
  const paragraph = richTextIn(blocks[1], "paragraph");
  assert.ok(paragraph.some((t) => t.annotations.bold && t.plain_text === "bold"));
  assert.ok(paragraph.some((t) => t.href === "https://example.com"));
  // The link to another page points at its Notion page.
  const childPage = byTitle("Child page")!;
  assert.ok(paragraph.some((t) => t.href === `https://www.notion.so/${idOf(childPage).replaceAll("-", "")}`));
  assert.equal(richTextIn(mock.childrenOf(idOf(blocks[2]))[0], "bulleted_list_item")[0].plain_text, "Nested");
  assert.deepEqual(blocks.filter((b) => b.type === "to_do").map((b) => z.object({ checked: z.boolean() }).parse(b.to_do).checked), [true, false]);
  assert.equal(z.object({ language: z.string() }).parse(blocks[8].code).language, "typescript");
  assert.equal(z.object({ has_column_header: z.boolean() }).parse(blocks[10].table).has_column_header, true);
  assert.equal(mock.childrenOf(idOf(blocks[10])).length, 2);
  assert.deepEqual([...mock.uploads.values()][0].data, png);
});

test("databases get typed properties, records their values and relations", () => {
  const db = databaseNamed("Projects")!;
  const types = Object.fromEntries(Object.values(z.record(z.string(), z.looseObject({ name: z.string(), type: z.string() })).parse(db.properties)).map((p) => [p.name, p.type]));
  assert.deepEqual(types, { [title.name]: "title", Status: "select", Tags: "multi_select", Due: "date", Done: "checkbox", Budget: "number", Site: "url" });
  assert.ok(result.notes.some((n) => n.kind === "property" && /Score – formula/.test(n.detail)));
  const site = [...mock.pages.values()].find((p) => jsonMembers(p.parent).database_id === db.id && mock.titleOf(p) === "Website");
  const values = recordValues.parse(site?.properties);
  assert.equal(values.Status.select.name, "Running");
  assert.deepEqual(values.Tags.multi_select.map((o) => o.name), ["Web", "Mobile"]);
  assert.equal(values.Due.date.start, "2026-12-24");
  assert.equal(values.Done.checkbox, true);
  assert.equal(values.Budget.number, 1200);
  assert.equal(mock.childrenOf(idOf(site)).find((b) => b.type !== "child_page")!.type, "heading_2");
  const design = [...mock.pages.values()].find((p) => mock.titleOf(p) === "Design");
  assert.deepEqual(z.object({ Project: z.object({ relation: z.array(parsedJson) }) }).parse(design?.properties).Project.relation, [{ id: idOf(site) }]);
  // A page below a record sits below the record's Notion page.
  assert.deepEqual(mock.childrenOf(idOf(site)).filter((b) => b.type === "child_page").map((b) => titleIn(b, "child_page")), ["Meeting notes"]);
});

test("what went to Notion comes back through the Notion import", async () => {
  const tree = await parseNotionApi(TOKEN, [{ id: result.root, kind: "page" }], { ...options, tmpDir: mkdtempSync(join(tmpdir(), "notion-back-")) });
  try {
    const titles = tree.pages.map((p) => p.title);
    for (const name of ["Guide", "Child page", "Projects", "Tasks"]) assert.ok(titles.includes(name), name);
    const back = tree.pages.find((p) => p.title === "Guide")!;
    for (const text of ["Pilot guide", "bold", "Nested", "Done task", "const answer = 42;", "Quoted", "The end"]) assert.ok(back.html.includes(text), text);
    assert.match(back.html, /data-type="taskItem" data-checked="true"/);
    assert.match(back.html, /<table>/);
    const image = [...tree.files.values()].find((f) => f.mime === "image/png");
    assert.ok(image && importFileData(image).equals(png));
    const db = tree.pages.find((p) => p.title === "Projects")!.database!;
    const types = Object.fromEntries(db.fields.map((f) => [f.name, f.type]));
    assert.equal(types.Status, "select");
    assert.equal(types.Tags, "multiselect");
    assert.equal(types.Due, "date");
    assert.equal(types.Done, "checkbox");
    assert.equal(types.Budget, "number");
    assert.equal(types.Site, "url");
    const name = db.fields.find((f) => f.name === title.name)!;
    const row = db.rows.find((r) => r.cells[name.id] === "Website")!;
    assert.equal(row.cells[db.fields.find((f) => f.name === "Status")!.id], "Running");
    assert.equal(row.cells[db.fields.find((f) => f.name === "Budget")!.id], 1200);
    assert.match(row.html, /Kick-off/);
    const taskDb = tree.pages.find((p) => p.title === "Tasks")!.database!;
    assert.equal(taskDb.fields.find((f) => f.name === "Project")!.type, "relation");
  } finally {
    tree.close?.();
  }
});
