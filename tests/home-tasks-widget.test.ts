// #1019: the start page's "Meine Aufgaben" widget (and the dashboard's
// "Meine fälligen Aufgaben" tile) said "Nichts fällig – schön!" while My
// tasks listed several tasks due today. Both read only the tasks from
// documents (lib/doc-tasks.ts myTasks); My tasks also lists the open
// records of a task database with the person in a person property
// (lib/cross-records.ts) – the way a new account usually keeps its tasks,
// since a new database starts as a task list. Now both show what My tasks
// shows, from the same lists and the same filter (lib/my-tasks-filter.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-home-tasks-"));
const { run, id, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { withContentLocale } = await import("../lib/content-locale");
const { homeData, homeAction } = await import("../lib/home-widgets");
const { dashboardData } = await import("../lib/dashboard");
const { myTasks } = await import("../lib/doc-tasks");
const { crossRecords } = await import("../lib/cross-records");
const { MY_TASKS_DEFAULTS, docTaskShown, recordsFilter } = await import("../lib/my-tasks-filter");
import type { Page } from "../lib/types";

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
};
type Result = { id: string } & Record<string, unknown>;
// A fresh sign-up: one person, their own workspace with its welcome pages.
const saskia = await person("Saskia");
const other = await person("Other");
const wid = await createWorkspace(saskia.id, "Saskia");
await run("INSERT INTO members VALUES(?,?,?)", wid, other.id, "editor");
const act = async (input: Record<string, unknown>, as = saskia) => (await command(as, input)) as Result;
const space = (await bootstrap(saskia, wid)).spaces[0].id;

const TODAY = "2026-12-09";
const OVERDUE = "2026-12-01";
const LATER = "2026-12-20";

// A new database starts as a task list ("Aufgabe", Status, "Fällig am",
// "Verantwortlich"): records due today, given to her – as created in the
// table – one without a person, one done, one of someone else.
const tasks = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Aufgaben" })).id;
const record = async (title: string, assignee: string | null, date: string | null, status = "Nicht begonnen") =>
  (await act({ action: "row.create", pageId: tasks, cells: { title, status, ...(assignee ? { assignee } : {}), ...(date ? { date } : {}) } })).id;
await record("Record today", saskia.id, TODAY);
await record("Record overdue", saskia.id, OVERDUE);
await record("Record later", saskia.id, LATER);
await record("Record undated", saskia.id, null);
await record("Record without person", null, TODAY);
await record("Record done", saskia.id, TODAY, "Erledigt");
await record("Record of someone else", other.id, TODAY);
// A task in a document: `[ ]` with a date, and one given to her with @.
const mention = `<span data-mention="${saskia.id}" class="mention">@Saskia</span>`;
const item = (text: string, due?: string) => `<li data-type="taskItem" data-checked="false"${due ? ` data-due="${due}"` : ""}><p>${text}</p></li>`;
await act({
  action: "page.import",
  workspaceId: wid,
  spaceId: space,
  title: "Notizen",
  content: `<ul data-type="taskList">${item("Doc task today", TODAY)}${item(`Doc task for me ${mention}`, TODAY)}${item("Doc task later", LATER)}</ul>`,
  format: "html",
});

// What My tasks lists for a range (components/my-tasks.tsx): the documents'
// list filtered on the client, the records as /api/records answers.
const page = async (range: "today" | "any") => {
  const f = { ...MY_TASKS_DEFAULTS, range };
  const docs = (await myTasks(saskia, wid, f.done)).filter((t) => docTaskShown(t, f, TODAY)).map((t) => t.text);
  const records = (await crossRecords(saskia, wid, recordsFilter(f, TODAY))).records.map((r) => r.title);
  return [...docs, ...records].sort();
};
type Item = { text: string; source: string; pageId: string; rowId: string | null; due: string | null; canEdit: boolean };
const widget = async (config: Record<string, unknown>) => {
  const [answer] = (await withContentLocale("de", async () => await homeData(saskia, { workspaceId: wid, today: TODAY, zone: "Europe/Berlin", widgets: [{ id: "t", kind: "tasks", config: { max: 10, ...config } }] }))).widgets as unknown as { ok: boolean; data: { items: Item[]; total: number } }[];
  assert.ok(answer.ok);
  return answer.data;
};

test("My tasks lists the task records due today (the reporter's list)", async () => {
  assert.deepEqual(await page("today"), ["Doc task for me @Saskia", "Doc task today", "Record overdue", "Record today"]);
});

