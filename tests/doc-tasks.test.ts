import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-tasks-"));
const { run, id, all, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { myTasks, otherWorkspaceTasks, processDueTasks, backfillDocTasks } = await import("../modules/tasks/doc-tasks");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const pageId = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Sprint", kind: "document" })).id;
const task = (text: string, attrs = "") =>
  `<li data-type="taskItem" data-checked="false"${attrs}><p>${text}</p></li>`;
const mention = (user: Identity) => `<span data-mention="${user.id}" class="mention">@${user.name}</span>`;
const sync = async (user: Identity, html: string) => {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(user, {
    action: "document.sync",
    workspaceId: wid,
    pageId,
    generation,
    update: Buffer.from(htmlState(html)).toString("base64"),
  });
};
const today = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
})();

test("a task with @person is given to that person, with its due date", async () => {
  await sync(
    anna,
    `<ul data-type="taskList">${task(`Angebot schreiben ${mention(ben)}`, ` data-due="${today}"`)}${task("Eigene Notiz")}${task("Mit Datum", ' data-due="2026-12-24"')}</ul>`,
  );
  const tasks = await myTasks(ben, wid);
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].text, "Angebot schreiben @Ben");
  assert.equal(tasks[0].due, today);
  assert.equal(tasks[0].assigned, true);
  // Ben is told once, as a task (not also as a mention).
  const notes = await all<{ body: string }>("SELECT body FROM notifications WHERE user_id=?", ben.id);
  assert.equal(notes.length, 1);
  assert.match(notes[0].body, /Anna hat dir eine Aufgabe in „Sprint“ gegeben: Angebot schreiben/);
  // Anna's own dated to-dos show for her; undated ones do not.
  assert.deepEqual((await myTasks(anna, wid)).map((t) => t.text), ["Mit Datum"]);
  assert.equal((await bootstrap(ben, wid)).dueTasks, 1);
  // Saving again does not notify again.
  await sync(anna, `<ul data-type="taskList">${task(`Angebot schreiben ${mention(ben)}`, ` data-due="${today}"`)}</ul><p>mehr</p>`);
  assert.equal((await all("SELECT 1 FROM notifications WHERE user_id=?", ben.id)).length, 1);
});

test("due tasks remind their person once", async () => {
  assert.equal(await processDueTasks(today), 1);
  assert.equal(await processDueTasks(today), 0);
  const reminder = (await one<{ body: string }>("SELECT body FROM notifications WHERE user_id=? AND kind='task_due'", ben.id))!;
  assert.match(reminder.body, /Heute fällig: Angebot schreiben/);
});

test("ticking a task off in the list changes the document", async () => {
  const [mine] = await myTasks(ben, wid);
  await assert.rejects(
    async () => await command(ben, { action: "task.update", pageId, rowId: null, index: 0, text: "Anderer Text", checked: true }),
    /inzwischen geändert/,
  );
  await command(ben, { action: "task.update", pageId, rowId: null, index: mine.index, text: mine.text, checked: true });
  const html = String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html);
  assert.match(html, /data-checked="true"/);
  assert.equal((await myTasks(ben, wid)).length, 0);
  assert.equal((await myTasks(ben, wid, true))[0].checked, true);
  // Changing the due date works the same way.
  const [done] = await myTasks(ben, wid, true);
  await command(ben, { action: "task.update", pageId, index: done.index, text: done.text, due: "2027-01-05" });
  assert.match(String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html), /data-due="2027-01-05"/);
});

test("tasks written before indexing are picked up once", async () => {
  await run("DELETE FROM doc_tasks");
  await run("DELETE FROM instance_state WHERE key='doc_tasks_indexed'");
  await backfillDocTasks();
  assert.equal((await myTasks(ben, wid, true)).length, 1);
});

const syncPage = async (user: Identity, workspaceId: string, target: string, html: string) => {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", target))!.generation);
  await command(user, {
    action: "document.sync",
    workspaceId,
    pageId: target,
    generation,
    update: Buffer.from(htmlState(html)).toString("base64"),
  });
};

