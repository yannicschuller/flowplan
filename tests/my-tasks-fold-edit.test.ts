// My tasks: folded due groups kept per person (#961, modules/shared/my-tasks-folded.ts,
// modules/tasks/my-tasks-folded-client.ts, modules/tasks/user-my-tasks-folded.ts) and titles
// edited in place (#962): a task's text through task.update `newText`
// (modules/tasks/task-line-edit.ts – only the changed part of its line, the rest of
// the document untouched), a record's title through row.update.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rejectionMessage, statusOrZod } from "./helpers/rejection";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Node as PMNode } from "@tiptap/pm/model";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-my-tasks-fold-edit-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { myTasks } = await import("../modules/tasks/doc-tasks");
const { crossRecords } = await import("../modules/tasks/cross-records");
const { commandActionNames } = await import("../modules/api/openapi");
const { documentSchema } = await import("../modules/document-model/document-schema");
const fold = await import("../modules/shared/my-tasks-folded");
const client = await import("../modules/tasks/my-tasks-folded-client");
const { editTaskLine, cleanTaskText } = await import("../modules/tasks/task-line-edit");
const { titleEditable } = await import("../modules/tasks/my-task-menu");

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const rejects = async <T>(fn: () => Promise<T>, status: number | RegExp) =>
  await assert.rejects(fn, status instanceof RegExp ? (cause) => status.test(rejectionMessage(cause)) : statusOrZod(status));

/* ---------- #961: folded groups ---------- */

test("folded groups: only known groups, each once, in their order", () => {
  assert.deepEqual(fold.foldedGroupsOf(null), []);
  assert.deepEqual(fold.foldedGroupsOf("kaputt"), []);
  assert.deepEqual(fold.foldedGroupsOf('["Erledigt","Heute","Heute","Gestern"]'), ["Heute", "Erledigt"]);
  assert.deepEqual(fold.foldedGroupsOf(["Später", 3, "Überfällig"]), ["Überfällig", "Später"]);
  assert.deepEqual(fold.withGroupFolded(["Heute"], "Erledigt", true), ["Heute", "Erledigt"]);
  assert.deepEqual(fold.withGroupFolded(["Heute", "Erledigt"], "Heute", false), ["Erledigt"]);
  assert.deepEqual(fold.withGroupFolded([], "Heute", false), []);
  assert.equal(fold.isFoldableGroup("Ohne Datum"), true);
  assert.equal(fold.isFoldableGroup("Aus anderen Arbeitsbereichen"), false);
});

test("the browser's copy: a fold shows at once, a refusal puts only that group back", async () => {
  client.setFoldedGroupsLocal(["Heute"]);
  const sent: unknown[] = [];
  await client.foldGroup("Erledigt", true, async (body) => sent.push(body));
  assert.deepEqual(client.foldedGroups(), ["Heute", "Erledigt"]);
  assert.deepEqual(sent, [{ action: "tasks.folded", folded: ["Heute", "Erledigt"] }]);
  let errorMessage = "";
  let during: readonly string[] = [];
  await client.foldGroup(
    "Später",
    true,
    async () => {
      during = client.foldedGroups();
      throw new Error("nope");
    },
    (error) => {
      errorMessage = rejectionMessage(error);
    },
  );
  assert.deepEqual(during, ["Heute", "Später", "Erledigt"], "optimistic");
  assert.deepEqual(client.foldedGroups(), ["Heute", "Erledigt"], "rolled back");
  assert.equal(errorMessage, "nope");
  client.setFoldedGroupsLocal(undefined);
  assert.deepEqual(client.foldedGroups(), []);
});

