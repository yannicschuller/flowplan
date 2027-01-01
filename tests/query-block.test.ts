// The query block (#808): its stored configuration (schema, sanitizer,
// defaults), the results for each reader with their own rights (pages,
// records, collections, archived pages left out, sorting, grouping, caps),
// the tasks mode and its filters, ticking a task off at its source, and the
// exports, which show the results as a static list or table.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-query-block-"));
process.env.APP_URL = "https://flowplan.example.test";
const { one, run, id, sql, transaction } = await import("../lib/db");
const { statementsOf } = await import("./helpers/statements");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, database: schemaOf } = await import("../lib/api");
const { cleanHtml, htmlJson, jsonHtml, htmlState } = await import("../lib/document-server");
const { documentSchema } = await import("../lib/document-schema");
const { BLOCK_ID_TYPES } = await import("../lib/block-ids");
const { htmlToMarkdown } = await import("../lib/markdown");
const { documentXhtml } = await import("../lib/export-xhtml");
const { runQueryBlock, queryBlockOptions } = await import("../lib/query-block-server");
const { expandQueryBlocks, queryResultHtml } = await import("../lib/query-block-export");
const { normalizeQueryConfig, serializeQueryConfig, cleanQueryAttribute, defaultQueryConfig, QUERY_BLOCK_MAX, QUERY_CONFIG_MAX } = await import("../lib/query-block");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const anna = await account("Anna"),
  ben = await account("Ben"),
  vera = await account("Vera");
const wid = await createWorkspace(anna.id, "Agentur");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, vera.id, "viewer");
type Result = { id: string } & Record<string, unknown>;
const act = async (input: Record<string, unknown>, as = anna) => (await command(as, input)) as Result;
const team = (await bootstrap(anna, wid)).spaces[0].id;
const secret = (await act({ action: "space.create", workspaceId: wid, name: "Leitung", private: true })).id;
const page = async (title: string, spaceId = team, kind = "document", parentId?: string, as = anna) =>
  (await act({ action: "page.create", workspaceId: wid, spaceId, title, kind, ...(parentId ? { parentId } : {}) }, as)).id;