test("tasks in the own journal count without @mention and without a date", async () => {
  const journal = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Tagebuch", kind: "journal" })).id;
  const { dayId } = z.looseObject({ dayId: z.string() }).parse(await command(anna, { action: "journal.roll", workspaceId: wid, pageId: journal, date: today }));
  await syncPage(anna, wid, dayId, `<ul data-type="taskList">${task("Zahnarzt anrufen")}${task("Blumen gießen", ` data-due="${today}"`)}</ul>`);
  const mine = (await myTasks(anna, wid)).filter((t) => t.journal);
  assert.deepEqual(mine.map((t) => t.text).sort(), ["Blumen gießen", "Zahnarzt anrufen"]);
  // Only for the journal's person, and they count for the badge.
  assert.equal((await myTasks(ben, wid)).some((t) => t.journal), false);
  assert.equal((await bootstrap(anna, wid)).dueTasks, 1);
  // The next day takes the open tasks along; each is listed once, in the new day.
  const { rollJournal } = await import("../modules/journal/journal");
  const next = new Date(`${today}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const tomorrow = next.toISOString().slice(0, 10);
  const journalPage = (await one<import("../modules/shared/types").Page>("SELECT * FROM pages WHERE id=?", journal))!;
  const { dayId: nextDay } = await rollJournal(anna, journalPage, tomorrow, today);
  const moved = (await myTasks(anna, wid)).filter((t) => t.journal);
  assert.deepEqual(moved.map((t) => t.text).sort(), ["Blumen gießen", "Zahnarzt anrufen"]);
  assert.ok(moved.every((t) => t.pageId === nextDay));
  // Moving tasks tells nobody anything.
  assert.equal((await all("SELECT 1 FROM notifications WHERE user_id=? AND kind='mention'", anna.id)).length, 0);
});

test("tasks of the other workspaces come separately, per workspace", async () => {
  const other = await createWorkspace(anna.id, "Privat");
  const otherSpace = (await bootstrap(anna, other)).spaces[0].id;
  const note = createdResult(await command(anna, { action: "page.create", workspaceId: other, spaceId: otherSpace, title: "Umzug", kind: "document" })).id;
  await syncPage(anna, other, note, `<ul data-type="taskList">${task("Kartons kaufen", ' data-due="2026-12-01"')}</ul>`);
  assert.equal((await myTasks(anna, wid)).some((t) => t.text === "Kartons kaufen"), false);
  const groups = await otherWorkspaceTasks(anna, wid);
  assert.deepEqual(groups.map((g) => g.name), ["Privat"]);
  assert.deepEqual(groups[0].tasks.map((t) => t.text), ["Kartons kaufen"]);
  // Seen from "Privat", the team's tasks are the other ones.
  assert.equal((await otherWorkspaceTasks(anna, other))[0].name, "Team");
  // Ben is not in "Privat".
  assert.deepEqual(await otherWorkspaceTasks(ben, wid), []);
});

test("ticking a task off in the list ticks off its subtasks", async () => {
  const nested = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Umzug", kind: "document" })).id;
  await syncPage(anna, wid, nested, `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="2026-12-01"><p>Umziehen</p><ul data-type="taskList">${task("Kartons")}</ul></li>${task("Danach")}</ul>`);
  const parent = (await myTasks(anna, wid)).find((t) => t.text === "Umziehen")!;
  await command(anna, { action: "task.update", pageId: nested, index: parent.index, text: parent.text, checked: true });
  const html = String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", nested))!.html);
  assert.equal((html.match(/data-checked="true"/g) || []).length, 2);
  assert.match(html, /data-checked="false"[^>]*>(<label[^]*?)?<div><p>Danach/);
});

// #53: tasks in a record's content go with the record – deleted, restored,
// purged, or turned into a page.
test("tasks of a deleted record leave My tasks and come back with it", async () => {
  const { indexRowTasks } = await import("../modules/tasks/doc-tasks");
  const { requirePage } = await import("../modules/workspaces/permissions");
  const db = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Aufträge", kind: "database" })).id;
  const record = async (title: string) => {
    const rowId = createdResult(await command(anna, { action: "row.create", pageId: db, cells: { title } })).id;
    const html = `<ul data-type="taskList">${task(`${title} prüfen ${mention(ben)}`, ` data-due="${today}"`)}</ul>`;
    await run("INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?)", rowId, Buffer.from(htmlState(html)), html, id());
    await indexRowTasks(anna, await requirePage(anna, db), rowId);
    return rowId;
  };
  const texts = async () => (await myTasks(ben, wid)).map((t) => t.text).filter((t) => /prüfen/.test(t));
  const kept = await record("Alpha");
  const gone = await record("Beta");
  assert.deepEqual((await texts()).sort(), ["Alpha prüfen @Ben", "Beta prüfen @Ben"]);
  // Deleted: out of My tasks, no reminder.
  await command(anna, { action: "row.delete", pageId: db, rowId: gone });
  assert.deepEqual(await texts(), ["Alpha prüfen @Ben"]);
  await run("DELETE FROM task_reminders");
  assert.ok(!(await all<{ text: string }>("SELECT text FROM doc_tasks WHERE row_id=?", gone)).length);
  // Restored from the trash: back.
  await command(anna, { action: "row.trash.restore", pageId: db, trashId: gone });
  assert.deepEqual((await texts()).sort(), ["Alpha prüfen @Ben", "Beta prüfen @Ben"]);
  // Deleted and purged: gone for good.
  await command(anna, { action: "row.delete", pageId: db, rowId: gone });
  await command(anna, { action: "row.trash.purge", pageId: db, trashId: gone });
  assert.deepEqual(await texts(), ["Alpha prüfen @Ben"]);
  // Turned into a page: listed once, from the page.
  await command(anna, { action: "record.toPage", pageId: db, rowId: kept, spaceId: space, parentId: null, keepProperties: true });
  const after = (await myTasks(ben, wid)).filter((t) => t.text === "Alpha prüfen @Ben");
  assert.equal(after.length, 1);
  assert.equal(after[0].rowId ?? null, null);
  // Orphans from before the fix are removed by the migration's statement.
  await run("INSERT INTO doc_tasks(id,page_id,row_id,idx,text,checked,assignee,due,workspace_id,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)", id(), db, id(), 0, "Waise", 0, ben.id, today, wid, Date.now());
  // Until then, the lists already leave them out.
  assert.ok(!(await myTasks(ben, wid)).some((t) => t.text === "Waise"));
  await run("DELETE FROM doc_tasks WHERE row_id<>'' AND NOT EXISTS (SELECT 1 FROM rows r WHERE r.id=doc_tasks.row_id AND r.page_id=doc_tasks.page_id)");
  assert.ok(!(await one("SELECT 1 FROM doc_tasks WHERE text='Waise'")));
});

// The further states (#201): in progress, deferred and unknown Obsidian
// symbols are open tasks; cancelled is closed (not done, no reminder).
test("in progress, deferred and other symbols stay in My tasks; cancelled leaves it", async () => {
  const cancelled = `<li data-type="taskItem" data-checked="true" data-status="cancelled"><p>Abgesagt ${mention(ben)}</p></li>`;
  await sync(
    anna,
    `<ul data-type="taskList">${task(`Läuft ${mention(ben)}`, ' data-status="progress"')}${task(`Später ${mention(ben)}`, ' data-status="deferred"')}${task(`Frage ${mention(ben)}`, ' data-symbol="?"')}${cancelled}${task(`Heute fällig ${mention(ben)}`, ` data-status="progress" data-due="${today}"`)}</ul>`,
  );
  const open = (await myTasks(ben, wid)).filter((t) => t.pageId === pageId);
  assert.deepEqual(
    open.map((t) => [t.text, t.status]).sort(),
    [["Frage @Ben", "open"], ["Heute fällig @Ben", "progress"], ["Läuft @Ben", "progress"], ["Später @Ben", "deferred"]],
  );
  const everything = await myTasks(ben, wid, true);
  assert.deepEqual(everything.filter((t) => t.text === "Abgesagt @Ben").map((t) => [t.checked, t.status]), [[true, "cancelled"]]);
  // The morning reminder comes for the task in progress.
  await run("DELETE FROM task_reminders");
  await run("DELETE FROM notifications");
  await processDueTasks(today);
  assert.deepEqual((await all<{ body: string }>("SELECT body FROM notifications WHERE user_id=?", ben.id)).map((n) => n.body.replace(/ \(.*$/, "")).sort(), ["Heute fällig: Alpha prüfen @Ben", "Heute fällig: Heute fällig @Ben"]);
  // Ticked off in My tasks: the task in progress is done (its state goes).
  const running = open.find((t) => t.text === "Läuft @Ben")!;
  await command(ben, { action: "task.update", pageId, index: running.index, text: running.text, checked: true });
  const html = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
  assert.doesNotMatch(html, /data-status="progress"><label><input type="checkbox" checked/);
  assert.equal((await one<{ status: string | null; checked: number }>("SELECT status,checked FROM doc_tasks WHERE page_id=? AND text='Läuft @Ben'", pageId))!.status, null);
  // A state set directly.
  const later = open.find((t) => t.text === "Später @Ben")!;
  await command(ben, { action: "task.update", pageId, index: later.index, text: later.text, status: "cancelled" });
  assert.ok(!(await myTasks(ben, wid)).some((t) => t.text === "Später @Ben"));
  assert.equal((await one<{ status: string }>("SELECT status FROM doc_tasks WHERE page_id=? AND text='Später @Ben'", pageId))!.status, "cancelled");
});

// #511: "Auch Aufgaben ohne Person aus meinen Seiten" – off by default;
// on, My tasks also lists the open unassigned tasks without a date in the
// pages the person created, never those in other people's pages.
test("the switch for unassigned tasks from my pages", async () => {
  const { userUnassignedTasks } = await import("../modules/tasks/unassigned-tasks-pref");
  const { openTasksEverywhere } = await import("../modules/tasks/doc-tasks");
  const mine = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Notizen", kind: "document" })).id;
  const bens = createdResult(await command(ben, { action: "page.create", workspaceId: wid, spaceId: space, title: "Bens Liste", kind: "document" })).id;
  await syncPage(anna, wid, mine, `<ul data-type="taskList">${task("Ohne Datum notieren")}${task("Mit Datum notieren", ` data-due="${today}"`)}${task(`Für Ben ${mention(ben)}`)}</ul>`);
  await syncPage(ben, wid, bens, `<ul data-type="taskList">${task("Bens Notiz")}</ul>`);
  const texts = async (user: Identity) => (await myTasks(user, wid)).map((t) => t.text).sort();
  const badge = async (user: Identity) => (await bootstrap(user, wid)).dueTasks;

  // Off (the default): as before – only the dated one of Anna's own.
  assert.equal(await userUnassignedTasks(anna.id), false);
  const before = await texts(anna);
  const badgeBefore = await badge(anna);
  assert.ok(before.includes("Mit Datum notieren"));
  assert.ok(!before.includes("Ohne Datum notieren"));
  assert.ok(!before.includes("Bens Notiz"));

  // On: the undated one comes too, marked; nothing of Ben's page.
  assert.deepEqual(await command(anna, { action: "tasks.unassigned", unassigned: true }), { unassigned: true });
  assert.equal(await userUnassignedTasks(anna.id), true);
  const after = await myTasks(anna, wid);
  // Everything listed before stays; what comes is unassigned, undated and in
  // pages Anna created (here also the starter tasks of her workspace).
  const added = after.filter((t) => !before.includes(t.text));
  assert.ok(before.every((text) => after.some((t) => t.text === text)));
  assert.ok(added.some((t) => t.text === "Ohne Datum notieren" && t.pageId === mine));
  for (const t of added) {
    assert.equal(t.fromMyPages, true);
    assert.equal(t.due, null);
    assert.equal((await one<{ created_by: string }>("SELECT created_by FROM pages WHERE id=?", t.pageId))!.created_by, anna.id);
  }
  assert.ok(after.filter((t) => t.fromMyPages).every((t) => added.includes(t)));
  assert.ok(!after.some((t) => t.text === "Bens Notiz"));
  assert.ok((await openTasksEverywhere(anna)).some((t) => t.text === "Ohne Datum notieren" && t.fromMyPages));
  // A task without a date is never due: the badge stays.
  assert.equal(await badge(anna), badgeBefore);
  // The switch is Anna's: Ben's list is unchanged, and with his own switch
  // he gets his page's task, never Anna's.
  assert.ok(!(await texts(ben)).includes("Bens Notiz"));
  await command(ben, { action: "tasks.unassigned", unassigned: true });
  assert.ok((await texts(ben)).includes("Bens Notiz"));
  assert.ok(!(await texts(ben)).includes("Ohne Datum notieren"));
  await command(ben, { action: "tasks.unassigned", unassigned: false });
  await assert.rejects(async () => await command(anna, { action: "tasks.unassigned", unassigned: "ja" }));

  // Ticked off in My tasks like any other.
  const undated = after.find((t) => t.text === "Ohne Datum notieren")!;
  await command(anna, { action: "task.update", pageId: mine, rowId: null, index: undated.index, text: undated.text, checked: true });
  assert.match(String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", mine))!.html), /data-checked="true"[^]*Ohne Datum notieren/);
  assert.ok(!(await texts(anna)).includes("Ohne Datum notieren"));
  assert.ok((await myTasks(anna, wid, true)).some((t) => t.text === "Ohne Datum notieren" && t.checked));

  // A page in the trash keeps its tasks out.
  await syncPage(anna, wid, mine, `<ul data-type="taskList">${task("Noch eine")}</ul>`);
  assert.ok((await texts(anna)).includes("Noch eine"));
  await run("UPDATE pages SET deleted_at=? WHERE id=?", new Date().toISOString(), mine);
  assert.ok(!(await texts(anna)).includes("Noch eine"));
  await run("UPDATE pages SET deleted_at=NULL WHERE id=?", mine);

  // Off again: back to the dated ones.
  await command(anna, { action: "tasks.unassigned", unassigned: false });
  assert.ok(!(await texts(anna)).includes("Noch eine"));
});

test("My tasks: dated tasks first by date, then undated; done ones only on request", async () => {
  const ordered = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Reihenfolge", kind: "document" })).id;
  const done = `<li data-type="taskItem" data-checked="true"><p>Ordnung erledigt ${mention(ben)}</p></li>`;
  await syncPage(
    anna,
    wid,
    ordered,
    `<ul data-type="taskList">${task(`Ordnung spät ${mention(ben)}`, ' data-due="2027-03-05"')}${task(`Ordnung ohne ${mention(ben)}`)}${task(`Ordnung früh ${mention(ben)}`, ' data-due="2027-03-01"')}${done}</ul>`,
  );
  const listed = async (includeDone: boolean) =>
    (await myTasks(ben, wid, includeDone)).filter((t) => t.pageId === ordered).map((t) => ({ text: t.text, due: t.due, journal: t.journal, own: t.own, checked: t.checked }));
  assert.deepEqual(await listed(false), [
    { text: "Ordnung früh @Ben", due: "2027-03-01", journal: false, own: false, checked: false },
    { text: "Ordnung spät @Ben", due: "2027-03-05", journal: false, own: false, checked: false },
    { text: "Ordnung ohne @Ben", due: null, journal: false, own: false, checked: false },
  ]);
  assert.deepEqual(
    (await listed(true)).map((t) => t.text).sort(),
    ["Ordnung erledigt @Ben", "Ordnung früh @Ben", "Ordnung ohne @Ben", "Ordnung spät @Ben"],
  );
});