test("each person's folded groups are kept on the server and come with the bootstrap", async () => {
  const anna = await person("fold-anna"),
    ben = await person("fold-ben");
  const wid = await createWorkspace(anna.id, "Fold");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  assert.deepEqual((await bootstrap(anna, wid)).myTasksFolded, []);
  assert.deepEqual(await command(anna, { action: "tasks.folded", folded: ["Erledigt", "Überfällig"] }), { folded: ["Überfällig", "Erledigt"] });
  assert.deepEqual((await bootstrap(anna, wid)).myTasksFolded, ["Überfällig", "Erledigt"]);
  assert.deepEqual((await bootstrap(ben, wid)).myTasksFolded, [], "only for that person");
  for (const bad of [["Gestern"], "Heute", null, Array(7).fill("Heute")]) await rejects(() => command(anna, { action: "tasks.folded", folded: bad }), 400);
  assert.deepEqual((await bootstrap(anna, wid)).myTasksFolded, ["Überfällig", "Erledigt"], "a refused value changes nothing");
  await command(anna, { action: "tasks.folded", folded: [] });
  assert.equal((await one<{ my_tasks_folded: string | null }>("SELECT my_tasks_folded FROM users WHERE id=?", anna.id))?.my_tasks_folded, null);
  assert.ok(commandActionNames.includes("tasks.folded"));
  assert.match(read("sdk/typescript/flowplan.ts"), /action: "tasks\.folded";/);
});