const tag = async (pageId: string, tags: string[]) => await act({ action: "page.properties", pageId, addTags: tags });
const sync = async (pageId: string, html: string, as = anna) => {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(as, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
};
const task = (text: string, attrs = "") => `<li data-type="taskItem" data-checked="false"${attrs}><p>${text}</p></li>`;
const done = (text: string) => `<li data-type="taskItem" data-checked="true"><p>${text}</p></li>`;
const mention = (user: Identity) => `<span data-mention="${user.id}" class="mention">@${user.name}</span>`;
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const today = day(0);

// Pages: tagged, one in a private space, one archived, a page property.
await act({ action: "property.save", workspaceId: wid, name: "Phase", type: "select", options: ["Plan", "Bau"], spaceId: null });
const host = await page("Übersicht");
const angebot = await page("Angebot Müller");
await tag(angebot, ["Kunde", "Offen"]);
await act({ action: "page.properties", pageId: angebot, values: { Phase: "Bau" } });
const rechnung = await page("Rechnung Müller");
await tag(rechnung, ["Kunde"]);
await act({ action: "page.properties", pageId: rechnung, values: { Phase: "Plan" } });
const geheim = await page("Gehaltsliste", secret);
await tag(geheim, ["Kunde"]);
const alt = await page("Altes Angebot");
await tag(alt, ["Kunde"]);
await act({ action: "page.archive", pageId: alt });
// A task database with a priority and a private record.
const tasksDb = await page("Aufgaben", team, "database");
await act({
  action: "database.update",
  pageId: tasksDb,
  version: (await schemaOf(tasksDb)).version,
  fields: [
    { id: "title", name: "Title", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["Open", "Done"] },
    { id: "who", name: "Assignee", type: "person" },
    { id: "due", name: "Due", type: "date" },
    { id: "prio", name: "Priority", type: "select", options: ["High", "Medium", "Low"] },
  ],
  views: (await schemaOf(tasksDb)).views,
});
await tag(tasksDb, ["Kunde"]);
const record = async (cells: Record<string, unknown>) => (await act({ action: "row.create", pageId: tasksDb, cells })).id;
await record({ title: "Kunde anrufen", status: "Open", who: ben.id, due: day(-2), prio: "High" });
await record({ title: "Bericht", status: "Open", who: anna.id, due: day(20), prio: "Low" });
const privat = await record({ title: "Privat: Kündigung", status: "Open", who: anna.id, prio: "High" });
await act({ action: "row.access", pageId: tasksDb, rowId: privat, access: "private", grants: [] });
await record({ title: "Erledigter Eintrag", status: "Done", who: ben.id });

const items = async (config: Record<string, unknown>, as = anna, limit?: number) => {
  const result = await runQueryBlock(as, host, JSON.stringify({ v: 1, ...config }), { today, limit });
  assert.equal(result.mode, "items");
  return result as Extract<Awaited<ReturnType<typeof runQueryBlock>>, { mode: "items" }>;
};
const tasks = async (filter: Record<string, unknown>, as = anna, extra: Record<string, unknown> = {}) => {
  const result = await runQueryBlock(as, host, JSON.stringify({ v: 1, mode: "tasks", ...extra, tasks: filter }), { today });
  assert.equal(result.mode, "tasks");
  return result as Extract<Awaited<ReturnType<typeof runQueryBlock>>, { mode: "tasks" }>;
};
const titles = (list: { title: string; rowId?: string }[]) => list.map((i) => (i.rowId ? `row:${i.title}` : i.title));

test("configuration: defaults, wrong values, limits and the sanitizer", () => {
  const fresh = normalizeQueryConfig("");
  assert.deepEqual(fresh, defaultQueryConfig());
  assert.equal(fresh.v, 1);
  const odd = normalizeQueryConfig({
    mode: "items",
    display: "chart",
    limit: 1000,
    sort: "prop:  Phase ",
    group: "nonsense",
    columns: ["updated", "prop:Phase", "prop:Phase", "<script>", "creator"],
    collection: "not-a-uuid",
    query: "#Kunde\u0000",
    script: "alert(1)",
  });
  assert.equal(odd.display, "list");
  assert.equal(odd.limit, 10);
  assert.equal(odd.sort, "prop:Phase");
  assert.equal(odd.group, "none");
  assert.deepEqual(odd.columns, ["updated", "prop:Phase", "creator"]);
  assert.equal(odd.collection, "");
  assert.equal(odd.query, "#Kunde");
  assert.equal("script" in odd, false);
  // Task filters: unknown assignees and scopes without an id fall back.
  const t = normalizeQueryConfig({ mode: "tasks", sort: "title", tasks: { assignee: "Robert'); DROP", scope: "space", due: "range", from: "2026-01-01", to: "x" } });
  assert.equal(t.sort, "due");
  assert.equal(t.tasks.assignee, "me");
  assert.deepEqual([t.tasks.scope, t.tasks.scopeId], ["space", ""]);
  assert.deepEqual([t.tasks.due, t.tasks.from, t.tasks.to], ["range", "2026-01-01", ""]);
  // Stored within its maximum, also with a long query.
  assert.ok(serializeQueryConfig({ ...defaultQueryConfig(), query: "x".repeat(5000) }).length <= QUERY_CONFIG_MAX);
  assert.equal(cleanQueryAttribute("{broken"), serializeQueryConfig(defaultQueryConfig()));
  assert.equal(cleanQueryAttribute(""), "");
});

test("schema: the block keeps its configuration through storage; the sanitizer cleans it", () => {
  const schema = documentSchema();
  const config = serializeQueryConfig({ ...defaultQueryConfig(), query: "#Kunde", display: "table" });
  const stored = `<div data-query-block="${config.replace(/"/g, "&quot;")}" class="query-block-placeholder" data-block-id="q1234567"></div>`;
  const node = schema.nodeFromJSON(htmlJson(cleanHtml(stored)));
  const block = node.firstChild!;
  assert.equal(block.type.name, "queryBlock");
  assert.equal(block.attrs.blockId, "q1234567");
  assert.deepEqual(normalizeQueryConfig(block.attrs.config), normalizeQueryConfig(config));
  const html = jsonHtml(node.toJSON());
  assert.match(html, /data-query-block=/);
  // No results in the stored HTML: a published page shows nothing there.
  assert.doesNotMatch(html, /Kunde<\/|<li/);
  // Rubbish in the attribute becomes a valid configuration; elsewhere it goes.
  const dirty = cleanHtml(`<div data-query-block='{"mode":"tasks","tasks":{"assignee":"<img src=x>"},"evil":1}'></div><p data-query-block="x">a</p>`);
  const kept = /data-query-block="([^"]*)"/.exec(dirty)![1].replace(/&quot;/g, '"');
  assert.equal(normalizeQueryConfig(kept).tasks.assignee, "me");
  assert.doesNotMatch(kept, /evil|img/);
  assert.match(dirty, /<p>a<\/p>/);
  assert.ok((BLOCK_ID_TYPES as readonly string[]).includes("queryBlock"));
});

