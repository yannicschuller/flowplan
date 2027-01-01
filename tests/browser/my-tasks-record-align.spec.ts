import { test, expect, type Locator, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// #1110: a record among the tasks lines up with a task from a document – in
// the start page's "Meine Aufgaben" widget its title starts where a task's
// text starts, its database where a task's page starts, and its date sits on
// the database's line, ending where a task's date ends (no third line, no
// room kept for a hidden bell). On the full My tasks page the titles and the
// dates line up as well, the bell right after the date (no "×" column since
// #1118). On a computer and on a phone.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signIn(page: Page) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `align1110:${uid}`, `Ada Align ${uid.slice(0, 6)}`, `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
  db.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  // The first visit makes the person's workspace.
  await page.goto("/#home");
  await expect(page.locator(".workspace-switch").first()).toBeAttached({ timeout: 30_000 });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  return { boot, command };
}
const localToday = (page: Page) =>
  page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });

type Box = { x: number; y: number; width: number; height: number };
const box = async (l: Locator) => (await l.boundingBox()) as Box;
const right = (b: Box) => b.x + b.width;
const middle = (b: Box) => b.y + b.height / 2;
// Title, source and date of a task's row and of a record's.
async function geometry(task: Locator, record: Locator) {
  return {
    task: {
      title: await box(task.locator(":scope > .my-task-text")),
      source: await box(task.locator(":scope > :is(.my-task-page, .my-task-where)")),
      due: await box(task.locator(":scope > .task-due")),
    },
    record: {
      title: await box(record.locator(".my-record-title")),
      source: await box(record.locator(".my-record-db")),
      due: await box(record.locator(".my-record-meta .task-due")),
      people: await box(record.locator(".my-record-people")),
    },
  };
}

