// A journal as the target of "Aufgabe hinzufügen" in My tasks (#803,
// modules/tasks/my-task-target.ts, modules/tasks/personal-tasks.ts addToJournal): the choice is
// stored per person and workspace; the task goes into today's day of the
// journal in the person's time zone, the day made as opening the journal
// makes it (template, carried tasks, "beim ersten Schreiben"); it shows in
// My tasks at once; a journal behind a PIN, read-only, in the trash or in
// an end-to-end encrypted space sends the task to the own page with the
// reason, and the choice stays.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-my-task-target-journal-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { htmlState } = await import("../modules/document-model/document-server");
const { rollJournal } = await import("../modules/journal/journal");
const { myTaskTarget, taskTargetJournals } = await import("../modules/tasks/my-task-target");
const { personalTaskPage } = await import("../modules/tasks/personal-tasks");
const { myTasks } = await import("../modules/tasks/doc-tasks");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const anna = await account("Anna"),
  ben = await account("Ben"),
  reader = await account("Rita");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
const team = (await bootstrap(anna, wid)).spaces[0].id;
const act = <Input extends { action: string }>(body: Input, as = anna) => command(as, body);
const zoneDay = (zone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const today = zoneDay("UTC");
const shift = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
function assertReply<S extends z.ZodType>(result: Awaited<ReturnType<typeof command>>, schema: S): asserts result is z.output<S> {
  schema.parse(result);
}
const chosenTarget = z.looseObject({ target: z.looseObject({ kind: z.string() }) });
const addedTask = z.looseObject({
  pageId: z.string(),
  target: z.string(),
  fallback: z.string().nullable(),
  created: z.boolean(),
  task: z.looseObject({ text: z.string(), due: z.string().nullable(), assignee: z.string().nullable() }),
});
const add = async (text: string, as = anna, extra: { zone?: string; today?: string } = {}) => {
  const result = await act({ action: "task.add", workspaceId: wid, text, today, locale: "de", zone: "UTC", ...extra }, as);
  assertReply(result, addedTask);
  return result;
};
const chooseJournal = async (journalId: string, as = anna) => {
  const result = await act({ action: "task.target", workspaceId: wid, journalId }, as);
  assertReply(result, chosenTarget);
  return result;
};
const journal = async (title: string, as = anna, spaceId = team) =>
  createdResult(await act({ action: "page.create", workspaceId: wid, spaceId, title, kind: "journal" }, as)).id;
const html = async (pageId: string) => String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))?.html || "");
const dayOf = async (journalId: string, date: string) =>
  await one<Page>("SELECT * FROM pages WHERE parent_id=? AND journal_date=? AND deleted_at IS NULL", journalId, date);
const inMyTasks = async (who: Identity, text: string) => (await myTasks(who, wid)).some((t) => t.text.includes(text));

const diary = await journal("Tagebuch");

test("journals are offered and the choice is stored per person", async () => {
  const offered = await taskTargetJournals(anna, wid);
  assert.deepEqual(offered.map((j) => j.id), [diary]);
  assert.ok(offered[0].space, "with its space");
  assert.deepEqual(await taskTargetJournals(reader, wid), [], "readers may not write in it");
  await assert.rejects(chooseJournal(diary, reader), /Keine Berechtigung/);
  await assert.rejects(act({ action: "task.target", workspaceId: wid, journalId: diary, databaseId: diary }), /Entweder/);
  const chosen = await chooseJournal(diary);
  assert.deepEqual({ ...chosen.target, icon: "" }, { kind: "journal", id: diary, title: "Tagebuch", icon: "", problem: null });
  assert.equal((await one<{ kind: string }>("SELECT kind FROM my_task_targets WHERE user_id=?", anna.id))!.kind, "journal");
  assert.deepEqual(await myTaskTarget(ben, wid), { kind: "page" }, "only for that person");
});

test("the task lands in today's day with its date, the day made from the template with the carried tasks", async () => {
  await act({ action: "journal.settings", pageId: diary, template: "<h3>Heute</h3><p></p>" });
  // Yesterday with an open task: it is handed over to the new day.
  const yesterday = shift(today, -1);
  const before = (await rollJournal(anna, (await one<Page>("SELECT * FROM pages WHERE id=?", diary))!, yesterday, yesterday)).dayId;
  const old = `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Alte Aufgabe</p></li></ul>`;
  await run("UPDATE documents SET state=?,html=? WHERE page_id=?", htmlState(old), old, before);
  assert.equal(await dayOf(diary, today), undefined);

  const result = await add("Blumen gießen");
  assert.equal(result.target, "journal");
  assert.equal(result.fallback, null);
  assert.equal(result.journalId, diary);
  assert.equal(result.date, today);
  assert.equal(result.created, true);
  const day = (await dayOf(diary, today))!;
  assert.equal(result.pageId, day.id);
  const body = await html(day.id);
  assert.match(body, /Heute/, "the template");
  assert.match(body, /Alte Aufgabe/, "the carried task");
  assert.match(body, /Blumen gießen/);
  assert.match(body, new RegExp(`data-due="${today}"`), "today as its due date");
  assert.deepEqual(result.task, { text: "Blumen gießen", due: today, assignee: null });
  assert.equal(await personalTaskPage(anna, wid), null, "no own page made");
  // In My tasks at once.
  assert.ok(await inMyTasks(anna, "Blumen gießen"));
  // A date in the text is the due date; the day stays today.
  const later = await add("Steuer morgen");
  assert.equal(later.pageId, day.id);
  assert.equal(later.created, false);
  assert.equal(later.task.due, shift(today, 1));
  assert.match(await html(day.id), /Steuer/);
});