test("the list's headers are buttons with aria-expanded; folded rows are hidden, not removed", () => {
  const src = read("modules/tasks/ui/my-tasks.tsx");
  assert.match(src, /className="my-tasks-group-toggle[^"]*"\s+aria-expanded=\{!isFolded\}\s+aria-controls=\{listId\}/);
  assert.match(src, /<ul id=\{foldable \? listId : undefined\} hidden=\{isFolded \|\| undefined\}[^>]*>/);
  assert.match(src, /foldGroup\(name, !isFolded/);
});

/* ---------- #1115: the search unfolds the groups with hits ---------- */

test("shownFolded: a search opens every group, a fold during it lasts only for it, clearing restores the stored folds", () => {
  const stored = fold.foldedGroupsOf(["Ohne Datum", "Erledigt"]);
  // Not searching: the stored folds.
  assert.deepEqual(fold.shownFolded(stored, null), ["Ohne Datum", "Erledigt"]);
  // Searching: all open, the stored folds untouched.
  let during = fold.withGroupFolded([], "Heute", false);
  assert.deepEqual(fold.shownFolded(stored, during), []);
  // Folded by hand during the search: only for the search.
  during = fold.withGroupFolded(during, "Heute", true);
  assert.deepEqual(fold.shownFolded(stored, during), ["Heute"]);
  during = fold.withGroupFolded(during, "Heute", false);
  assert.deepEqual(fold.shownFolded(stored, during), []);
  // Cleared: exactly the stored folds again.
  assert.deepEqual(fold.shownFolded(stored, null), stored);
  assert.deepEqual(stored, ["Ohne Datum", "Erledigt"]);
});

test("My tasks: while searching, a header's click folds only for the search and never stores", () => {
  const src = read("modules/tasks/ui/my-tasks.tsx");
  assert.match(src, /shownFolded\(folded, search\.searching \? searchFolded : null\)/);
  assert.match(src, /const isFolded = foldable && shownFolds\.includes\(name\)/);
  assert.match(src, /search\.searching\s+\? setSearchFolded\(\(list\) => withGroupFolded\(list, name, !isFolded\)\)\s+: foldGroup\(/);
  // Forgotten when the search ends (and starts empty with the next one).
  assert.match(src, /if \(foldSearching !== search\.searching\) \{\s+setFoldSearching\(search\.searching\);\s+setSearchFolded\(\[\]\);/);
});

/* ---------- #962: editing a task's line ---------- */

const schema = documentSchema();
type InlineNode = ReturnType<typeof text> | ReturnType<typeof at>;
const para = (...content: InlineNode[]) => PMNode.fromJSON(schema, { type: "paragraph", content });
const text = (t: string, marks?: { type: string }[]) => (marks ? { type: "text", text: t, marks } : { type: "text", text: t });
const at = (label: string) => ({ type: "mention", attrs: { userId: "u1", label } });
const bold = [{ type: "bold" }];
const json = (...content: InlineNode[]) => JSON.parse(JSON.stringify(para(...content).toJSON().content));
const got = (node: PMNode | null) => JSON.parse(JSON.stringify(node!.toJSON().content));

test("editTaskLine replaces only what changed: marks and mentions stay", () => {
  const p = para(text("Angebot "), text("schreiben", bold), text(" "), at("Ben"));
  const line = "Angebot schreiben @Ben";
  // Same text: the very same node.
  assert.equal(editTaskLine(p, line, "  Angebot   schreiben @Ben "), p);
  // A word before: the bold word and the mention stay.
  const a = editTaskLine(p, line, "Neues Angebot schreiben @Ben")!;
  assert.deepEqual(got(a), json(text("Neues Angebot "), text("schreiben", bold), text(" "), at("Ben")));
  // Inside the bold word: typed with its marks.
  const b = editTaskLine(p, line, "Angebot verschicken @Ben")!;
  assert.deepEqual(got(b), json(text("Angebot "), text("verschicken", bold), text(" "), at("Ben")));
  // At the end, after the mention.
  const c = editTaskLine(p, line, "Angebot schreiben @Ben bis Freitag")!;
  assert.deepEqual(got(c).slice(-2), json(at("Ben"), text(" bis Freitag")));
  // The mention taken out: gone (the text around it stays).
  const d = editTaskLine(p, line, "Angebot schreiben")!;
  assert.deepEqual(got(d), json(text("Angebot "), text("schreiben", bold)));
  // Part of a mention changed: it becomes text, never half a mention.
  const e = editTaskLine(p, line, "Angebot schreiben @Bxn")!;
  assert.ok(!JSON.stringify(e.toJSON()).includes('"mention"'));
  assert.equal(e.textContent, "Angebot schreiben @Bxn");
  // A line that reads differently now: refused.
  assert.equal(editTaskLine(p, "Etwas anderes", "Neu"), null);
  assert.equal(cleanTaskText(" a\n b\t c "), "a b c");
});

test("editTaskLine counts an emoji as one character", () => {
  const p = para(text("📦 Buy "), text("milk", bold), text(" 🥛 today"));
  const line = "📦 Buy milk 🥛 today";
  const edit = (next: string) => got(editTaskLine(p, line, next));
  assert.deepEqual(edit("📦 Buy bread 🥛 today"), json(text("📦 Buy "), text("bread", bold), text(" 🥛 today")));
  assert.deepEqual(edit("📦 Buy milk 🥛 tomorrow"), json(text("📦 Buy "), text("milk", bold), text(" 🥛 tomorrow")));
  // Two emoji that share the first half of their code: never cut in two.
  assert.deepEqual(edit("📧 Buy milk 🥛 today"), json(text("📧 Buy "), text("milk", bold), text(" 🥛 today")));
  assert.deepEqual(edit("Buy milk 🥛 today"), json(text("Buy "), text("milk", bold), text(" 🥛 today")));
});

test("titleEditable: tasks with edit rights, records only with a writable title property", () => {
  assert.equal(titleEditable({ kind: "task", editable: true }), true);
  assert.equal(titleEditable({ kind: "task" }), true, "older servers: the server checks");
  assert.equal(titleEditable({ kind: "task", editable: false }), false);
  assert.equal(titleEditable({ kind: "record", editable: true, titleField: "title", titleEditable: true }), true);
  assert.equal(titleEditable({ kind: "record", editable: true, titleField: "title", titleEditable: false }), false);
  assert.equal(titleEditable({ kind: "record", editable: true }), false);
});

const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, ben.id, "viewer");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const pageId = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Haushalt", kind: "document" })).id;
const sync = async (html: string) => {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(anna, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
};
const html = async () => String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html);
const mention = (u: Identity) => `<span data-mention="${u.id}" class="mention">@${u.name}</span>`;

test("task.update newText changes the task's line in its document and nothing else", async () => {
  await sync(
    `<h2>Vorher</h2><p>Ein Absatz davor</p>` +
      `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2027-05-03"><p>Müll <strong>rausbringen</strong> ${mention(anna)}</p>` +
      `<p>Notiz unter der Aufgabe</p><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Unteraufgabe</p></li></ul></li>` +
      `<li data-type="taskItem" data-checked="false" data-due="2027-05-04"><p>Einkaufen ${mention(ben)}</p></li></ul><p>Danach</p>`,
  );
  const [task] = await myTasks(anna, wid);
  assert.equal(task.text, "Müll rausbringen @Anna");
  const before = await html();
  await command(anna, { action: "task.update", pageId, index: task.index, text: task.text, newText: "Altpapier rausbringen @Anna" });
  const after = await html();
  assert.match(after, /Altpapier <strong>rausbringen<\/strong> <span[^>]*data-mention="[^"]+"/);
  for (const kept of ["Vorher", "Ein Absatz davor", "Notiz unter der Aufgabe", "Unteraufgabe", "Einkaufen", "Danach", 'data-due="2027-05-03"', 'data-due="2027-05-04"'])
    assert.ok(after.includes(kept), kept);
  assert.equal(after.replace("Altpapier", "Müll"), before, "only the changed words differ");
  const [renamed] = await myTasks(anna, wid);
  assert.deepEqual([renamed.text, renamed.due, renamed.index], ["Altpapier rausbringen @Anna", "2027-05-03", task.index]);
});

test("task.update newText: read-only people, locked pages, stale or empty text are refused", async () => {
  const [his] = await myTasks(ben, wid);
  assert.equal(his.editable, false);
  await rejects(() => command(ben, { action: "task.update", pageId, index: his.index, text: his.text, newText: "Anders" }), /Berechtigung/);
  const [mine] = await myTasks(anna, wid);
  await rejects(() => command(anna, { action: "task.update", pageId, index: mine.index, text: "Etwas anderes", newText: "Neu" }), 409);
  for (const bad of ["", "   ", "x".repeat(501)])
    await rejects(() => command(anna, { action: "task.update", pageId, index: mine.index, text: mine.text, newText: bad }), 400);
  await run("UPDATE pages SET locked=1 WHERE id=?", pageId);
  await rejects(() => command(anna, { action: "task.update", pageId, index: mine.index, text: mine.text, newText: "Gesperrt" }), 409);
  await run("UPDATE pages SET locked=0 WHERE id=?", pageId);
  assert.ok((await html()).includes("Altpapier"), "unchanged");
});

test("records: the title property and whether it may be written; row.update changes it", async () => {
  const db = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Aufgaben", kind: "database" })).id;
  const version = Number((await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", db))!.version);
  const views = JSON.parse(String((await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", db))!.views));
  await command(anna, {
    action: "database.update",
    pageId: db,
    version,
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
      { id: "who", name: "Person", type: "person" },
    ],
    views,
  });
  await command(anna, { action: "row.create", pageId: db, cells: { title: "Angebot", status: "Offen", who: [anna.id, ben.id] } });
  const [rec] = (await crossRecords(anna, wid, { mine: true, tasks: true })).records;
  assert.deepEqual([rec.titleField, rec.titleEditable], ["title", true]);
  const [his] = (await crossRecords(ben, wid, { mine: false, tasks: true })).records;
  assert.deepEqual([his.titleField, his.titleEditable], ["title", false], "a reader may not");
  await command(anna, { action: "row.update", pageId: db, rowId: rec.rowId, version: rec.version, cells: { title: "Angebot verschickt" } });
  assert.equal((await crossRecords(anna, wid, { mine: true, tasks: true })).records[0].title, "Angebot verschickt");
  await assert.rejects(command(ben, { action: "row.update", pageId: db, rowId: rec.rowId, version: rec.version + 1, cells: { title: "Ben" } }));
});
