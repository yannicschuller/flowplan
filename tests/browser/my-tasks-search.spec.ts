import { z } from "zod";
// My tasks → search (#865, modules/tasks/ui/my-tasks.tsx, modules/tasks/task-search.ts): the
// search field narrows the list and the board ("/" goes to it, Esc empties
// it, phones open it from a button), and "Aufgabe hinzufügen …" shows the
// open tasks like the one being typed.
import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function setup(page: Page, info: { project: { name: string } }) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const n = `${info.project.name === "desktop" ? "d" : "m"}${Date.now()}`;
  const li = (text: string) =>
    `<li data-type="taskItem" data-checked="false"><p>${text} <span data-mention="${boot.user.id}" class="mention">@${boot.user.name}</span></p></li>`;
  const tiles = `Fliesen aussuchen ${n}`;
  const cafe = `Café eröffnen ${n}`;
  await command({
    action: "page.import",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Umbau ${n}`,
    content: `<ul data-type="taskList">${li(tiles)}${li(cafe)}</ul>`,
    format: "html",
  });
  const db = createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Bauteile ${n}` })).id;
  const schema = (await (await page.request.get(`/api/pages/${db}`)).json()).database;
  await command({
    action: "database.update",
    pageId: db,
    version: schema.version,
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
      { id: "who", name: "Person", type: "person" },
    ],
    views: schema.views,
  });
  const doors = `Türen prüfen ${n}`;
  await command({ action: "row.create", pageId: db, cells: { title: doors, status: "Offen", who: boot.user.id } });
  const tasks = async () =>
    z.array(z.looseObject({ text: z.string() })).parse((await (await page.request.get(`/api/tasks?workspace=${boot.workspace.id}`)).json()).tasks).filter((t) => t.text.includes(n)).map((t) => t.text);
  return { n, tiles, cafe, doors, tasks };
}
const rows = (page: Page) => page.locator(".my-tasks-group li");

test("Search: the list and the board narrow to the words typed – title or page, without accents", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { n, tiles, cafe, doors } = await setup(page, info);
  await page.goto("/#tasks");
  await expect(rows(page).filter({ hasText: tiles })).toBeVisible();
  const field = page.getByRole("searchbox", { name: "Aufgaben durchsuchen" });

  if (info.project.name === "desktop") {
    // "/" goes to the field.
    await page.locator(".utility-title h1").click();
    await page.keyboard.press("/");
    await expect(field).toBeFocused();
    await expect(field).toHaveAttribute("aria-keyshortcuts", "/");
  } else {
    // Phones: a button, 44 px to hit, opens the field.
    await expect(field).toHaveCount(0);
    const open = page.getByRole("button", { name: "Aufgaben durchsuchen" });
    const box = (await open.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    await open.click();
    await expect(field).toBeFocused();
    // The whole field is the target, a row of its own.
    const fieldBox = (await page.locator(".my-tasks-search").boundingBox())!;
    expect(fieldBox.height).toBeGreaterThanOrEqual(44);
    expect(fieldBox.width).toBeGreaterThan(300);
  }
  // Without accents and case: "cafe" finds "Café".
  await field.fill(`CAFE ${n}`);
  await expect(rows(page).filter({ hasText: cafe })).toBeVisible();
  await expect(rows(page).filter({ hasText: tiles })).toHaveCount(0);
  await expect(rows(page).filter({ hasText: doors })).toHaveCount(0);
  // The page's name counts: both tasks of "Umbau".
  await field.fill(`umbau ${n}`);
  await expect(rows(page).filter({ hasText: n })).toHaveCount(2);
  // Records too, by title and by database.
  await field.fill(`turen ${n}`);
  await expect(rows(page).filter({ hasText: doors })).toBeVisible();
  await expect(rows(page).filter({ hasText: n })).toHaveCount(1);
  await field.fill(`bauteile ${n}`);
  await expect(rows(page).filter({ hasText: doors })).toBeVisible();
  // The board too.
  await page.locator(".my-tasks-layout label", { hasText: "Board" }).click();
  await expect(page.locator(".my-task-card", { hasText: doors })).toBeVisible();
  await expect(page.locator(".my-task-card", { hasText: n })).toHaveCount(1);
  await page.locator(".my-tasks-layout label", { hasText: "Liste" }).click();
  // Nothing found: says so, and resets.
  await field.fill(`garten ${n}`);
  await expect(page.locator(".my-tasks-search-empty")).toContainText(`Keine Aufgaben zu „garten ${n}“`);
  await page.locator(".my-tasks-search-empty").getByRole("button", { name: "Suche zurücksetzen" }).click();
  await expect(rows(page).filter({ hasText: n })).toHaveCount(3);
  // Esc empties it.
  if (info.project.name !== "desktop") await page.getByRole("button", { name: "Aufgaben durchsuchen" }).click();
  await field.fill(`cafe ${n}`);
  await expect(rows(page).filter({ hasText: n })).toHaveCount(1);
  await field.press("Escape");
  await expect(rows(page).filter({ hasText: n })).toHaveCount(3);
  if (info.project.name === "desktop") await expect(field).toHaveValue("");
  else {
    // The field closes again into its button.
    await expect(field).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Aufgaben durchsuchen" })).toBeFocused();
  }
  // Not kept: a reload shows everything.
  await page.reload();
  await expect(rows(page).filter({ hasText: n })).toHaveCount(3);
  expect(errors).toEqual([]);
});