test("today in the person's time zone", async () => {
  // A journal of its own: a day ahead hands today's open tasks over.
  const world = await journal("Weltreise");
  await chooseJournal(world);
  for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
    const date = zoneDay(zone);
    const result = await add(`Zone ${zone}`, anna, { zone, today: date });
    assert.equal(result.date, date, zone);
    assert.equal(result.task.due, date);
    assert.equal(result.pageId, (await dayOf(world, date))!.id);
    assert.match(await html(result.pageId), new RegExp(`Zone ${zone}`));
  }
  await chooseJournal(diary);
});

test("a journal that creates its day on the first write: the task is that write", async () => {
  const lazy = await journal("Notizbuch");
  await act({ action: "journal.settings", pageId: lazy, template: "<h3>Vorlage</h3><p></p>", options: { create: "write" } });
  const opened = await rollJournal(anna, (await one<Page>("SELECT * FROM pages WHERE id=?", lazy))!, today, today);
  assert.equal(opened.draft, true, "opening shows a draft");
  assert.equal(await dayOf(lazy, today), undefined);
  await chooseJournal(lazy);
  const result = await add("Erste Zeile");
  const day = (await dayOf(lazy, today))!;
  assert.equal(result.pageId, day.id);
  assert.equal(day.id, opened.dayId, "under the draft's id");
  assert.match(await html(day.id), /Vorlage[\s\S]*Erste Zeile/);
  assert.ok(await inMyTasks(anna, "Erste Zeile"));
  await chooseJournal(diary);
});

test("in a journal someone else keeps, the task is given to me so it shows in My tasks", async () => {
  await chooseJournal(diary, ben);
  const result = await add("Ben räumt auf", ben);
  assert.equal(result.target, "journal");
  assert.equal(result.task.assignee, ben.id);
  assert.ok(await inMyTasks(ben, "Ben räumt auf"));
  // "@name" for someone who may open the day.
  const given = await add("Anna fragen @anna", ben);
  assert.equal(given.unassigned, null);
  assert.equal(given.task.assignee, anna.id);
});

test("today's day in the trash: a fresh one", async () => {
  const day = (await dayOf(diary, today))!;
  await act({ action: "page.delete", pageId: day.id });
  const result = await add("Nach dem Papierkorb");
  assert.notEqual(result.pageId, day.id);
  assert.equal(result.pageId, (await dayOf(diary, today))!.id);
  assert.ok(await inMyTasks(anna, "Nach dem Papierkorb"));
});

test("behind a PIN, read-only, in the trash, encrypted: the own page with the reason; the choice stays", async () => {
  const selectedJournal = async () => {
    const selected = await myTaskTarget(anna, wid);
    assert.equal(selected.kind, "journal");
    return selected;
  };
  const fallsBack = async (reason: string) => {
    const result = await add(`Rückfall ${reason}`);
    assert.equal(result.target, "page", reason);
    assert.equal(result.fallback, reason);
    assert.equal(result.pageId, (await personalTaskPage(anna, wid))!.id);
    assert.equal((await myTaskTarget(anna, wid)).kind, "journal", "the choice stays");
  };
  // A PIN not entered in this session.
  await act({ action: "journal.lock", pageId: diary, pin: "246813" });
  await act({ action: "journal.relock", pageId: diary });
  assert.equal((await selectedJournal()).problem, "locked");
  await fallsBack("locked");
  assert.ok(!(await taskTargetJournals(anna, wid)).some((j) => j.id === diary), "not offered while locked");
  await assert.rejects(chooseJournal(diary), /gesperrt/);
  await act({ action: "journal.unlock", pageId: diary, pin: "246813" });
  assert.equal((await selectedJournal()).problem, null);
  assert.equal((await add("Mit PIN")).target, "journal");
  // Read-only (locked page).
  await run("UPDATE pages SET locked=1 WHERE id=?", diary);
  await fallsBack("readonly");
  await run("UPDATE pages SET locked=0 WHERE id=?", diary);
  // End-to-end encrypted space.
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", team);
  assert.equal((await selectedJournal()).problem, "encrypted");
  assert.equal((await selectedJournal()).title, "", "no name from an encrypted space");
  await fallsBack("encrypted");
  await run("UPDATE spaces SET encrypted=0 WHERE id=?", team);
  // In the trash – restored, it is used again.
  await act({ action: "page.delete", pageId: diary });
  await fallsBack("missing");
  await act({ action: "page.restore", pageId: diary });
  assert.equal((await add("Wieder da")).target, "journal");
  // Purged: the choice goes with it.
  await act({ action: "page.delete", pageId: diary });
  await act({ action: "page.purge", pageId: diary });
  assert.deepEqual(await myTaskTarget(anna, wid), { kind: "page" });
});
