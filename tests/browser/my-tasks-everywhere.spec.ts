// My tasks → "Alle Arbeitsbereiche" and the board (#564,
// components/my-tasks.tsx, components/my-tasks-board.tsx).
import { test, expect, type Page } from "@playwright/test";
import { withTaskFilters } from "./my-tasks-filters";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { command, boot };
}
// A page with one task given to the demo person (so it stays without a date too).
const taskPage = (boot: { user: { id: string; name: string } }, text: string, due: string | null) =>
  `<ul data-type="taskList"><li data-type="taskItem" data-checked="false"${due ? ` data-due="${due}"` : ""}><p>${text} <span data-mention="${boot.user.id}" class="mention">@${boot.user.name}</span></p></li></ul>`;
const localToday = (page: Page) =>
  page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });

test("Alle Arbeitsbereiche: one list with the workspace of each task, filtered, opened in its workspace", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await signIn(page);
  const stamp = `${info.project.name} ${Date.now()}`;
  const name = `Büro ${stamp}`;
  const other = await command({ action: "workspace.create", name });
  const otherBoot = await (await page.request.get(`/api/bootstrap?workspace=${other.id}`)).json();
  const current = (await (await page.request.get("/api/bootstrap")).json()).workspace;
  test.skip(current.id === other.id, "The new workspace became the current one.");
  const there = `Pläne einreichen ${stamp}`;
  const here = `Angebot prüfen ${stamp}`;
  await command({ action: "page.import", workspaceId: other.id, spaceId: otherBoot.spaces[0].id, title: `Bauantrag ${stamp}`, content: taskPage(boot, there, "2020-01-01"), format: "html" });
  await command({ action: "page.import", workspaceId: current.id, spaceId: boot.spaces[0].id, title: `Angebot ${stamp}`, content: taskPage(boot, here, "2020-01-02"), format: "html" });

  await page.goto("/#tasks");
  // This workspace: the other one's task in its own section.
  await expect(page.locator(".my-tasks-others")).toContainText(there);
  // In "Filter" since #612; then a chip for it below the row.
  await withTaskFilters(page, (filters) => filters.getByRole("radiogroup", { name: "Arbeitsbereiche" }).getByRole("radio", { name: "Alle Arbeitsbereiche" }).check());
  const scopeChip = page.getByRole("group", { name: "Gesetzte Filter" }).getByRole("button", { name: "Filter entfernen: Alle Arbeitsbereiche" });
  await expect(scopeChip).toBeVisible();
  const thereItem = page.locator(".my-tasks-group li", { hasText: there });
  const hereItem = page.locator(".my-tasks-group li", { hasText: here });
  await expect(thereItem).toBeVisible();
  await expect(hereItem).toBeVisible();
  // Both in "Überfällig", each with its workspace; no second section.
  await expect(page.locator(".my-tasks-group.overdue")).toContainText(there);
  await expect(thereItem.locator(".my-task-workspace > span:last-child")).toHaveText(name);
  await expect(hereItem.locator(".my-task-workspace > span:last-child")).toHaveText(current.name);
  await expect(page.locator(".my-tasks-others")).toHaveCount(0);
  // The workspace filter: only the other workspace, then all again.
  const chips = page.getByRole("group", { name: "Arbeitsbereiche filtern" });
  await chips.getByRole("button", { name }).click();
  await expect(chips.getByRole("button", { name })).toHaveAttribute("aria-pressed", "true");
  await expect(hereItem).toHaveCount(0);
  await expect(thereItem).toBeVisible();
  await chips.getByRole("button", { name: "Alle", exact: true }).click();
  await expect(hereItem).toBeVisible();
  // Kept on this device.
  await page.reload();
  await expect(scopeChip).toBeVisible();
  await withTaskFilters(page, (filters) => expect(filters.locator('.my-tasks-workspace-scope label[data-active="true"]')).toHaveText("Alle Arbeitsbereiche"));
  await expect(thereItem.locator(".my-task-workspace > span:last-child")).toHaveText(name);
  // Ticking off and the date work across workspaces as in the normal list.
  await thereItem.getByRole("button", { name: /^Fälligkeit von / }).click();
  await page.getByRole("menuitem", { name: "Datum entfernen" }).click();
  await expect(page.locator(".my-tasks-group", { hasText: "Ohne Datum" }).locator("li", { hasText: there })).toBeVisible();
  // The chip goes back to this workspace; the filter again brings all.
  await scopeChip.click();
  await expect(page.locator(".my-tasks-others")).toContainText(there);
  await expect(page.getByRole("group", { name: "Arbeitsbereiche filtern" })).toHaveCount(0);
  await withTaskFilters(page, (filters) => filters.getByRole("radio", { name: "Alle Arbeitsbereiche" }).check());
  await expect(thereItem.locator(".my-task-workspace > span:last-child")).toHaveText(name);
  // "Öffnen" in its menu opens the task's page in its workspace (a click on
  // the page's name moves the task since #969).
  await thereItem.locator(".my-task-text").click({ button: "right" });
  await page.locator(".my-task-menu").getByRole("menuitem", { name: "Öffnen" }).click();
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toContainText(there);
  await expect.poll(async () => (await page.evaluate(() => location.hash)).startsWith("#page=")).toBe(true);
  expect(errors).toEqual([]);
});