test("the widget shows what My tasks shows for “due” and for “all open”", async () => {
  const due = await widget({ filter: "due" });
  assert.deepEqual(due.items.map((t) => t.text).sort(), await page("today"));
  assert.equal(due.total, 4);
  const open = await widget({ filter: "open" });
  assert.deepEqual(open.items.map((t) => t.text).sort(), await page("any"));
  assert.equal(open.total, (await page("any")).length);
  // "Heute fällig" set up before #1029 reads as My tasks' "Heute" (with
  // what is overdue); only overdue.
  assert.deepEqual((await widget({ filter: "today" })).items.map((t) => t.text).sort(), await page("today"));
  assert.deepEqual((await widget({ filter: "overdue" })).items.map((t) => t.text), ["Record overdue"]);
  // Overdue first, then today; a record is ticked off as a record.
  assert.equal(due.items[0].text, "Record overdue");
  const row = due.items.find((t) => t.text === "Record today")!;
  assert.equal(row.source, "row");
  assert.equal(row.pageId, tasks);
  assert.ok(row.rowId);
  assert.equal(row.canEdit, true);
  assert.equal(due.items.find((t) => t.text === "Doc task today")!.source, "doc");
});

test("ticking a record off in the widget sets it done and it leaves the list", async () => {
  const row = (await widget({ filter: "due" })).items.find((t) => t.text === "Record today")!;
  await homeAction(saskia, { action: "task.complete", source: "row", pageId: row.pageId, rowId: row.rowId, done: true });
  assert.ok(!(await widget({ filter: "due" })).items.some((t) => t.text === "Record today"));
  assert.ok(!(await page("today")).includes("Record today"));
});

test("a reader sees the records but cannot tick them off", async () => {
  await run("UPDATE members SET role='viewer' WHERE workspace_id=? AND user_id=?", wid, other.id);
  const [answer] = (await homeData(other, { workspaceId: wid, today: TODAY, zone: "UTC", widgets: [{ id: "t", kind: "tasks", config: { filter: "due" } }] })).widgets as unknown as { data: { items: Item[] } }[];
  const mine = answer.data.items.find((t) => t.text === "Record of someone else")!;
  assert.ok(mine);
  assert.equal(mine.canEdit, false);
  await run("UPDATE members SET role='editor' WHERE workspace_id=? AND user_id=?", wid, other.id);
});

// #1029: the widget is a compact My tasks with My tasks' filters, kept in
// its settings (`mine`, set on the widget with home.config).
test("the widget's own filters are My tasks' filters (lib/home-task-filters.ts)", async () => {
  const { widgetTaskFilters, otherWidgetFilters } = await import("../lib/home-task-filters");
  assert.deepEqual(widgetTaskFilters({ filter: "due" }), { ...MY_TASKS_DEFAULTS, range: "today" });
  assert.deepEqual(widgetTaskFilters({ filter: "open" }), MY_TASKS_DEFAULTS);
  assert.deepEqual(widgetTaskFilters({ filter: "overdue" }).range, "overdue");
  assert.deepEqual(widgetTaskFilters({}), { ...MY_TASKS_DEFAULTS, range: "today" });
  const mine = { source: "databases", person: "all", range: "week", done: true } as const;
  // The widget's own choice wins over the old one, and is a copy.
  const read = widgetTaskFilters({ filter: "due", mine });
  assert.deepEqual(read, mine);
  assert.notEqual(read, mine);
  assert.equal(otherWidgetFilters(MY_TASKS_DEFAULTS), 0);
  assert.equal(otherWidgetFilters({ ...MY_TASKS_DEFAULTS, range: "week" }), 0);
  assert.equal(otherWidgetFilters(mine), 3);
});

test("the widget lists what My tasks lists for its own filters", async () => {
  // Source: databases only – the records, not the tasks from documents.
  const records = await widget({ mine: { source: "databases", person: "mine", range: "today", done: false } });
  assert.deepEqual(records.items.map((t) => t.text).sort(), (await page("today")).filter((t) => t.startsWith("Record")));
  // Documents only, next 7 days.
  const docs = await widget({ mine: { source: "documents", person: "mine", range: "week", done: false } });
  assert.ok(docs.items.length > 0 && docs.items.every((t) => t.source === "doc"));
  // Person "all": the records of someone else too.
  const everyone = await widget({ mine: { source: "databases", person: "all", range: "today", done: false } });
  assert.ok(everyone.items.some((t) => t.text === "Record of someone else"));
  // Completed ones on request, marked done.
  const done = await widget({ mine: { source: "databases", person: "mine", range: "today", done: true } });
  const finished = done.items.find((t) => t.text === "Record done") as (Item & { done?: boolean }) | undefined;
  assert.ok(finished?.done);
});