test("pages and records of a filter, as each reader may read them; archived pages stay out", async () => {
  const all = await items({ query: "#Kunde -type:record", sort: "title", dir: "asc" });
  assert.deepEqual(titles(all.items), ["Aufgaben", "Angebot Müller", "Gehaltsliste", "Rechnung Müller"].sort((a, b) => a.localeCompare(b, "de")));
  // Vera does not see the private space.
  assert.deepEqual(titles((await items({ query: "#Kunde -type:record", sort: "title", dir: "asc" }, vera)).items), ["Angebot Müller", "Aufgaben", "Rechnung Müller"]);
  // Records: the private one only for Anna.
  const records = async (as: Identity) => titles((await items({ query: "type:record", sort: "title", dir: "asc" }, as)).items);
  assert.ok((await records(anna)).includes("row:Privat: Kündigung"));
  assert.ok(!(await records(ben)).includes("row:Privat: Kündigung"));
  assert.ok(!titles(all.items).includes("Altes Angebot"));
  // Not configured yet: nothing, and said so.
  const fresh = await runQueryBlock(anna, host, "", {});
  assert.equal(fresh.mode === "items" && fresh.configured, false);
  // A reader who may not read the page with the block gets nothing at all.
  const hidden = await page("Leitung intern", secret);
  await assert.rejects(async () => await runQueryBlock(vera, hidden, JSON.stringify({ query: "#Kunde" })), /nicht gefunden|Berechtigung|Kein Zugriff/i);
});

test("columns, sorting, grouping and the limit with “more”", async () => {
  const table = await items({ query: "#Kunde type:document", display: "table", columns: ["prop:Phase", "tags", "space"], sort: "prop:Phase", dir: "asc" });
  assert.deepEqual(table.items.map((i) => [i.title, i.values.Phase ?? ""]), [
    ["Angebot Müller", "Bau"],
    ["Rechnung Müller", "Plan"],
    ["Gehaltsliste", ""],
  ]);
  assert.deepEqual(table.items[0].tags, ["Kunde", "Offen"]);
  const bySpace = await items({ query: "#Kunde -type:record", group: "space", sort: "title", dir: "asc" });
  assert.deepEqual(bySpace.groups.map((g) => [g.key, g.count]), [["Leitung", 1], [bySpace.items.find((i) => i.title === "Angebot Müller")!.space, 3]].sort((a, b) => String(a[0]).localeCompare(String(b[0]), "de")));
  // Entries come in their groups' order.
  const order = bySpace.groups.map((g) => g.key);
  assert.deepEqual(bySpace.items.map((i) => order.indexOf(i.group)), [...bySpace.items.map((i) => order.indexOf(i.group))].sort());
  const limited = await items({ query: "#Kunde -type:record", limit: 10 }, anna, 2);
  assert.equal(limited.items.length, 2);
  assert.equal(limited.more, true);
  assert.equal(limited.total, 4);
  // The limit never goes past the cap.
  const capped = await items({ query: "#Kunde" }, anna, 10_000);
  assert.ok(capped.items.length <= QUERY_BLOCK_MAX);
});

