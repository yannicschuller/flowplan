import { parsedJson } from "../../modules/shared/json-value";
import { z } from "zod";
// My tasks → ⌘Z / Ctrl+Z brings back what was ticked off too soon (#1026,
// modules/tasks/ui/my-tasks.tsx): the toast after ticking off offers
// "Rückgängig"; the keys take back the last tick-off, pressed again the one
// before – a record with its status from before, a task in a document open
// again. Not while typing in a field.
import { test, expect, type Page } from "@playwright/test";
import { chooseSource } from "./my-tasks-filters";
import { createdResult } from "../helpers/created-result";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { command, boot };
}
const localToday = (page: Page) =>
  page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
const row = (page: Page, text: string) => page.locator(".my-tasks-group li", { hasText: text });

test("Ctrl+Z brings back a record and a document task ticked off too soon", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a keyboard shortcut: the desktop");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await signIn(page);
  const stamp = `${Date.now()}`;
  const today = await localToday(page);
  // A task in a document, given to me, due today.
  const taskText = `Angebot schicken ${stamp}`;
  const mention = `<span data-mention="${boot.user.id}" class="mention">@${boot.user.name}</span>`;
  const doc = await command({
    action: "page.import",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Büro ${stamp}`,
    content: `<ul data-type="taskList"><li data-type="taskItem" data-checked="false" data-due="${today}"><p>${taskText} ${mention}</p></li></ul>`,
    format: "html",
  });
  // A record "In Arbeit", given to me, due today.
  const db = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Projekte ${stamp}` })).id;
  const schema = (await (await page.request.get(`/api/pages/${db}`)).json()).database;
  await command({
    action: "database.update",
    pageId: db,
    version: schema.version,
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt"] },
      { id: "who", name: "Person", type: "person" },
      { id: "due", name: "Fällig", type: "date" },
    ],
    views: schema.views,
  });
  const recordTitle = `Website-Relaunch ${stamp}`;
  const rowId = createdResult(await command({ action: "row.create", pageId: db, cells: { title: recordTitle, status: "In Arbeit", who: boot.user.id, due: today } })).id;
  const status = async () => {
    const data = await (await page.request.get(`/api/pages/${db}`)).json();
    return z.array(z.looseObject({ id: z.string(), cells: z.record(z.string(), parsedJson.optional()) })).parse(data.rows).find((x) => x.id === rowId)?.cells.status ?? null;
  };
  const taskChecked = async () =>
    z.array(z.looseObject({ pageId: z.string(), checked: z.boolean() })).parse((await (await page.request.get(`/api/tasks?workspace=${boot.workspace.id}&done=1`)).json()).tasks).find((t) => t.pageId === doc.id)?.checked;

  await page.goto("/#tasks");
  await chooseSource(page, "Alle");
  await expect(row(page, taskText)).toBeVisible();
  await expect(row(page, recordTitle)).toBeVisible();

  // Nothing ticked off yet: Ctrl+Z does nothing.
  await page.locator("main").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(row(page, taskText)).toBeVisible();

  // Tick off the task, then the record; each shows "Rückgängig".
  await row(page, taskText).getByRole("checkbox").click();
  await expect(row(page, taskText)).toHaveCount(0);
  await expect(page.locator(".toast", { hasText: "erledigt" }).getByRole("button", { name: "Rückgängig" })).toBeVisible();
  await expect.poll(taskChecked).toBe(true);
  await row(page, recordTitle).getByRole("checkbox").click();
  await expect(row(page, recordTitle)).toHaveCount(0);
  const toast = page.locator(".toast", { hasText: `„${recordTitle}“ erledigt` });
  await expect(toast.getByRole("button", { name: "Rückgängig" })).toBeVisible();
  await expect.poll(status).toBe("Erledigt");

  // While typing in a field, Ctrl+Z belongs to the field.
  const add = page.getByPlaceholder(/Aufgabe hinzufügen/).first();
  await add.click();
  await page.keyboard.type("x");
  await expect(add).toHaveValue("x");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(add).toHaveValue("");
  await expect(row(page, recordTitle)).toHaveCount(0);
  expect(await status()).toBe("Erledigt");
  await add.blur();

  // Ctrl+Z: the record first (the last one ticked off), with its status from before.
  await page.locator("main").focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(row(page, recordTitle)).toBeVisible();
  await expect.poll(status).toBe("In Arbeit");
  await expect(row(page, recordTitle).locator(".my-record-status")).toHaveText("In Arbeit");
  await expect(row(page, taskText)).toHaveCount(0);
  await expect(toast).toHaveCount(0);

  // Again: the task before it.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(row(page, taskText)).toBeVisible();
  await expect.poll(taskChecked).toBe(false);

  // Nothing left to bring back: a third Ctrl+Z changes nothing.
  await page.keyboard.press("ControlOrMeta+z");
  expect(await taskChecked()).toBe(false);
  expect(await status()).toBe("In Arbeit");
  await expect(row(page, taskText)).toBeVisible();
  await expect(row(page, recordTitle)).toBeVisible();

  // The toast's own button does the same.
  await row(page, recordTitle).getByRole("checkbox").click();
  await expect(row(page, recordTitle)).toHaveCount(0);
  await page.locator(".toast", { hasText: `„${recordTitle}“ erledigt` }).getByRole("button", { name: "Rückgängig" }).click();
  await expect(row(page, recordTitle)).toBeVisible();
  await expect.poll(status).toBe("In Arbeit");

  // Listed in the keyboard shortcuts.
  await page.keyboard.press("ControlOrMeta+/");
  const shortcuts = page.getByRole("dialog");
  await expect(shortcuts.getByText("Zuletzt abgehakte Aufgabe zurückholen (nochmal: die davor)")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});
