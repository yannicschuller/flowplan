// "Wiederholen …" in My tasks (#978, modules/tasks/my-task-repeat.ts,
// modules/tasks/ui/my-task-repeat-dialog.tsx): the dialog's choices, a task's rule
// set, changed and removed through task.update (a task without a date gets
// its first one), a record's through row.repeat on its due date property
// (modules/tasks/cross-records.ts sends the rule and whether it may be set), and the
// repeat of "Aufgabe hinzufügen …" shown before saving.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-my-task-repeat-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { myTasks } = await import("../modules/tasks/doc-tasks");
const { crossRecords } = await import("../modules/tasks/cross-records");
const repeat = await import("../modules/tasks/my-task-repeat");
const { repeatInText } = await import("../modules/tasks/task-repeat-parse");
const { parseTaskRepeat } = await import("../modules/document-model/task-repeat");

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};

/* ---------- The dialog's model ---------- */

test("the choices: a rule shows as its choice; a new choice keeps what still fits", () => {
  const { repeatChoice, ruleForChoice, toggleWeekday, clampInterval } = repeat;
  assert.equal(repeatChoice(null), "");
  assert.equal(repeatChoice(parseTaskRepeat("weekly/1/d=1,2,3,4,5")), "weekdays");
  assert.equal(repeatChoice(parseTaskRepeat("weekly/2/d=1,2,3,4,5")), "weekly", "every 2 weeks is not 'every weekday'");
  assert.equal(repeatChoice(parseTaskRepeat("monthly/1/m=31")), "monthly");
  // Nothing chosen: no rule.
  assert.equal(ruleForChoice("", parseTaskRepeat("daily/1"), null, "2027-05-05"), null);
  // Monthly and yearly keep the due date's day (else today's).
  assert.deepEqual(ruleForChoice("monthly", null, "2027-05-17", "2027-05-05"), { freq: "monthly", interval: 1, day: 17 });
  assert.deepEqual(ruleForChoice("yearly", null, null, "2027-05-05"), { freq: "yearly", interval: 1, day: 5 });
  // "nach Erledigung" stays; the interval only while the choice stays.
  assert.deepEqual(ruleForChoice("weekdays", parseTaskRepeat("daily/3/done"), null, "2027-05-05"), { freq: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5], done: true });
  assert.deepEqual(ruleForChoice("weekly", parseTaskRepeat("daily/3"), null, "2027-05-05"), { freq: "weekly", interval: 1 });
  assert.deepEqual(ruleForChoice("monthly", parseTaskRepeat("monthly/2/m=31"), "2027-05-17", "2027-05-05"), { freq: "monthly", interval: 2, day: 31 });
  // "every weekday" to weekly: the days are chosen anew.
  assert.deepEqual(ruleForChoice("weekly", parseTaskRepeat("weekly/1/d=1,2,3,4,5"), null, "2027-05-05"), { freq: "weekly", interval: 1 });
  const weekly = parseTaskRepeat("weekly/1/d=5")!;
  assert.deepEqual(toggleWeekday(weekly, 1), { freq: "weekly", interval: 1, weekdays: [1, 5] });
  assert.deepEqual(toggleWeekday(weekly, 5), { freq: "weekly", interval: 1 });
  assert.deepEqual([clampInterval("0"), clampInterval("3"), clampInterval("250"), clampInterval("x"), clampInterval("2.6")], [1, 3, 99, 1, 3]);
});

test("what follows: the next due date, or none yet for 'after completion'; a first date without one", () => {
  const weekly = parseTaskRepeat("weekly/1/d=1")!;
  assert.equal(repeat.nextFollows(weekly, "2027-05-03", "2027-05-05"), "2027-05-10");
  assert.equal(repeat.nextFollows(parseTaskRepeat("daily/2/done")!, "2027-05-03", "2027-05-05"), null);
  // 2027-05-05 is a Wednesday: "every Monday" starts next Monday.
  assert.equal(repeat.firstDueOf(weekly, null, "2027-05-05"), "2027-05-10");
  assert.equal(repeat.firstDueOf(weekly, "2027-05-04", "2027-05-05"), "2027-05-04");
});

test("records: their rule as a task's and back, without 'after completion'", () => {
  assert.deepEqual(repeat.recordRepeatAsTask({ freq: "weekly", interval: 2, weekdays: [3, 1] }), { freq: "weekly", interval: 2, weekdays: [1, 3] });
  assert.equal(repeat.recordRepeatAsTask(null), null);
  assert.deepEqual(repeat.recordRuleOf(parseTaskRepeat("monthly/1/m=31/done"), "due", "Europe/Berlin"), { freq: "monthly", interval: 1, day: 31, field: "due", timeZone: "Europe/Berlin" });
  assert.deepEqual(repeat.recordRuleOf(parseTaskRepeat("weekly/1/d=1,2,3,4,5"), "due"), { freq: "weekly", interval: 1, weekdays: [1, 2, 3, 4, 5], field: "due" });
  assert.equal(repeat.recordRuleOf(null, "due"), null);
});