test("the widget keeps its filters in its settings (home.config), nothing else", async () => {
  const S = await import("../lib/home-layout-schema");
  const { homeLayout } = await import("../lib/home-layout");
  const layout = S.defaultLayout();
  layout.widgets.push(S.makeWidget("tasks", "mytasks"));
  await act({ action: "home.save", workspaceId: wid, layout });
  const mine = { source: "all", person: "own", range: "week", done: false };
  await act({ action: "home.config", workspaceId: wid, widgetId: "mytasks", config: { mine } });
  const saved = (await homeLayout(saskia, wid)).layout.widgets.find((w) => w.id === "mytasks")!.config as Record<string, unknown>;
  assert.deepEqual(saved.mine, mine);
  assert.equal(saved.filter, "due");
  await assert.rejects(async () => await act({ action: "home.config", workspaceId: wid, widgetId: "mytasks", config: { mine: { ...mine, range: "soon" } } }));
  await assert.rejects(async () => await act({ action: "home.config", workspaceId: wid, widgetId: "mytasks", config: { mine: { ...mine, extra: 1 } } }));
  await assert.rejects(async () => await act({ action: "home.config", workspaceId: wid, widgetId: "mytasks", config: { source: "view" } }));
  // A stored layout with the filters parses back with them.
  const parsed = S.parseLayout({ version: 1, widgets: [{ id: "t", kind: "tasks", size: "m", config: { mine } }] }).widgets[0].config as { mine?: unknown };
  assert.deepEqual(parsed.mine, mine);
});

test("the dashboard's tile lists the dated records too", async () => {
  const dashboard = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "dashboard", title: "Übersicht" })).id;
  await act({ action: "dashboard.save", pageId: dashboard, tiles: [{ id: "t1", type: "tasks" }] });
  const p = (await one<Page>("SELECT * FROM pages WHERE id=?", dashboard))!;
  const data = (await dashboardData(saskia, p, "owner")).data.t1 as { tasks: { text: string; due: string | null; rowId: string | null }[] };
  const dueByToday = data.tasks.filter((t) => t.due && t.due <= TODAY).map((t) => t.text).sort();
  assert.deepEqual(dueByToday, await page("today"));
  assert.ok(data.tasks.some((t) => t.text === "Record later"));
  assert.ok(!data.tasks.some((t) => t.text === "Record undated"));
});

// The calendar widget's "Meine Aufgaben" and the stats widget's open and
// overdue tasks follow the same lists (#1019).
const home = async (kind: string, config: Record<string, unknown>) => {
  const [answer] = (await homeData(saskia, { workspaceId: wid, today: TODAY, zone: "Europe/Berlin", widgets: [{ id: "w", kind, config }] })).widgets as unknown as { ok: boolean; data: Record<string, any> }[];
  assert.ok(answer.ok);
  return answer.data;
};

test("the calendar widget lists the records due these days among my tasks", async () => {
  await record("Record tomorrow", saskia.id, "2026-12-10");
  await record("Record tomorrow of someone else", other.id, "2026-12-10");
  // A calendar without records, so the tasks are not shown as its events.
  const empty = (await act({ action: "page.create", workspaceId: wid, spaceId: space, kind: "database", title: "Termine" })).id;
  const data = await home("calendar", { sources: [{ pageId: empty, viewId: "calendar" }], range: "week", max: 10 });
  const tasksShown = (data.items as { type: string; title: string; day: string; rowId?: string }[]).filter((i) => i.type === "task");
  assert.deepEqual(tasksShown.map((i) => `${i.day} ${i.title}`).sort(), [
    "2026-12-09 Doc task for me @Saskia",
    "2026-12-09 Doc task today",
    "2026-12-10 Record tomorrow",
  ]);
  assert.ok(tasksShown.find((i) => i.title === "Record tomorrow")!.rowId);
  // Today only.
  const todayOnly = (await home("calendar", { sources: [{ pageId: empty, viewId: "calendar" }], range: "today" })).items as { title: string }[];
  assert.ok(!todayOnly.some((i) => i.title === "Record tomorrow"));
  // With the task database's own calendar as a source the record shows once, as its event.
  const both = (await home("calendar", { sources: [{ pageId: tasks, viewId: "calendar" }], range: "week", max: 10 })).items as { type: string; title: string }[];
  assert.equal(both.filter((i) => i.title === "Record tomorrow").length, 1);
});

test("the stats widget counts open and overdue tasks as My tasks lists them", async () => {
  const data = await home("stats", {});
  const open = await page("any");
  assert.equal(data.openTasks, open.length);
  assert.ok(open.includes("Record overdue") && open.includes("Record undated"));
  // Overdue: the one record due before today (no document task is).
  assert.equal(data.overdueTasks, 1);
});