test("a collection as the source: shared ones for everyone, private ones only for their creator", async () => {
  const shared = (await act({ action: "collection.create", workspaceId: wid, name: "Kunden", query: "#Kunde type:document", shared: true })).id;
  const own = (await act({ action: "collection.create", workspaceId: wid, name: "Meine", query: "#Offen" })).id;
  const viaShared = await items({ source: "collection", collection: shared, sort: "title", dir: "asc" }, ben);
  assert.deepEqual(viaShared.collection, { id: shared, name: "Kunden" });
  assert.deepEqual(titles(viaShared.items), ["Angebot Müller", "Rechnung Müller"]);
  assert.deepEqual(titles((await items({ source: "collection", collection: own })).items), ["Angebot Müller"]);
  const foreign = await items({ source: "collection", collection: own }, ben);
  assert.equal(foreign.missing, true);
  assert.deepEqual(foreign.items, []);
  // The settings offer each reader their own collections.
  const options = await queryBlockOptions(ben, host);
  assert.deepEqual(options.collections.map((c) => c.name), ["Kunden"]);
  assert.ok(!options.spaces.some((s) => s.name === "Leitung"));
  assert.ok(!options.pages.some((p) => p.title === "Gehaltsliste" || p.title === "Altes Angebot"));
});

// Tasks in documents: Ben's, Anna's, a done one, one in a sub-page, one in
// the private space and one in an archived page.
const sprint = await page("Sprint", team, "document", host);
await tag(sprint, ["Projekt"]);
await sync(
  sprint,
  `<ul data-type="taskList">${task(`Angebot schreiben ${mention(ben)}`, ` data-due="${day(-1)}"`)}${task(`Rechnung prüfen ${mention(anna)}`, ` data-due="${today}"`)}${task("Ohne Person", ` data-due="${day(3)}"`)}${done(`Erledigt ${mention(ben)}`)}</ul>`,
);
const elsewhere = await page("Woanders");
await sync(elsewhere, `<ul data-type="taskList">${task(`Später ${mention(ben)}`, ` data-due="${day(30)}"`)}</ul>`);
const secretTasks = await page("Geheime Aufgaben", secret);
await sync(secretTasks, `<ul data-type="taskList">${task(`Geheim ${mention(ben)}`)}</ul>`);
const oldTasks = await page("Alte Aufgaben");
await sync(oldTasks, `<ul data-type="taskList">${task(`Archiviert ${mention(ben)}`)}</ul>`);
await act({ action: "page.archive", pageId: oldTasks });
const texts = (list: { text: string }[]) => list.map((t) => t.text).sort();

test("tasks: by assignee, status and source, with each reader's rights", async () => {
  assert.deepEqual(texts((await tasks({ assignee: "me", sources: "documents" }, ben)).tasks), ["Angebot schreiben @Ben", "Später @Ben"]);
  // Anna sees Ben's tasks in the private space; Ben does not (not his space).
  assert.deepEqual(texts((await tasks({ assignee: ben.id, sources: "documents" })).tasks), ["Angebot schreiben @Ben", "Geheim @Ben", "Später @Ben"]);
  assert.deepEqual(texts((await tasks({ assignee: ben.id, sources: "documents" }, vera)).tasks), ["Angebot schreiben @Ben", "Später @Ben"]);
  assert.deepEqual(texts((await tasks({ assignee: "none", sources: "documents" })).tasks), ["Ohne Person"]);
  assert.deepEqual(texts((await tasks({ assignee: ben.id, status: "done", sources: "documents" })).tasks), ["Erledigt @Ben"]);
  // Records of the task database: open ones, the private one only for Anna.
  assert.deepEqual(texts((await tasks({ assignee: "any", sources: "databases" })).tasks), ["Bericht", "Kunde anrufen", "Privat: Kündigung"]);
  assert.deepEqual(texts((await tasks({ assignee: "any", sources: "databases" }, ben)).tasks), ["Bericht", "Kunde anrufen"]);
  // Vera reads but may not tick off.
  assert.ok((await tasks({ assignee: "any" }, vera)).tasks.every((t) => !t.editable));
  assert.ok((await tasks({ assignee: "me" }, ben)).tasks.every((t) => t.editable));
  // Archived pages stay out.
  assert.ok(!texts((await tasks({ assignee: "any", status: "all" })).tasks).includes("Archiviert @Ben"));
});

