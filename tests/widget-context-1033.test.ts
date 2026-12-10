// #1033: the apps' "My tasks" widget shows under each task what it belongs
// to (the related record, the record of its document) and its tags – only
// what the person may read, nothing from end-to-end encrypted spaces, at
// most three tags, and the list still fits the widget's byte limit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Field, Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-widget-context-"));
const { id, one, run } = await import("../lib/db");
const { command, bootstrap, database } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { htmlState } = await import("../lib/document-server");
const { indexRowTasks } = await import("../lib/doc-tasks");
const { requirePage } = await import("../lib/permissions");
const { withContentLocale } = await import("../lib/content-locale");
const W = await import("../lib/mobile-widgets");
const { widgetTaskDetails, tagNames, MAX_TAGS } = await import("../lib/widget-task-context");

const TODAY = "2026-12-10";
const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await bootstrap(anna, wid)).spaces[0].id;
type Result = { id: string } & Record<string, unknown>;
const act = async (input: Record<string, unknown>, as = anna) => (await command(as, input)) as Result;
const mention = (user: Identity) => `<span data-mention="${user.id}" class="mention">@${user.name}</span>`;
const docTask = (text: string) => `<li data-type="taskItem" data-checked="false" data-due="${TODAY}"><p>${text}</p></li>`;

async function makeDatabase(title: string, extra: Field[], spaceId = space) {
  const pageId = (await act({ action: "page.create", workspaceId: wid, spaceId, kind: "database", title })).id;
  const current = await database(pageId);
  await act({ action: "database.update", pageId, version: current.version, fields: [...current.fields, ...extra], views: current.views });
  return pageId;
}
const addRow = async (pageId: string, cells: Record<string, unknown>) => (await act({ action: "row.create", pageId, cells })).id;
const tagField: Field = { id: "labels", name: "Schlagwörter", type: "multiselect", tagOptions: true, options: [] };

// "Projekte" with tags; "Aufgaben" related to it, with tags too.
const projects = await makeDatabase("Projekte", [tagField]);
const relaunch = await addRow(projects, { title: "Website-Relaunch", labels: ["Kunde"] });
const secretProject = await addRow(projects, { title: "Übernahme" });
const tasks = await makeDatabase("Aufgaben", [{ id: "project", name: "Projekt", type: "relation", relationPage: projects } as Field, tagField]);
const texts = await addRow(tasks, { title: "Texte schreiben", assignee: ben.id, date: TODAY, project: [relaunch], labels: ["Marketing", "Web", "Dringend", "Später"] });
const talks = await addRow(tasks, { title: "Gespräche führen", assignee: ben.id, date: TODAY, project: [secretProject] });
await run("UPDATE rows SET access='private', created_by=? WHERE id=?", anna.id, secretProject);

// A task in the project record's document, and one in a tagged document.
const html = `<ul data-type="taskList">${docTask(`Bilder aussuchen ${mention(ben)}`)}</ul>`;
await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", relaunch, Buffer.from(htmlState(html)), html, id());
await indexRowTasks(anna, await requirePage(anna, projects), relaunch);
const notes = (await act({ action: "page.import", workspaceId: wid, spaceId: space, title: "Notizen", content: `<ul data-type="taskList">${docTask(`Notiz ${mention(ben)}`)}</ul>`, format: "html" })).id;
await act({ action: "page.properties", pageId: notes, addTags: ["Privat", "Ideen"] });

type Item = { text: string; page: string; context?: { title: string; database: string }; tags?: string[] };
const myWidget = async (user: Identity, config: Record<string, unknown> = {}) => {
  const answer = await withContentLocale("en", async () => await W.widgetsData(user, { today: TODAY, zone: "UTC", widgets: [{ kind: "tasks", config: { max: 10, ...config } }] }));
  const [result] = answer.widgets as { ok: boolean; error?: string; data?: { items: Item[] } }[];
  assert.equal(result.ok, true, result.error);
  return result.data!.items;
};
const find = (items: Item[], text: RegExp) => items.find((i) => text.test(i.text))!;

test("a record shows its related record and at most three of its tags", async () => {
  const items = await myWidget(ben);
  const item = find(items, /^Texte schreiben/);
  assert.equal(item.page, "Aufgaben");
  assert.deepEqual(item.context, { title: "Website-Relaunch", database: "Projekte" });
  assert.deepEqual(item.tags, ["Marketing", "Web", "Dringend"]);
  assert.equal(MAX_TAGS, 3);
});

test("a task in a record's document shows that record; a document task its page's tags", async () => {
  const items = await myWidget(ben);
  const inRecord = find(items, /^Bilder aussuchen/);
  assert.deepEqual(inRecord.context, { title: "Website-Relaunch", database: "Projekte" });
  assert.deepEqual(inRecord.tags, ["Kunde"]);
  const inDoc = find(items, /^Notiz/);
  assert.equal(inDoc.context, undefined);
  assert.deepEqual(inDoc.tags, ["Privat", "Ideen"]);
});