test("#1110: a record's row lines up with a task's in the widget and in My tasks", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await signIn(page);
  const stamp = `${Date.now()}`;
  const today = await localToday(page);
  const spaceId = boot.spaces[0].id;
  // A record that lists the person, with a status, due today.
  const db = (await command({ action: "page.create", spaceId, kind: "database", title: `Aufgaben ${stamp}` })).id as string;
  const schema = (await (await page.request.get(`/api/pages/${db}`)).json()).database;
  await command({
    action: "database.update",
    pageId: db,
    version: schema.version,
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
      { id: "who", name: "Person", type: "person" },
      { id: "due", name: "Fällig", type: "date" },
    ],
    views: schema.views,
  });
  const recordTitle = `Eintrag ${stamp}`;
  await command({ action: "row.create", pageId: db, cells: { title: recordTitle, status: "Offen", who: boot.user.id, due: today } });
  await command({
    action: "home.save",
    scope: "workspace",
    layout: { ...boot.home.layout, widgets: [{ id: "mytasks", kind: "tasks", size: "m", config: { max: 6 } }] },
  });
  await page.reload();
  const widget = page.locator('.home-widget[data-widget-kind="tasks"]');
  const field = widget.getByRole("combobox", { name: "Aufgabe hinzufügen" });
  await expect(field).toBeVisible({ timeout: 30_000 });
  // A task in a document, due today, added in the widget.
  const taskText = `Aufgabe ${stamp}`;
  await field.fill(`${taskText} heute`);
  await field.press("Enter");
  const task = widget.locator(".my-tasks-group li:not(.my-record)", { hasText: taskText });
  const record = widget.locator(".my-tasks-group li.my-record", { hasText: recordTitle });
  await expect(task.locator(".task-due")).toBeVisible({ timeout: 15_000 });
  await expect(record.locator(".task-due")).toBeVisible({ timeout: 15_000 });
  await expect(record.locator(".my-record-people .avatar")).toHaveCount(1);
  await page.mouse.move(1, 1);

  const g = await geometry(task, record);
  // The same indent for the title and for the source.
  expect(Math.abs(g.record.title.x - g.task.title.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(g.record.source.x - g.task.source.x)).toBeLessThanOrEqual(1);
  // The dates end at the same edge …
  expect(Math.abs(right(g.record.due) - right(g.task.due))).toBeLessThanOrEqual(1);
  // … each on its source's line (no third line), the person before the date.
  expect(Math.abs(middle(g.task.due) - middle(g.task.source))).toBeLessThanOrEqual(2);
  expect(Math.abs(middle(g.record.due) - middle(g.record.source))).toBeLessThanOrEqual(2);
  expect(Math.abs(middle(g.record.people) - middle(g.record.due))).toBeLessThanOrEqual(2);
  expect(right(g.record.people)).toBeLessThanOrEqual(g.record.due.x);
  expect(g.record.due.x).toBeGreaterThan(right(g.record.source));
  // The status never covers the database's icon and name.
  const status = await box(record.locator(".my-record-status"));
  expect(right(g.record.source)).toBeLessThanOrEqual(status.x);
  // The record's title on the first line, above its database.
  expect(g.record.source.y).toBeGreaterThanOrEqual(g.record.title.y + g.record.title.height - 1);
  // The row's menu "⋯" keeps its 44 px to hit on phones.
  if (info.project.name === "mobile") {
    const more = await box(record.locator(".my-task-more"));
    expect(more.width).toBeGreaterThanOrEqual(44);
    expect(more.height).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  // The sidebar's narrow list: the record's database keeps its name, not only
  // its icon; a task's box stands at the first of its two lines.
  if (info.project.name === "desktop") {
    const long = `Lang ${stamp}: ein Text, der in der schmalen Seitenleiste auf mehreren Zeilen steht`;
    await field.fill(`${long} heute`);
    await field.press("Enter");
    await expect(widget.locator(".my-tasks-group li", { hasText: long })).toBeVisible({ timeout: 15_000 });
    await command({ action: "profile.sidebarTabs", sidebarTabs: true });
    await command({ action: "profile.sidebarTabLayout", sidebarTabLayout: { order: ["pages", "tasks", "calendar", "chat", "mail", "favorites"], hidden: [] } });
    await page.reload();
    const sidebar = page.locator("aside.sidebar");
    await sidebar.getByRole("tab", { name: /^Aufgaben/ }).click();
    const name = sidebar.locator(".my-tasks-group li.my-record", { hasText: recordTitle }).locator(".my-record-db");
    await expect(name).toBeVisible({ timeout: 30_000 });
    expect((await box(name)).width).toBeGreaterThan(50);
    const off = await sidebar.locator(".my-tasks-group li:not(.my-record)", { hasText: long }).evaluate((li) => {
      const range = document.createRange();
      range.selectNodeContents(li.querySelector(".my-task-text")!);
      const lines = [...range.getClientRects()];
      const tick = li.querySelector('input[type="checkbox"]')!.getBoundingClientRect();
      return { lines: new Set(lines.map((r) => Math.round(r.top))).size, by: tick.top + tick.height / 2 - (lines[0].top + lines[0].height / 2) };
    });
    expect(off.lines).toBeGreaterThan(1);
    expect(Math.abs(off.by), JSON.stringify(off)).toBeLessThanOrEqual(2);
    await sidebar.getByRole("tab", { name: /^Seiten/ }).click();
  }

  // My tasks: the titles start and the dates end alike; the record's bell
  // (hidden until hovered or set, #1108) takes a task's bell column.
  await page.goto("/#tasks");
  // (The sidebar's own list stays mounted once it was open.)
  const pageTask = page.locator("main .my-tasks-group li:not(.my-record)", { hasText: taskText });
  const pageRecord = page.locator("main .my-tasks-group li.my-record", { hasText: recordTitle });
  await expect(pageTask.locator(".task-due")).toBeVisible({ timeout: 30_000 });
  await expect(pageRecord.locator(".task-due")).toBeVisible({ timeout: 15_000 });
  await page.mouse.move(1, 1);
  const p = await geometry(pageTask, pageRecord);
  expect(Math.abs(p.record.title.x - p.task.title.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(right(p.record.due) - right(p.task.due))).toBeLessThanOrEqual(1);
  // (hidden on phones while no reminder is set: measured all the same)
  const bellRight = (row: Locator) => row.locator(":scope > .my-task-bell").evaluate((el) => el.getBoundingClientRect().right);
  expect(Math.abs((await bellRight(pageRecord)) - (await bellRight(pageTask)))).toBeLessThanOrEqual(1);
  // #1118: no "×" and no empty column for it – the bell follows the date
  // right after the grid's gap, in a task's row as in a record's.
  await expect(page.locator(".my-tasks-group .my-task-clear")).toHaveCount(0);
  const bellLeft = (row: Locator) => row.locator(":scope > .my-task-bell").evaluate((el) => el.getBoundingClientRect().left);
  expect((await bellLeft(pageTask)) - right(p.task.due)).toBeLessThanOrEqual(12);
  expect((await bellLeft(pageRecord)) - right(p.record.due)).toBeLessThanOrEqual(12);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});