test("tasks: due ranges, scope, tag, priority, grouping", async () => {
  const due = async (filter: Record<string, unknown>) => texts((await tasks({ assignee: "any", ...filter })).tasks);
  assert.deepEqual(await due({ due: "overdue" }), ["Angebot schreiben @Ben", "Kunde anrufen"]);
  assert.deepEqual(await due({ due: "today" }), ["Angebot schreiben @Ben", "Kunde anrufen", "Rechnung prüfen @Anna"]);
  assert.deepEqual(await due({ due: "week" }), ["Angebot schreiben @Ben", "Kunde anrufen", "Ohne Person", "Rechnung prüfen @Anna"]);
  assert.deepEqual(await due({ due: "range", from: day(10), to: day(40) }), ["Bericht", "Später @Ben"]);
  // This page with its sub-pages: the sprint below the overview.
  assert.deepEqual(await due({ scope: "this" }), ["Angebot schreiben @Ben", "Ohne Person", "Rechnung prüfen @Anna"]);
  assert.deepEqual(await due({ scope: "space", scopeId: secret }), ["Geheim @Ben"]);
  assert.deepEqual(await due({ tag: "Projekt" }), ["Angebot schreiben @Ben", "Ohne Person", "Rechnung prüfen @Anna"]);
  assert.deepEqual(await due({ tag: "Kunde" }), ["Bericht", "Kunde anrufen", "Privat: Kündigung"]);
  // A priority: only records of a database with one.
  assert.deepEqual(await due({ priority: "high" }), ["Kunde anrufen", "Privat: Kündigung"]);
  assert.deepEqual(await due({ priority: "low" }), ["Bericht"]);
  const grouped = await tasks({ assignee: "any", sources: "documents" }, anna, { group: "due" });
  assert.deepEqual(
    grouped.groups.map((g) => g.key),
    ["overdue", "today", "upcoming", "none"].filter((k) => grouped.tasks.some((t) => t.group === k)),
  );
  // Sorted by due date: overdue first.
  assert.equal(grouped.tasks[0].text, "Angebot schreiben @Ben");
});

test("ticking a task in the block ticks it at its source", async () => {
  const before = (await tasks({ assignee: "me", sources: "documents", scope: "this" }, anna)).tasks;
  const target = before.find((t) => t.text === "Rechnung prüfen @Anna")!;
  assert.equal(target.kind, "doc");
  await act({ action: "task.update", pageId: target.pageId, rowId: target.rowId, index: target.index, text: target.text, checked: true });
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", sprint))!.html;
  assert.match(html, /data-checked="true"[^>]*>(?:(?!<\/li>).)*Rechnung prüfen/s);
  assert.ok(!(await tasks({ assignee: "me", sources: "documents" })).tasks.some((t) => t.text === "Rechnung prüfen @Anna"));
  assert.ok((await tasks({ assignee: "me", sources: "documents", status: "done" })).tasks.some((t) => t.text === "Rechnung prüfen @Anna"));
});