test("a related record the person may not open gives no context", async () => {
  const item = find(await myWidget(ben), /^Gespräche führen/);
  assert.ok(item, "the task itself is listed");
  assert.equal(item.context, undefined);
  assert.ok(!JSON.stringify(item).includes("Übernahme"));
  // Anna may open it.
  const [forAnna] = await widgetTaskDetails(anna, [{ source: "row", pageId: tasks, rowId: talks }]);
  assert.deepEqual(forAnna.context, { title: "Übernahme", database: "Projekte" });
});

test("a hidden title or relation or tag property gives nothing of it", async () => {
  const stored = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", projects);
  const fields = JSON.parse(stored!.fields) as Field[];
  await run(
    "UPDATE databases SET fields=? WHERE page_id=?",
    JSON.stringify([{ ...fields[0], type: "formula", formula: 'prop("Geheim")' }, ...fields.slice(1), { id: "secret", name: "Geheim", type: "text", access: { read: "owners" } }]),
    projects,
  );
  try {
    const items = await myWidget(ben);
    assert.equal(find(items, /^Texte schreiben/).context, undefined);
    assert.equal(find(items, /^Bilder aussuchen/).context, undefined);
  } finally {
    await run("UPDATE databases SET fields=? WHERE page_id=?", stored!.fields, projects);
  }
  const own = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", tasks);
  const hidden = (JSON.parse(own!.fields) as Field[]).map((f) => (f.id === "project" || f.id === "labels" ? { ...f, access: { read: "owners" } } : f));
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(hidden), tasks);
  try {
    const item = find(await myWidget(ben), /^Texte schreiben/);
    assert.equal(item.context, undefined);
    assert.equal(item.tags, undefined);
  } finally {
    await run("UPDATE databases SET fields=? WHERE page_id=?", own!.fields, tasks);
  }
});

test("nothing from end-to-end encrypted spaces", async () => {
  const vault = (await act({ action: "space.create", workspaceId: wid, name: "Tresor" })).id;
  const secrets = await makeDatabase("Geheimprojekte", [tagField], vault);
  const hidden = await addRow(secrets, { title: "Geheimsache", labels: ["Vertraulich"] });
  const linked = await addRow(tasks, { title: "Verknüpft", assignee: ben.id, date: TODAY, project: [] });
  // A relation into the encrypted space (as an older database might hold).
  const own = await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", tasks);
  const fields = [...(JSON.parse(own!.fields) as Field[]), { id: "vault", name: "Geheim", type: "relation", relationPage: secrets } as Field];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), tasks);
  const cells = JSON.parse((await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", linked))!.cells);
  await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ ...cells, vault: [hidden] }), linked);
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", vault);
  try {
    const [viaRelation, direct] = await widgetTaskDetails(anna, [
      { source: "row", pageId: tasks, rowId: linked },
      { source: "row", pageId: secrets, rowId: hidden },
    ]);
    assert.deepEqual(viaRelation, {});
    assert.deepEqual(direct, {});
    assert.ok(!JSON.stringify(await myWidget(ben)).includes("Geheim"));
  } finally {
    await run("UPDATE databases SET fields=? WHERE page_id=?", own!.fields, tasks);
    await act({ action: "row.delete", pageId: tasks, rowId: linked });
  }
});

test("switched off: the answer is as before", async () => {
  for (const item of await myWidget(ben, { details: false })) {
    assert.ok(!("context" in item));
    assert.ok(!("tags" in item));
  }
  // The start page's widget (web) never asks for them.
  assert.equal(W.fitDetails({ items: [] }).items.length, 0);
});

test("tags: names without # and duplicates, capped and shortened", () => {
  assert.deepEqual(tagNames(["#Web", "web", " Kunde ", "", null, "Dritter", "Vierter"]), ["Web", "Kunde", "Dritter"]);
  assert.deepEqual(tagNames(["a", "b"], 1), ["a"]);
  assert.ok(tagNames(["x".repeat(100)])[0].length <= 24);
});

test("a long list keeps every task: from the last one up, tags go, then the context", () => {
  const item = (n: number) => ({
    source: "row" as const,
    pageId: randomUUID(),
    rowId: randomUUID(),
    text: `Aufgabe ${n} ${"x".repeat(60)}`,
    due: TODAY,
    done: false,
    page: "Aufgaben",
    url: `/#p=${randomUUID()}&r=${randomUUID()}`,
    canEdit: true,
    context: { title: "P".repeat(40), database: "D".repeat(30) },
    tags: ["T".repeat(24), "U".repeat(24), "V".repeat(24)],
  });
  const data = W.fitDetails({ title: "My tasks", total: 10, overdue: 0, items: Array.from({ length: 10 }, (_, n) => item(n)) });
  assert.equal(data.items.length, 10);
  assert.ok(Buffer.byteLength(JSON.stringify(data)) <= W.LIST_WIDGET_BYTES);
  // The first tasks keep theirs.
  assert.ok(data.items[0].tags && data.items[0].context);
  assert.ok(!data.items[9].tags && !data.items[9].context);
});
