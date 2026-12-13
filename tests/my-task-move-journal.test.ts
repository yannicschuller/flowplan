// "Heute (Journal)" as a destination of "In Seite verschieben …" in My tasks
// (#1037, modules/api/my-task-move.ts): a task of the own page "Aufgaben" moves to
// today's day of a journal – the day made when it does not exist yet (as
// opening the journal makes it), the existing one used otherwise. Offered
// only to people who may write in the journal and only while the journal
// is on; undo takes the task back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-task-move-journal-"));
const { id, run, one, all } = await import("../modules/platform/db");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { myTasks } = await import("../modules/tasks/doc-tasks");
const { taskMoveTargets, taskMoveUndoInput } = await import("../modules/api/my-task-move");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,locale) VALUES(?,?,?,?,'de')", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const anna = await account("Anna"),
  rita = await account("Rita");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, rita.id, "viewer");
const team = (await bootstrap(anna, wid)).spaces[0].id;
const act = <Input extends { action: string }>(body: Input, as = anna) => command(as, body);
const pageTask = z.looseObject({ target: z.string(), pageId: z.string() });
const moveResult = z.object({ target: z.object({ id: z.string(), kind: z.string() }), undo: taskMoveUndoInput });
function assertMoved(result: Awaited<ReturnType<typeof command>>): asserts result is z.infer<typeof moveResult> {
  moveResult.parse(result);
}
const today = new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const day = { today, zone: "UTC" };
const html = async (pageId: string) => String((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))?.html || "");
const dayOf = async (journalId: string) =>
  await one<Page>("SELECT * FROM pages WHERE parent_id=? AND journal_date=? AND deleted_at IS NULL", journalId, today);
// A task on the own page "Aufgaben" (the default of "Aufgabe hinzufügen").
const addTask = async (text: string) => {
  const added = pageTask.parse(await act({ action: "task.add", workspaceId: wid, text, today, locale: "de", zone: "UTC" }));
  assert.equal(added.target, "page");
  return added.pageId;
};
const taskOf = async (text: string) => (await myTasks(anna, wid, true)).find((t) => t.text.startsWith(text))!;
const move = async (text: string, targetId: string, extra = day) => {
  const task = await taskOf(text);
  const moved = await act({ action: "task.move", source: { kind: "task", pageId: task.pageId, index: task.index, text: task.text }, targetId, ...extra });
  assertMoved(moved);
  return moved;
};

const diary = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Tagebuch", kind: "journal" })).id;

test("“Heute (Journal)” is offered first to whoever may write in the journal", async () => {
  const targets = await taskMoveTargets(anna, wid, null, day);
  assert.deepEqual(
    { ...targets[0], path: undefined },
    { value: `journal:${diary}`, label: "Heute (Journal)", path: undefined, level: 0, kind: "journal" },
  );
  assert.ok(targets[0].path.includes("Tagebuch"));
  // The journal page itself stays a disabled entry of the tree.
  assert.equal(targets.find((t) => t.value === `page:${diary}`)?.disabled, true);
  assert.ok(!(await taskMoveTargets(rita, wid, null, day)).some((t) => t.kind === "journal"), "not for readers");
  const { targets: listed } = z.looseObject({ targets: z.array(z.looseObject({ value: z.string() })) }).parse(
    await act({ action: "task.moveTargets", workspaceId: wid, ...day }),
  );
  assert.equal(listed[0].value, `journal:${diary}`);
});

test("from the tasks document to today's journal day when the day does not exist yet: the day is made", async () => {
  const tasksPage = await addTask("Milch kaufen");
  assert.equal(await dayOf(diary), undefined, "no day yet");
  const moved = await move("Milch kaufen", diary);
  const made = await dayOf(diary);
  assert.ok(made, "today's day was made");
  assert.equal(moved.target.id, made!.id);
  assert.equal(moved.target.kind, "document");
  assert.ok((await html(made!.id)).includes("Milch kaufen"));
  assert.ok(!(await html(tasksPage)).includes("Milch kaufen"), "left the tasks document");
  // Visible in My tasks, on the day's page.
  assert.equal((await taskOf("Milch kaufen")).pageId, made!.id);
  // Undo: back on the tasks document; the day stays.
  await act({ action: "task.move.undo", ...moved.undo });
  assert.ok((await html(tasksPage)).includes("Milch kaufen"));
  assert.ok(!(await html(made!.id)).includes("Milch kaufen"));
});

