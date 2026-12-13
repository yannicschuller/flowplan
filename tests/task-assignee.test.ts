// Document tasks given to a person as an attribute (#998, modules/document-model/task-assignee.ts):
// the value, the editor schema and Yjs, Markdown (plain, source view and
// MCP directives), the exports, My tasks and notifications – and the
// people-first order of "@" in a task line (#997).
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import { yDocToProsemirrorJSON } from "y-prosemirror";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-task-assignee-"));
const { run, id, all, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState, stateHtml } = await import("../modules/document-model/document-server");
const { myTasks, extractTasks } = await import("../modules/tasks/doc-tasks");
const { htmlToMarkdown, markdownSource } = await import("../modules/import-export/markdown");
const { markdownToHtml } = await import("../modules/import-export/markdown-import");
const { documentJira } = await import("../modules/import-export/export-jira");
const { documentXhtml } = await import("../modules/import-export/export-xhtml");
const { parseTaskAssignees, taskAssigneesValue, withTaskAssignee, withoutTaskAssignee, taskAssigneesText } = await import("../modules/document-model/task-assignee");
const { mentionPeople } = await import("../modules/documents/mention-people");

const ANA = "0a1b2c3d-1111-2222-3333-444455556666";
const BEN = "0a1b2c3d-1111-2222-3333-777788889999";
const people = (...list: { id: string; name: string }[]) => taskAssigneesValue(list)!;
const attr = (value: string) => ` data-assignees="${value.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"`;
const taskHtml = (text: string, attrs = "") => `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"${attrs}><p>${text}</p></li></ul>`;

test("the value: well-formed people only, each once, added and removed", () => {
  assert.deepEqual(parseTaskAssignees('[{"id":"A-1","name":" Ana  Lee "},{"id":"a-1","name":"again"},{"id":"no spaces!","name":"x"},{"name":"no id"}]'), [{ id: "a-1", name: "Ana Lee" }]);
  assert.deepEqual(parseTaskAssignees("not json"), []);
  assert.deepEqual(parseTaskAssignees(null), []);
  assert.equal(taskAssigneesValue([]), null);
  const one = withTaskAssignee(null, { id: ANA, name: "Ana" });
  assert.deepEqual(parseTaskAssignees(one), [{ id: ANA, name: "Ana" }]);
  // The same person again changes nothing; another one is added.
  assert.equal(withTaskAssignee(one, { id: ANA, name: "Ana B." }), one);
  const two = withTaskAssignee(one, { id: BEN, name: "Ben" });
  assert.deepEqual(parseTaskAssignees(two).map((p) => p.id), [ANA, BEN]);
  assert.deepEqual(parseTaskAssignees(withoutTaskAssignee(two, ANA)), [{ id: BEN, name: "Ben" }]);
  assert.equal(withoutTaskAssignee(one, ANA), null);
  assert.equal(taskAssigneesText(two), "@Ana @Ben");
});

test("schema and Yjs keep the attribute; a mention in the text stays as it is", () => {
  const html = taskHtml(`Bericht <span data-mention="${BEN}" class="mention">@Ben</span>`, ` data-due="2027-05-03"${attr(people({ id: ANA, name: "Ana" }))}`);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  const json = z.looseObject({ type: z.string() }).parse(yDocToProsemirrorJSON(doc, "default"));
  const [task] = extractTasks(json);
  // The attribute's person first, then the one mentioned (existing tasks keep theirs).
  assert.deepEqual(task.assignees, [ANA, BEN]);
  assert.equal(task.text, "Bericht @Ben");
  assert.equal(task.due, "2027-05-03");
  const back = stateHtml(doc);
  assert.match(back, /data-assignees="\[\{&quot;id&quot;:&quot;0a1b2c3d-1111-2222-3333-444455556666&quot;,&quot;name&quot;:&quot;Ana&quot;\}\]"/);
  assert.match(back, /data-mention="0a1b2c3d-1111-2222-3333-777788889999"/);
});