test("exports: the current results as a static list or table, per reader", async () => {
  const config = serializeQueryConfig({ ...defaultQueryConfig(), query: "#Kunde type:document", display: "table", columns: ["prop:Phase"], sort: "title", dir: "asc", title: "Kundenseiten" });
  const stored = jsonHtml(documentSchema().nodeFromJSON(htmlJson(cleanHtml(`<p>Vorher</p><div data-query-block="${config.replace(/"/g, "&quot;")}"></div><p>Nachher</p>`))).toJSON());
  const forAnna = await expandQueryBlocks(anna, (await one("SELECT * FROM pages WHERE id=?", host))!, stored);
  assert.doesNotMatch(forAnna, /data-query-block/);
  assert.match(forAnna, /<strong>Kundenseiten<\/strong>/);
  assert.match(forAnna, /<table>.*Phase.*Angebot Müller.*Bau.*Gehaltsliste.*Rechnung Müller.*Plan.*<\/table>/s);
  const forVera = await expandQueryBlocks(vera, (await one("SELECT * FROM pages WHERE id=?", host))!, stored);
  assert.doesNotMatch(forVera, /Gehaltsliste/);
  // Markdown and XHTML read it like any table.
  const markdown = htmlToMarkdown(cleanHtml(forAnna), { url: (u) => u, linked: () => null });
  assert.match(markdown, /\| Title \| Phase \||\| Titel \| Phase \|/);
  assert.match(markdown, /Angebot Müller/);
  const xhtml = documentXhtml(cleanHtml(forVera), { url: (u) => u, image: () => null });
  assert.match(String(xhtml), /Angebot Müller/);
  // Not expanded (e.g. a Git sync): a note instead of results.
  assert.match(htmlToMarkdown(stored, { url: (u) => u, linked: () => null }), /Abfrage \(nur in Flowplan\)|Query \(only in Flowplan\)/);
  // Tasks as a task list.
  const taskHtml = queryResultHtml(normalizeQueryConfig({ mode: "tasks" }), await runQueryBlock(ben, host, { mode: "tasks", tasks: { assignee: "me", sources: "documents" } }, { today }));
  assert.match(taskHtml, /<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Angebot schreiben @Ben – Sprint/);
  // One request evaluates the same block once.
  const memo = new Map();
  await expandQueryBlocks(anna, (await one("SELECT * FROM pages WHERE id=?", host))!, stored + stored, memo);
  assert.equal(memo.size, 1);
});