test("from the tasks document to today's journal day when the day exists: the same day, no second one", async () => {
  const existing = (await dayOf(diary))!;
  assert.ok(existing);
  const tasksPage = await addTask("Brot backen");
  await move("Milch kaufen", diary);
  const moved = await move("Brot backen", diary);
  assert.equal(moved.target.id, existing.id);
  const days = await all<{ id: string }>("SELECT id FROM pages WHERE parent_id=? AND journal_date=? AND deleted_at IS NULL", diary, today);
  assert.deepEqual(days.map((d) => d.id), [existing.id]);
  const text = await html(existing.id);
  assert.ok(text.includes("Milch kaufen") && text.includes("Brot backen"));
  assert.ok(!(await html(tasksPage)).includes("Brot backen"));
  // Already in today's day: not offered there again.
  const targets = await taskMoveTargets(anna, wid, existing.id, day);
  assert.equal(targets.find((t) => t.value === `journal:${diary}`)?.disabled, true);
});

test("several tasks at once (the selection's “move”) go to today's day as well", async () => {
  await addTask("Eins");
  await addTask("Zwei");
  const items = await Promise.all(["Eins", "Zwei"].map(async (t) => {
    const task = await taskOf(t);
    return { kind: "task", pageId: task.pageId, index: task.index, text: task.text };
  }));
  const r = z.looseObject({ done: z.number() }).parse(await act({ action: "tasks.batch", items, op: { kind: "move", targetId: diary, ...day } }));
  assert.equal(r.done, 2);
  const text = await html((await dayOf(diary))!.id);
  assert.ok(text.includes("Eins") && text.includes("Zwei"));
});

test("only what the person sees is listed: no other member's private space or page; same-named spaces told apart", async () => {
  const ben = await account("Ben");
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  // Ben's own page "Aufgaben" in his private space "Privat".
  const added = pageTask.parse(await command(ben, { action: "task.add", workspaceId: wid, text: "Bens Aufgabe", today, locale: "de", zone: "UTC" }));
  const bensPage = (await one<Page>("SELECT * FROM pages WHERE id=?", added.pageId))!;
  const annasPage = (await one<Page>("SELECT * FROM pages WHERE id=?", await addTask("Annas Aufgabe")))!;
  const targets = await taskMoveTargets(anna, wid, null, day);
  assert.ok(!targets.some((t) => t.value === `page:${bensPage.id}` || t.value === `space:${bensPage.space_id}`), "Ben's private space and page are not listed");
  // Anna's own "Aufgaben" can be chosen (from another page).
  assert.equal(targets.find((t) => t.value === `page:${annasPage.id}`)?.disabled, undefined);
  // A team space of Ben's named like Anna's private space: with his name.
  const annasSpace = (await one<{ name: string }>("SELECT name FROM spaces WHERE id=?", annasPage.space_id))!.name;
  const twin = createdResult(await command(ben, { action: "space.create", workspaceId: wid, name: annasSpace, icon: "folder", visibility: "team" }));
  const labels = (await taskMoveTargets(anna, wid, null, day)).filter((t) => t.kind === "space");
  assert.equal(labels.find((t) => t.value === `space:${annasPage.space_id}`)?.label, annasSpace);
  assert.equal(labels.find((t) => t.value === `space:${twin.id}`)?.label, `${annasSpace} (Ben)`);
});

test("readers and a journal switched off for the workspace are refused", async () => {
  await addTask("Nicht für Rita");
  const task = await taskOf("Nicht für Rita");
  await assert.rejects(
    act({ action: "task.move", source: { kind: "task", pageId: task.pageId, index: task.index, text: task.text }, targetId: diary, ...day }, rita),
  );
  await act({ action: "workspace.modules", workspaceId: wid, off: ["journal"] });
  try {
    assert.ok(!(await taskMoveTargets(anna, wid, null, day)).some((t) => t.kind === "journal"), "not offered while off");
    await assert.rejects(move("Nicht für Rita", diary), /nicht verschieben/);
  } finally {
    await act({ action: "workspace.modules", workspaceId: wid, off: [] });
  }
  assert.ok((await taskMoveTargets(anna, wid, null, day)).some((t) => t.kind === "journal"));
});