test("Markdown: 👤 and mentions after the text, read back as the attribute", () => {
  const html = taskHtml("Bericht", ` data-due="2027-05-03" data-repeat="weekly/1/d=1" data-block-color="red"${attr(people({ id: ANA, name: "Ana & Co" }, { id: BEN, name: "Ben" }))}`);
  const context = { url: (u: string) => u, linked: () => null };
  // Plain Markdown: names, as text.
  const plain = htmlToMarkdown(html, context);
  assert.match(plain, /^- \[ \] Bericht 👤 @Ana &amp; Co @Ben <!-- flowplan:color red --> 🔁 every week on Monday 📅 2027-05-03$/m);
  // MCP: mention directives, read back as the people of the task.
  const directives = htmlToMarkdown(html, context, { directives: true });
  assert.match(directives, new RegExp(`Bericht 👤 :mention\\[Ana &amp; Co\\]\\{user=${ANA}\\} :mention\\[Ben\\]\\{user=${BEN}\\}`));
  const lookup = (_kind: string, _id: string, label: string) => ({ label });
  const fromMcp = markdownToHtml(directives, (h) => h, { directive: lookup });
  assert.match(fromMcp, /<p>Bericht<\/p>/);
  assert.deepEqual(parseTaskAssignees(/data-assignees="([^"]*)"/.exec(fromMcp)![1].replaceAll("&quot;", '"').replaceAll("&amp;", "&")), [
    { id: ANA, name: "Ana & Co" },
    { id: BEN, name: "Ben" },
  ]);
  assert.match(fromMcp, /data-due="2027-05-03"/);
  assert.match(fromMcp, /data-repeat="weekly\/1\/d=1"/);
  assert.match(fromMcp, /data-block-color="red"/);
  // The source view: the mentions' HTML, applied back unchanged.
  const source = markdownSource(html);
  assert.match(source.markdown, new RegExp(`👤 <span data-mention="${ANA}" class="mention">@Ana &amp; Co</span>`));
  const applied = markdownToHtml(source.markdown, (h) => h, { source: true });
  assert.equal(/data-assignees="([^"]*)"/.exec(applied)![1], /data-assignees="([^"]*)"/.exec(fromMcp)![1]);
  assert.doesNotMatch(applied, /👤/);
  // A plain "@Ana" after 👤 names nobody: it stays text.
  assert.doesNotMatch(markdownToHtml("- [ ] Bericht 👤 @Ana"), /data-assignees/);
});

test("exports name the people after the task's text", () => {
  const html = taskHtml("Bericht", ` data-due="2027-05-03"${attr(people({ id: ANA, name: "Ana" }))}`);
  const context = { url: (u: string) => u, image: () => null, whiteboard: () => null, linked: () => null, ink: () => ({ image: null, text: "" }) };
  assert.match(documentJira(html, context), /Bericht @Ana \(📅 2027-05-03\)/);
  assert.match(documentXhtml(html, context), /<span class="assignee">@Ana<\/span> <span class="due">📅 2027-05-03<\/span>/);
});

test("@ in a task line: people by name, the person writing first (#997)", () => {
  const members = [
    { id: "b", name: "Ben" },
    { id: "a", name: "Ana" },
    { id: "c", name: "Carla Bentley" },
  ];
  assert.deepEqual(mentionPeople(members, "").map((m) => m.id), ["b", "a", "c"]);
  assert.deepEqual(mentionPeople(members, "", "a").map((m) => m.id), ["a", "b", "c"]);
  assert.deepEqual(mentionPeople(members, "ben", "a").map((m) => m.id), ["b", "c"]);
  assert.deepEqual(mentionPeople(members, "ben", "c").map((m) => m.id), ["c", "b"]);
});

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};

test("My tasks and notifications: the attribute gives the task as a mention did", async () => {
  const anna = await person("Anna");
  const ben = await person("Ben");
  const wid = await createWorkspace(anna.id, "Team");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  const space = (await bootstrap(anna, wid)).spaces[0].id;
  const pageId = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Sprint", kind: "document" })).id;
  const sync = async (html: string) => {
    const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
    await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
    await command(anna, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  };
  await sync(taskHtml("Angebot schreiben", ` data-due="2027-05-03"${attr(people({ id: ben.id, name: "Ben" }))}`));
  const tasks = await myTasks(ben, wid);
  assert.deepEqual(tasks.map((t) => [t.text, t.due, t.assigned]), [["Angebot schreiben", "2027-05-03", true]]);
  const notes = await all<{ body: string }>("SELECT body FROM notifications WHERE user_id=?", ben.id);
  assert.equal(notes.length, 1);
  assert.match(notes[0].body, /Anna hat dir eine Aufgabe in „Sprint“ gegeben: Angebot schreiben/);
  // Given to someone else from My tasks: the attribute changes, the text stays.
  await command(anna, { action: "task.update", pageId, index: 0, text: "Angebot schreiben", assignee: anna.id });
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
  assert.match(html, new RegExp(`data-assignees="[^"]*${anna.id}`));
  assert.doesNotMatch(html, new RegExp(ben.id));
  assert.match(html, /<p>Angebot schreiben<\/p>/);
  assert.equal((await myTasks(ben, wid)).length, 0);
});
