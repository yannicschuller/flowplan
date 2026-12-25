import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { menuLevel, searchPageMenu } from "./page-top-bar";

// #810: a task made recurring from its date picker, ticked off – the next
// one appears right after it (and in My tasks), undo takes both back; a
// reminder of a page from its menu, listed under "Meine Erinnerungen".
// Desktop and phone.
async function setup(page: Page) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  return { boot, command };
}
const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

test("make a task recurring, tick it off: the next one follows", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await setup(page);
  const title = `Haushalt ${info.project.name} ${Date.now()}`;
  const due = localDay(0);
  const html = `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="${due}"><p>Müll rausbringen</p></li><li data-type="taskItem" data-checked="false"><p>Einkaufen</p></li></ul>`;
  const { id } = await command({ action: "page.import", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, content: html, format: "html" });
  await page.goto(`/#page=${id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toContainText("Einkaufen", { timeout: 30_000 });
  const tasks = editor.locator("li[data-checked]", { has: page.locator(":scope > div > p", { hasText: /^Müll rausbringen$/ }) });

  // The date chip opens the picker: "Wöchentlich" makes it repeat.
  await tasks.first().locator(".task-due").click();
  const picker = page.locator(".task-due-popover");
  await expect(picker).toBeVisible();
  // The system date picker may have opened over it: Escape closes only that.
  await picker.getByLabel("Wiederholen").selectOption("weekly");
  await expect(tasks.first()).toHaveAttribute("data-repeat", "weekly/1");
  await expect(picker).toContainText("Wenn erledigt, folgt die nächste Aufgabe am");
  await page.screenshot({ path: `test-results/task-repeat/${info.project.name}-picker.png` });
  await page.mouse.click(5, 5);
  await expect(picker).toHaveCount(0);
  await expect(tasks.first().locator(".task-repeat-icon")).toHaveCount(1);

  // Ticked off: done, and the next one (open, a week later) right after it.
  await tasks.first().locator("> label input").check();
  await expect(tasks).toHaveCount(2);
  await expect(tasks.nth(0)).toHaveAttribute("data-checked", "true");
  await expect(tasks.nth(1)).toHaveAttribute("data-checked", "false");
  await expect(tasks.nth(1)).toHaveAttribute("data-due", localDay(7));
  await expect(tasks.nth(1)).toHaveAttribute("data-repeat", "weekly/1");
  await expect(tasks.nth(0)).not.toHaveAttribute("data-repeat", /.*/);
  // In My tasks once the document is saved.
  await expect
    .poll(async () => z.array(z.looseObject({ pageId: z.string(), text: z.string(), due: z.string().nullable(), repeat: z.string().nullish() })).parse((await (await page.request.get(`/api/tasks?workspace=${boot.workspace.id}`)).json()).tasks).filter((t) => t.pageId === id && t.text === "Müll rausbringen").map((t) => [t.due, t.repeat ?? null]), { timeout: 15_000 })
    .toEqual([[localDay(7), "weekly/1"]]);

  // One undo takes the tick and the next task back.
  await editor.locator("p", { hasText: /^Einkaufen$/ }).click();
  await page.keyboard.press(process.platform === "darwin" ? "Meta+z" : "Control+z");
  await expect(tasks).toHaveCount(1);
  await expect(tasks.first()).toHaveAttribute("data-checked", "false");
  expect(errors).toEqual([]);
});

test("set a page reminder and find it under 'Meine Erinnerungen'", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await setup(page);
  const title = `Bericht ${info.project.name} ${Date.now()}`;
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title });
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".tiptap")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
  await searchPageMenu(page, "Erinnern");
  await menuLevel(page);
  await page.getByRole("menuitem", { name: "Erinnern …" }).click();
  const dialog = page.getByRole("dialog", { name: "Erinnern …" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("radio", { name: /^Morgen, 0?9:00/ }).click();
  await dialog.getByLabel("Notiz (optional)").fill("Zahlen prüfen");
  await expect(dialog).toContainText("Erinnerung am");
  await page.screenshot({ path: `test-results/task-repeat/${info.project.name}-reminder.png` });
  await dialog.getByRole("button", { name: "Erinnern", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const stored = z.array(z.looseObject({ at: z.string(), note: z.string() })).parse((await command({ action: "pageReminder.list", pageId: id })).reminders);
  expect(stored).toHaveLength(1);
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(9, 0, 0, 0);
  expect(stored[0].at).toBe(tomorrow.toISOString());
  expect(stored[0].note).toBe("Zahlen prüfen");

  await page.goto("/#tasks");
  const mine = page.locator(".my-reminders");
  await expect(mine).toContainText("Meine Erinnerungen", { timeout: 30_000 });
  const entry = mine.locator("li", { hasText: title });
  await expect(entry).toContainText("Zahlen prüfen");
  await page.screenshot({ path: `test-results/task-repeat/${info.project.name}-my-reminders.png` });
  // Change it: the dialog opens with its time and note.
  await entry.getByRole("button", { name: `Erinnerung an ${title} ändern` }).click();
  const edit = page.getByRole("dialog", { name: "Erinnerung ändern" });
  await expect(edit.getByLabel("Notiz (optional)")).toHaveValue("Zahlen prüfen");
  await edit.getByRole("button", { name: "Abbrechen" }).click();
  await entry.getByRole("button", { name: `Erinnerung an ${title} löschen` }).click();
  await expect(entry).toHaveCount(0);
  expect((await command({ action: "pageReminder.list", pageId: id })).reminders).toHaveLength(0);
  expect(errors).toEqual([]);
});