test("Adding a task shows the open ones like it; ↓ chooses one, Enter still adds", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { n, tiles, doors, tasks } = await setup(page, info);
  await page.goto("/#tasks");
  await expect(rows(page).filter({ hasText: tiles })).toBeVisible();
  const add = page.getByRole("combobox", { name: "Aufgabe hinzufügen" });
  const listbox = page.getByRole("listbox", { name: /Schon offen/ });
  await add.click();
  // From 2 letters.
  await add.fill("f");
  await expect(listbox).toHaveCount(0);
  await expect(add).toHaveAttribute("aria-expanded", "false");
  await add.fill(`fliesen ${n}`);
  await expect(listbox).toBeVisible();
  await expect(add).toHaveAttribute("aria-expanded", "true");
  await expect(listbox.getByRole("option")).toHaveCount(1);
  await expect(listbox.getByRole("option")).toContainText(tiles);
  await expect(listbox.getByRole("option")).toHaveAttribute("aria-selected", "false");
  // ↑ alone does nothing; ↓ chooses, Enter shows that task – nothing is added.
  await add.press("ArrowUp");
  await expect(add).not.toHaveAttribute("aria-activedescendant", /.+/);
  await add.press("ArrowDown");
  await expect(listbox.getByRole("option")).toHaveAttribute("aria-selected", "true");
  await expect(add).toHaveAttribute("aria-activedescendant", "my-tasks-similar-0");
  await add.press("Enter");
  await expect(rows(page).filter({ hasText: tiles })).toHaveClass(/\bflash\b/);
  await expect(add).toHaveValue(`fliesen ${n}`);
  expect(await tasks()).toHaveLength(2);
  // Enter on the untouched list adds the new task.
  await add.fill(`Fliesen ${n} bestellen`);
  // (Three words: one may be missing – the other project's new task may show too.)
  await expect(listbox.getByRole("option").filter({ hasText: tiles })).toBeVisible();
  await add.press("Enter");
  await expect(rows(page).filter({ hasText: `Fliesen ${n} bestellen` })).toBeVisible();
  await expect.poll(async () => (await tasks()).length).toBe(3);
  // Records too; a click (a tap) shows it.
  await add.fill(`türen ${n}`);
  await expect(listbox.getByRole("option")).toContainText(doors);
  await listbox.getByRole("option").click();
  await expect(rows(page).filter({ hasText: doors })).toHaveClass(/\bflash\b/);
  // Without the focus, no list.
  await page.locator(".utility-title h1").click();
  await expect(listbox).toHaveCount(0);
  expect(errors).toEqual([]);
});