test("Board: a card dragged or moved with “Verschieben nach …” gets the column's date", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await signIn(page);
  const stamp = `${info.project.name} ${Date.now()}`;
  const text = `Fassade planen ${stamp}`;
  await command({ action: "page.import", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Fassade ${stamp}`, content: taskPage(boot, text, "2020-01-01"), format: "html" });
  const dueOnServer = async () =>
    ((await (await page.request.get(`/api/tasks?workspace=${boot.workspace.id}`)).json()).tasks as { text: string; due: string | null }[]).find((t) => t.text.startsWith(text))?.due;

  await page.goto("/#tasks");
  await page.locator(".my-tasks-layout label", { hasText: "Board" }).click();
  const column = (name: string) => page.locator(`.my-tasks-column[data-column="${name}"]`);
  const card = (name: string) => column(name).locator(".my-task-card", { hasText: text });
  await expect(card("Überfällig")).toBeVisible();
  await expect(card("Überfällig").locator(".my-task-card-source")).toContainText(`Fassade ${stamp}`);
  const today = await localToday(page);
  if (info.project.name === "desktop") {
    // The picture at the pointer is the card alone, not what lies below it on
    // a scrolled page: its own stacking context while the browser takes it.
    await page.evaluate(() => {
      window.addEventListener("dragstart", (e) => {
        const li = e.target as HTMLElement;
        (window as unknown as Record<string, string>).dragIsolation = getComputedStyle(li).isolation;
      });
    });
    // Dragged to "Heute": due today. Onto its heading: with many tasks of
    // other specs there, the middle of the column is below the window, and
    // the page would have to scroll in the middle of the drag.
    await card("Überfällig").scrollIntoViewIfNeeded();
    await card("Überfällig").dragTo(column("Heute").locator("h2"));
    await expect(card("Heute")).toBeVisible();
    // Not left faded as if still dragged (#822).
    await expect(card("Heute")).not.toHaveClass(/dragging/);
    expect(await page.evaluate(() => (window as unknown as Record<string, string>).dragIsolation)).toBe("isolate");
    await expect(card("Heute")).toHaveCSS("isolation", "auto");
    await expect.poll(dueOnServer).toBe(today);
  } else {
    // Phones: the menu only.
    await card("Überfällig").getByRole("button", { name: /verschieben nach/ }).click();
    await page.getByRole("menuitem", { name: "Heute" }).click();
    await expect(card("Heute")).toBeVisible();
    await expect.poll(dueOnServer).toBe(today);
  }
  // "Verschieben nach …" → "In einer Woche" is today + 7 (#1031): from the
  // keyboard on desktops, a tap on phones.
  const move = card("Heute").getByRole("button", { name: /verschieben nach/ });
  if (info.project.name === "desktop") {
    await move.focus();
    await page.keyboard.press("Enter");
  } else await move.click();
  await expect(page.getByRole("menu", { name: "Verschieben nach" })).toBeVisible();
  await page.getByRole("menuitem", { name: /^In einer Woche/ }).click();
  await expect(card("Nächste 7 Tage")).toBeVisible();
  const later = new Date(`${today}T00:00:00Z`);
  later.setUTCDate(later.getUTCDate() + 7);
  await expect.poll(dueOnServer).toBe(later.toISOString().slice(0, 10));
  // "Ohne Datum" removes the date; "Überfällig" takes no cards.
  await card("Nächste 7 Tage").getByRole("button", { name: /verschieben nach/ }).click();
  await expect(page.getByRole("menuitem", { name: /Überfällig/ })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Kein Datum" }).click();
  await expect(card("Ohne Datum")).toBeVisible();
  await expect.poll(dueOnServer).toBe(null);
  // The board stays chosen on this device; ticking a card off works there too.
  await page.reload();
  await expect(card("Ohne Datum")).toBeVisible();
  await card("Ohne Datum").getByRole("checkbox").click();
  await expect(page.locator(".my-task-card", { hasText: text })).toHaveCount(0);
  expect(errors).toEqual([]);
});

// #820: a task record shows the properties of its database's board cards –
// in the list and on the board –, and "Eigenschaften" chooses others.
test("Records show their board's properties; “Eigenschaften” chooses them per database", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, boot } = await signIn(page);
  const stamp = `${info.project.name} ${Date.now()}`;
  const database = async (title: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title })).id as string;
  const schema = async (pageId: string) => (await (await page.request.get(`/api/pages/${pageId}`)).json()).database;
  const projects = await database(`Projekte ${stamp}`);
  const projectSchema = await schema(projects);
  await command({ action: "database.update", pageId: projects, version: projectSchema.version, fields: [{ id: "title", name: "Name", type: "text" }], views: projectSchema.views });
  const project = `Apollo ${stamp}`;
  const apollo = (await command({ action: "row.create", pageId: projects, cells: { title: project } })).id as string;
  const tasks = await database(`Team-Aufgaben ${stamp}`);
  const before = await schema(tasks);
  const base = before.views[0];
  await command({
    action: "database.update",
    pageId: tasks,
    version: before.version,
    fields: [
      { id: "title", name: "Aufgabe", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
      { id: "who", name: "Person", type: "person" },
      { id: "type", name: "Typ", type: "select", options: ["REV", "PROD"], optionColors: { REV: "purple", PROD: "green" } },
      { id: "project", name: "Projekt", type: "relation", relationPage: projects },
      { id: "note", name: "Notiz", type: "text" },
    ],
    views: [base, { ...base, id: crypto.randomUUID(), name: "Board", type: "board", groupBy: "status", hiddenFields: ["note"] }],
  });
  const title = `Release prüfen ${stamp}`;
  await command({ action: "row.create", pageId: tasks, cells: { title, status: "Offen", who: boot.user.id, type: "REV", project: [apollo], note: "Nur auf Wunsch" } });

  await page.goto("/#tasks");
  const row = page.locator(".my-tasks-group li.my-record", { hasText: title });
  await expect(row).toBeVisible();
  // As on the board's cards: the type and the project, not the hidden note.
  await expect(row.locator(".my-task-props .tag")).toHaveText("REV");
  await expect(row.locator(".my-task-props .relation-links a")).toHaveText(project);
  await expect(row.locator(".my-task-props")).not.toContainText("Nur auf Wunsch");
  // #1121: each chip starts with its property type's icon, decorative.
  await expect(row.locator('.my-task-props > .my-task-prop[data-type="select"] > svg.chip-type-icon:first-child[aria-hidden="true"]')).toHaveCount(1);
  await expect(row.locator('.my-task-props > .my-task-prop[data-type="relation"] > svg.chip-type-icon:first-child[aria-hidden="true"]')).toHaveCount(1);
  await expect(row.locator(".my-task-props > .my-task-prop:not(:has(> svg.chip-type-icon:first-child))")).toHaveCount(0);
  // "Eigenschaften": the note instead of the type – only for me, kept on the server.
  const properties = page.getByRole("button", { name: /^Eigenschaften/ });
  await properties.click();
  await page.getByRole("group", { name: new RegExp(`Team-Aufgaben ${stamp}`) }).getByRole("checkbox", { name: "Typ", exact: true }).uncheck();
  await expect(row.locator(".my-task-props .tag")).toHaveCount(0);
  await page.getByRole("group", { name: new RegExp(`Team-Aufgaben ${stamp}`) }).getByRole("checkbox", { name: "Notiz", exact: true }).check();
  await expect(row.locator(".my-task-props")).toContainText("Nur auf Wunsch");
  await page.keyboard.press("Escape");
  // The board shows the same on its cards.
  await page.locator(".my-tasks-layout label", { hasText: "Board" }).click();
  const card = page.locator(".my-task-card", { hasText: title });
  await expect(card.locator(".my-task-props")).toContainText("Nur auf Wunsch");
  await expect(card.locator(".my-task-props .relation-links a")).toHaveText(project);
  // "Wie im Board" goes back to the board's choice.
  await properties.click();
  await page.getByRole("button", { name: "Wie im Board" }).click();
  await expect(card.locator(".my-task-props .tag")).toHaveText("REV");
  await expect(card.locator(".my-task-props")).not.toContainText("Nur auf Wunsch");
  await page.keyboard.press("Escape");
  // The related project opens.
  await card.locator(".my-task-props .relation-links a").click();
  await expect.poll(async () => decodeURIComponent(await page.evaluate(() => location.hash))).toContain(`row=${apollo}`);
  expect(errors).toEqual([]);
});