test("'Wiederholen …' shows only where the person may set the rule", () => {
  const { repeatEditable } = repeat;
  assert.equal(repeatEditable({ kind: "task" }), true, "older servers: the server checks");
  assert.equal(repeatEditable({ kind: "task", editable: false }), false);
  assert.equal(repeatEditable({ kind: "record", repeatEditable: true, version: 2, dueField: "due" }), true);
  assert.equal(repeatEditable({ kind: "record", repeatEditable: true, version: 2, dueField: null }), false);
  assert.equal(repeatEditable({ kind: "record", repeatEditable: true, dueField: "due" }), false, "no version to write with");
  assert.equal(repeatEditable({ kind: "record", version: 2, dueField: "due" }), false, "older servers say nothing");
});

test("the add bar's chip: the repeat the text names, as the server saves it", () => {
  assert.deepEqual(repeatInText("Müll rausbringen jeden Montag"), { text: "Müll rausbringen", rule: { freq: "weekly", interval: 1, weekdays: [1] } });
  assert.deepEqual(repeatInText("Gießen jeden Tag"), { text: "Gießen", rule: { freq: "daily", interval: 1 } });
  assert.deepEqual(repeatInText("Report every 2 weeks"), { text: "Report", rule: { freq: "weekly", interval: 2 } });
  assert.deepEqual(repeatInText("täglich"), { text: "täglich", rule: null }, "only a repeat stays the text");
  assert.deepEqual(repeatInText("Montag Zahnarzt"), { text: "Montag Zahnarzt", rule: null }, "a bare day is a date");
  const src = read("modules/tasks/ui/my-tasks-add.tsx");
  assert.match(src, /repeatInText\(draft\)/);
  assert.match(read("modules/tasks/personal-tasks.ts"), /repeatInText/);
});

/* ---------- On the server ---------- */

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

test("a task's rule from My tasks: set (a first date without one), changed, removed", async () => {
  await sync(
    `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Gießen ${mention(anna)} ${mention(ben)}</p></li>` +
      `<li data-type="taskItem" data-checked="false" data-due="2027-05-04"><p>Bericht ${mention(anna)}</p></li></ul>`,
  );
  const water = (await myTasks(anna, wid)).find((t) => t.text.startsWith("Gießen"))!;
  assert.equal(water.due, null);
  await command(anna, { action: "task.update", pageId, index: water.index, text: water.text, repeat: "weekly/1/d=1", today: "2027-05-05" });
  let now = (await myTasks(anna, wid)).find((t) => t.text.startsWith("Gießen"))!;
  assert.deepEqual([now.repeat, now.due], ["weekly/1/d=1", "2027-05-10"], "every Monday, starting next Monday");
  // A task with a date keeps it.
  const report = (await myTasks(anna, wid)).find((t) => t.text.startsWith("Bericht"))!;
  await command(anna, { action: "task.update", pageId, index: report.index, text: report.text, repeat: "monthly/1/m=31/done", today: "2027-05-05" });
  const again = (await myTasks(anna, wid)).find((t) => t.text.startsWith("Bericht"))!;
  assert.deepEqual([again.repeat, again.due], ["monthly/1/m=31/done", "2027-05-04"]);
  // Changed, then removed: the date stays.
  await command(anna, { action: "task.update", pageId, index: now.index, text: now.text, repeat: "daily/2", today: "2027-05-05" });
  now = (await myTasks(anna, wid)).find((t) => t.text.startsWith("Gießen"))!;
  assert.deepEqual([now.repeat, now.due], ["daily/2", "2027-05-10"]);
  await command(anna, { action: "task.update", pageId, index: now.index, text: now.text, repeat: null });
  now = (await myTasks(anna, wid)).find((t) => t.text.startsWith("Gießen"))!;
  assert.deepEqual([now.repeat, now.due], [undefined, "2027-05-10"]);
  assert.ok(!(await html()).includes('data-repeat="daily'));
});