test("a workspace full of other tasks hides none the block asks for: the limit counts what fits", async () => {
  // 1,100 open records in an older database and 20,480 tasks in one text.
  const big = await page("Altdaten", team, "database");
  const fields = JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", tasksDb))!.fields) as { id: string }[];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), big);
  await run("UPDATE pages SET created_at='2000-01-01 00:00:00' WHERE id=?", big);
  const add = (cells: Record<string, unknown>, position: number) =>
    run("INSERT INTO rows(id,page_id,cells,position,created_by,content) VALUES(?,?,?,?,?,?)", id(), big, JSON.stringify(cells), position, anna.id, "<p>Text</p>");
  await transaction(async () => {
    for (let i = 0; i < 1100; i++) await add({ title: `Alt ${i}`, status: i % 2 ? "Done" : "Open", who: vera.id, due: day(5), prio: "Low" }, i);
    for (let i = 0; i < 1100; i++) await add({ title: `Offen ${i}`, status: "Open", who: vera.id }, 2000 + i);
    // Due by its time of day in the reader's zone; a status that only names the other.
    await add({ title: "Ganz hinten", status: "Open", who: [ben.id, vera.id], due: `${day(0)}T09:30`, prio: "High" }, 9000);
    await add({ title: 'Sagt "status":"Done"', status: "Open", who: ben.id }, 9001);
  });
  const notes = await page("Notizen", team);
  await run("INSERT INTO doc_tasks(id,page_id,row_id,idx,text,checked,assignee,due,workspace_id,updated_at) VALUES(?,?,'',0,'Viele',0,NULL,NULL,?,0)", id(), notes, wid);
  for (let n = 1; n < 20480; n *= 2)
    await run(
      `INSERT INTO doc_tasks(id,page_id,row_id,idx,text,checked,assignee,due,workspace_id,updated_at) SELECT ${sql.randomHex()},page_id,row_id,idx+?,text,checked,assignee,due,workspace_id,updated_at FROM doc_tasks WHERE page_id=?`,
      n,
      notes,
    );
  // The last page by id: beyond the limit when it was cut before the conditions.
  const last = "ffffffff-ffff-4fff-bfff-ffffffffffff";
  await run("INSERT INTO pages(id,workspace_id,space_id,title,kind,created_by) VALUES(?,?,?,?,'document',?)", last, wid, team, "Zuletzt", anna.id);
  for (const person of [ben.id, vera.id])
    await run("INSERT INTO doc_tasks(id,page_id,row_id,idx,text,checked,assignee,due,workspace_id,updated_at) VALUES(?,?,'',0,'Am Ende',0,?,?,?,0)", id(), last, person, day(0), wid);

  const mine = await tasks({ assignee: "me", due: "today" }, ben);
  assert.ok(["Am Ende", "Ganz hinten", "Kunde anrufen"].every((t) => texts(mine.tasks).includes(t)), texts(mine.tasks).join());
  assert.equal(mine.capped, false);
  // With everyone it is given to.
  for (const t of ["Am Ende", "Ganz hinten"]) assert.deepEqual(mine.tasks.find((x) => x.text === t)!.assignees.map((a) => a.name).sort(), ["Ben", "Vera"]);
  assert.ok(texts((await tasks({ assignee: "me", sources: "databases" }, ben)).tasks).includes('Sagt "status":"Done"'));
  for (const filter of [{ due: "range", from: day(0), to: day(0) }, { due: "week", priority: "high" }, { due: "overdue", scope: "page", scopeId: tasksDb }, { assignee: "none", scope: "this" }, { status: "done", assignee: ben.id }])
    assert.equal((await tasks({ assignee: "any", ...filter })).capped, false, JSON.stringify(filter));
  assert.deepEqual(texts((await tasks({ assignee: "any", due: "range", from: day(0), to: day(0), sources: "databases" })).tasks), ["Ganz hinten"]);
  assert.deepEqual(texts((await tasks({ assignee: "any", priority: "high", scope: "page", scopeId: big })).tasks), ["Ganz hinten"]);
  // Too many that fit: said so.
  assert.equal((await tasks({ assignee: "any", sources: "databases" })).capped, true);
  assert.equal((await tasks({ assignee: "none", sources: "documents" })).capped, true);
  // Records that are done or not due yet are not read, none with its text.
  const { statements } = await statementsOf(() => tasks({ assignee: "any", due: "overdue", sources: "databases" }));
  const read = statements.filter((q) => /FROM rows WHERE page_id=\?/.test(q) && /ORDER BY position/.test(q));
  assert.ok(read.length >= 2 && read.every((q) => !q.includes("*") && q.includes("substr(") && q.includes(")=0")), read.join("\n"));
});

test("a checkbox named like a cell's own key: a ticked entry of a checklist does not make the record done", async () => {
  const list = await page("Protokolle", team, "database");
  await act({
    action: "database.update",
    pageId: list,
    version: (await schemaOf(list)).version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "steps", name: "Steps", type: "checklist" },
      { id: "done", name: "Done", type: "checkbox" },
      { id: "due", name: "Due", type: "date" },
    ],
    views: (await schemaOf(list)).views,
  });
  const steps = [{ text: "Einladen", done: true }, { text: "Schreiben", done: false }];
  for (const [title, cells] of Object.entries({ Angefangen: { done: false }, Unberührt: {}, Fertig: { done: true } }))
    await act({ action: "row.create", pageId: list, cells: { title, steps, due: day(1), ...cells } });
  const found = async (filter: Record<string, unknown>) => texts((await tasks({ assignee: "any", sources: "databases", scope: "page", scopeId: list, ...filter })).tasks).sort();
  assert.deepEqual(await found({ status: "open" }), ["Angefangen", "Unberührt"]);
  assert.deepEqual(await found({ status: "done" }), ["Fertig"]);
  // A last day no calendar has, or with none after it: compared as before.
  for (const to of ["2999-13-45", "9999-12-31"]) assert.deepEqual(await found({ status: "open", due: "range", to }), ["Angefangen", "Unberührt"]);
  assert.deepEqual(await found({ status: "open", due: "range", to: day(0) }), []);
});
