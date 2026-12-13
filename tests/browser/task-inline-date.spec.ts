import { test, expect, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { join } from "node:path";

// Document tasks like My tasks (#996, #997, #998): a date typed at the end
// of a task's line is offered as a chip – Enter makes it the due date and
// takes the words out, Escape keeps the text; "@" in a task lists people
// first (yourself first) and gives the task to the person picked – an avatar
// next to the date instead of a name in the text, removed from its menu.
// Outside tasks "@" stays as it was. Desktop and phone, light and dark.
const SHOTS = process.env.ISSUE_SHOTS || "test-results/task-inline-date";
const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

async function setup(page: Page, title: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  // A second member of the workspace, named to come first by name.
  const other = randomUUID();
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(other, other, `Aaron ${other.slice(0, 6)}`, `${other}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(boot.workspace.id, other, "editor");
  db.close();
  const html = `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Erste Aufgabe</p></li></ul><p>Notizen</p>`;
  const { id } = await command({ action: "page.import", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, content: html, format: "html" });
  await page.goto(`/#page=${id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toContainText("Erste Aufgabe", { timeout: 30_000 });
  const skip = page.getByRole("button", { name: "Überspringen" });
  if (await skip.waitFor({ timeout: 3000 }).then(() => true, () => false)) await skip.click();
  return { boot, editor, other, id };
}
// A new task after the first one, with the caret in it.
async function newTask(page: Page, editor: ReturnType<Page["getByLabel"]>) {
  const tasks = editor.locator("li[data-checked]");
  const count = await tasks.count();
  await tasks.last().locator(":scope > div > p").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(tasks).toHaveCount(count + 1);
  return tasks.last();
}

test("a date at the end of a task's line becomes its due date; Escape keeps the text", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { editor } = await setup(page, `Datum ${info.project.name} ${Date.now()}`);
  const chip = page.locator(".task-date-suggest");

  // "Bericht morgen" – the chip offers tomorrow; Enter takes it.
  const task = await newTask(page, editor);
  await page.keyboard.type("Bericht morgen");
  await expect(chip).toBeVisible();
  await expect(chip).toContainText("Morgen");
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: `${SHOTS}/${info.project.name}-${scheme}-date-chip.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
  const count = await editor.locator("li[data-checked]").count();
  await page.keyboard.press("Enter");
  await expect(chip).toHaveCount(0);
  await expect(task).toHaveAttribute("data-due", localDay(1));
  await expect(task.locator(":scope > div > p")).toHaveText("Bericht");
  await expect(task.locator(".task-due")).toContainText("Morgen");
  // Enter only took the date: no new task.
  await expect(editor.locator("li[data-checked]")).toHaveCount(count);

  // Escape: the words stay text, and Enter then makes a new task as always.
  const second = await newTask(page, editor);
  await page.keyboard.type("Anruf übermorgen");
  await expect(chip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(chip).toHaveCount(0);
  await expect(second.locator(":scope > div > p")).toHaveText("Anruf übermorgen");
  await expect(second).not.toHaveAttribute("data-due", /.+/);
  await page.keyboard.press("Enter");
  await expect(editor.locator("li[data-checked]")).toHaveCount(count + 2);

  // A repeat, picked with a click.
  await page.keyboard.type("Müll rausbringen jeden Montag");
  await expect(chip).toContainText("Jeden Mo");
  await chip.click();
  const third = editor.locator("li[data-checked]").last();
  await expect(third).toHaveAttribute("data-repeat", "weekly/1/d=1");
  await expect(third.locator(":scope > div > p")).toHaveText("Müll rausbringen");

  // Outside a task nothing is offered.
  await editor.getByText("Notizen", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" morgen");
  await expect(chip).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("@ in a task: people first, the person picked gets the task as an avatar", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, editor, other } = await setup(page, `Zuweisen ${info.project.name} ${Date.now()}`);
  const dialog = page.getByRole("dialog", { name: "Seite, Eintrag oder Person erwähnen" });
  const options = dialog.getByRole("option");

  // Outside a task: as before (pages before people).
  await editor.getByText("Notizen", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.press(" ");
  await page.keyboard.press("@");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("h3").first()).not.toHaveText("Aufgabe zuweisen");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // In a task: the people first, yourself at the top.
  const task = editor.locator("li[data-checked]").first();
  await task.locator(":scope > div > p").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" morgen");
  await page.keyboard.press("Enter");
  await expect(task).toHaveAttribute("data-due", localDay(1));
  // The date went with its word: a space before the @, as one types it.
  await page.keyboard.press(" ");
  await page.keyboard.press("@");
  await expect(dialog).toBeVisible();
  await expect(dialog.locator("h3").first()).toHaveText("Aufgabe zuweisen");
  await expect(options.first()).toContainText(`@${boot.user.name}`);
  // Other people of the shared demo workspace may come in between.
  // Each run adds its own Aaron to the shared demo workspace: pick this one.
  const aaron = `Aaron ${other.slice(0, 6)}`;
  await expect(options.filter({ hasText: `@${aaron}` })).toHaveCount(1);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: `${SHOTS}/${info.project.name}-${scheme}-people-first.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });

  // Picked: the avatar next to the date, no name in the text.
  await options.filter({ hasText: `@${aaron}` }).click();
  await expect(dialog).toHaveCount(0);
  await expect(task).toHaveAttribute("data-assignees", new RegExp(other));
  await expect(task.locator(":scope > div > p")).toHaveText("Erste Aufgabe");
  await expect(task.locator(".mention")).toHaveCount(0);
  const avatar = task.locator(".task-people .task-assignee");
  await expect(avatar).toHaveCount(1);
  await expect(avatar).toHaveAttribute("aria-label", `Zugewiesen an ${aaron}`);
  // Before the date chip, on the same line.
  const [a, d] = [await avatar.boundingBox(), await task.locator(".task-due").boundingBox()];
  expect(a!.x + a!.width).toBeLessThanOrEqual(d!.x);
  expect(Math.abs(a!.y + a!.height / 2 - (d!.y + d!.height / 2))).toBeLessThan(4);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: `${SHOTS}/${info.project.name}-${scheme}-assigned.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });

  // The avatar's menu takes the person off again.
  await avatar.click();
  const menu = page.getByRole("dialog", { name: "Zugewiesene Person" });
  await expect(menu).toContainText(aaron);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-light-avatar-menu.png` });
  await menu.getByRole("button", { name: "Zuweisung entfernen" }).click();
  await expect(task).not.toHaveAttribute("data-assignees", /.+/);
  await expect(task.locator(".task-people")).toHaveCount(0);
  await expect(task).toHaveAttribute("data-due", localDay(1));
  expect(errors).toEqual([]);
});