test("a task's rule: read-only people, locked pages and bad rules are refused", async () => {
  const his = (await myTasks(ben, wid)).find((t) => t.text.startsWith("Gießen"))!;
  assert.equal(his.editable, false);
  await assert.rejects(command(ben, { action: "task.update", pageId, index: his.index, text: his.text, repeat: "daily/1" }), /Berechtigung/);
  const mine = (await myTasks(anna, wid)).find((t) => t.text.startsWith("Gießen"))!;
  await assert.rejects(command(anna, { action: "task.update", pageId, index: mine.index, text: mine.text, repeat: "hourly/1" }), /Ungültige Wiederholung/);
  await run("UPDATE pages SET locked=1 WHERE id=?", pageId);
  await assert.rejects(command(anna, { action: "task.update", pageId, index: mine.index, text: mine.text, repeat: "daily/1" }));
  await run("UPDATE pages SET locked=0 WHERE id=?", pageId);
  assert.equal((await myTasks(anna, wid)).find((t) => t.text.startsWith("Gießen"))!.repeat, undefined);
});

test("records: the rule, its property and whether it may be set; row.repeat with the dialog's payload", async () => {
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
      { id: "due", name: "Fällig", type: "date" },
    ],
    views,
  });
  await command(anna, { action: "row.create", pageId: db, cells: { title: "Miete", status: "Offen", who: [anna.id, ben.id], due: "2027-05-31" } });
  const records = async (who: Identity) => (await crossRecords(who, wid, { mine: who === anna, tasks: true })).records.filter((r) => r.pageId === db);
  let [rec] = await records(anna);
  assert.deepEqual([rec.repeat, rec.repeatField, rec.repeatEditable, rec.dueField], [undefined, undefined, true, "due"]);
  const [his] = await records(ben);
  assert.equal(his.repeatEditable, false, "a reader may not");
  // Set as My tasks does it.
  await command(anna, { action: "row.repeat", pageId: db, rowId: rec.rowId, version: rec.version, repeat: repeat.recordRuleOf(parseTaskRepeat("monthly/1/m=31/done"), rec.dueField!, "Europe/Berlin") });
  [rec] = await records(anna);
  assert.deepEqual([rec.repeat, rec.repeatField], ["monthly/1/m=31", "due"]);
  // A stale version is refused; a reader may not.
  await assert.rejects(command(anna, { action: "row.repeat", pageId: db, rowId: rec.rowId, version: rec.version - 1, repeat: null }), /inzwischen geändert/);
  await assert.rejects(command(ben, { action: "row.repeat", pageId: db, rowId: rec.rowId, version: rec.version, repeat: null }));
  // Done: the next record follows, with the rule and the next date.
  await command(anna, { action: "row.update", pageId: db, rowId: rec.rowId, version: rec.version, cells: { status: "Erledigt" } });
  const open = (await crossRecords(anna, wid, { mine: true, tasks: true, open: true })).records.filter((r) => r.pageId === db);
  assert.deepEqual(open.map((r) => [r.title, r.due, r.repeat]), [["Miete", "2027-06-30", "monthly/1/m=31"]]);
  // Removed.
  await command(anna, { action: "row.repeat", pageId: db, rowId: open[0].rowId, version: open[0].version, repeat: null });
  assert.equal((await records(anna)).find((r) => r.rowId === open[0].rowId)!.repeat, undefined);
});

test("records without a due date property cannot get a rule here", async () => {
  const db = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Ohne Datum", kind: "database" })).id;
  const version = Number((await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", db))!.version);
  const views = JSON.parse(String((await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", db))!.views));
  await command(anna, {
    action: "database.update",
    pageId: db,
    version,
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "done", name: "Erledigt", type: "checkbox" },
      { id: "who", name: "Person", type: "person" },
    ],
    views,
  });
  await command(anna, { action: "row.create", pageId: db, cells: { title: "Aufräumen", who: [anna.id] } });
  const [rec] = (await crossRecords(anna, wid, { mine: true, tasks: true })).records.filter((r) => r.pageId === db);
  assert.deepEqual([rec.dueField, rec.repeatEditable], [null, false]);
  assert.equal(repeat.repeatEditable({ kind: "record", ...rec }), false);
});

test("the menu offers 'Wiederholen …' and the dialog uses the app's pieces", () => {
  const menu = read("modules/tasks/ui/my-task-menu.tsx");
  assert.match(menu, /target\.repeat && \(/);
  const dialog = read("modules/tasks/ui/my-task-repeat-dialog.tsx");
  assert.match(dialog, /<Select /);
  assert.ok(!/<select[\s>]/.test(dialog), "no native select");
  assert.ok(!/style=\{/.test(dialog), "no inline styles (CSP)");
  assert.match(dialog, /SettingsGroup/);
  assert.match(read("modules/tasks/ui/my-tasks.tsx"), /repeat: repeatEditable\(\{ kind: "record", \.\.\.record \}\)/);
});
