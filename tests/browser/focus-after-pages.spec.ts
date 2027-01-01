import { test, expect, type Page } from "@playwright/test";

// Where the focus is after an action on a page or in a database, and what is
// said (#2025): never lost on the document, where the keyboard starts again
// at the top. components/focus-after.tsx.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;
// For an hour the clock change skips.
test.use({ timezoneId: "Europe/Berlin" });

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = (kind: string, title: string) => command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${Date.now()}`, kind });
  return { command, create };
}
async function database(page: Page, views: Record<string, unknown>[], titles: string[], fields: Record<string, unknown>[] = []) {
  const { command, create } = await setup(page);
  const db = await create("database", "Fokus danach");
  const { database } = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: database.version,
    fields: [{ id: "title", name: "Name", type: "text" }, ...fields],
    views: views.map((view) => ({ filters: [], sorts: [], ...view })),
  });
  const rows: string[] = [];
  for (const title of titles) rows.push((await command({ action: "row.create", pageId: db.id, cells: { title } })).id);
  return { id: db.id as string, rows, command };
}
const said = (page: Page, text: string) => page.locator('.sr-only[aria-live="polite"]', { hasText: text });
const TABLE = { id: "table", name: "Tabelle", type: "table" };

test("find on page gives the focus back", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Keyboard.");
  const { create } = await setup(page);
  const doc = await create("document", "Suche");
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible({ timeout: LOAD });
  // Leaving the text by key is told to a screen reader.
  await expect(editor).toHaveAttribute("aria-description", "Esc, Esc, Tab verlässt den Text");
  await editor.click();
  await page.keyboard.type("Birne Apfel Birne");
  const find = page.locator(".find-bar");
  await page.keyboard.press("ControlOrMeta+f");
  await find.getByRole("searchbox").fill("Birne");
  // Escape closes from its buttons as well, not only from the field.
  await find.getByRole("button", { name: "Nächster Treffer" }).click();
  await page.keyboard.press("Escape");
  await expect(find).toHaveCount(0);
  await expect(editor).toBeFocused();
});

test("find on page searches an open record, and Escape closes only the search", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Keyboard.");
  const { id, rows } = await database(page, [TABLE], ["Quitte"]);
  await page.goto(`/#page=${id}&row=${rows[0]}`);
  const dialog = page.locator(".modal.record-dialog");
  await expect(dialog.locator(".ProseMirror")).toBeVisible({ timeout: LOAD });
  await dialog.locator(".ProseMirror").click();
  await page.keyboard.type("Kirsche");
  await page.keyboard.press("ControlOrMeta+f");
  const find = dialog.locator(".find-bar");
  await expect(find.getByRole("searchbox")).toBeFocused();
  await find.getByRole("searchbox").fill("Kirsche");
  await expect(find.locator(".find-count")).toHaveText("1/1");
  // Below the dialog's heading, inside the dialog: its close button stays free.
  const heading = (await dialog.locator(".modal-heading").first().boundingBox())!;
  const bar = (await find.boundingBox())!;
  const box = (await dialog.boundingBox())!;
  expect(bar.y).toBeGreaterThanOrEqual(heading.y + heading.height);
  expect(bar.x + bar.width).toBeLessThanOrEqual(box.x + box.width);
  await page.keyboard.press("Escape");
  await expect(find).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".ProseMirror")).toBeFocused();
});

test("a wrong date is tied to its fields", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A phone sets the date in a sheet.");
  const { id, rows } = await database(page, [TABLE], ["Termin"], [{ id: "due", name: "Fällig", type: "date" }]);
  await page.goto(`/#page=${id}&row=${rows[0]}`);
  const record = page.getByRole("dialog", { name: /^Eintrag „/ });
  await expect(record).toBeVisible({ timeout: LOAD });
  await record.getByRole("button", { name: "Fällig: leer, ändern", exact: true }).click();
  const field = page.locator(".date-input");
  const date = field.getByLabel("Fällig", { exact: true });
  await date.fill("2026-03-29");
  await field.getByRole("button", { name: "Uhrzeit hinzufügen: Fällig", exact: true }).click();
  // This hour is skipped when the clocks go forward (Europe/Berlin).
  const time = field.getByLabel("Fällig: Uhrzeit", { exact: true });
  await time.fill("02:30");
  await expect(field.getByRole("alert")).toContainText("existiert");
  await expect(date).toHaveAccessibleDescription(/existiert/);
  await expect(time).toHaveAccessibleDescription(/existiert/);
});

test("a record moved by key keeps the focus on its handle, and closing a record leads back to its row", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Keyboard.");
  test.setTimeout(90_000);
  const { id, command } = await database(page, [{ id: "list", name: "Liste", type: "list" }], ["Alpha", "Beta", "Gamma"]);
  await page.goto(`/#page=${id}`);
  const items = page.locator(".record-list-item");
  await expect(items).toHaveCount(3, { timeout: LOAD });
  const handle = page.getByRole("button", { name: "Eintrag verschieben: Alpha", exact: true });
  await handle.press("Alt+ArrowDown");
  await expect(items.nth(1)).toContainText("Alpha");
  await expect(handle).toBeEnabled();
  await expect(handle).toBeFocused();
  await page.keyboard.press("Alt+ArrowDown");
  await expect(items.nth(2)).toContainText("Alpha");
  await expect(handle).toBeFocused();

  // The record itself, not its handle.
  const opener = items.filter({ hasText: "Beta" }).locator("button:not(.row-order-handle)").first();
  await opener.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: /^Eintrag „/ });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();

  // As a page of its own: the page has the focus, afterwards the row.
  const { database: now } = await (await page.request.get(`/api/pages/${id}`)).json();
  await command({ action: "database.recordLayout", pageId: id, layout: { ...now.recordLayout, open: "full" } });
  await page.reload();
  await expect(items).toHaveCount(3, { timeout: LOAD });
  await opener.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".record-page")).toBeFocused();
  await page.goBack();
  await expect(items).toHaveCount(3);
  await expect(opener).toBeFocused();
});

test("Enter in a table cell leads back to the cell, a closed search to its button, and the hits are said", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Cells and the search field of wide screens.");
  const { id, rows } = await database(page, [TABLE], ["Alpha", "Beta", "Alpenrose"], [
    { id: "note", name: "Notiz", type: "text" },
    { id: "web", name: "Web", type: "url" },
  ]);
  await page.goto(`/#page=${id}`);
  const row = page.locator(`tr[data-row-id="${rows[0]}"]`);
  await expect(row).toBeVisible({ timeout: LOAD });
  await row.locator("td").nth(2).click();
  await expect(row.getByRole("textbox", { name: "Notiz" })).toBeFocused();
  await page.keyboard.type("frisch");
  await page.keyboard.press("Enter");
  await expect(row.locator("td").nth(2)).toHaveText("frisch");
  // The cell itself: the arrow keys go on from there (#2033).
  await expect(row.locator("td").nth(2)).toBeFocused();
  await row.locator("td").nth(3).click();
  await page.keyboard.type("https://example.org");
  await page.keyboard.press("Enter");
  await expect(row.locator("td").nth(3).locator(".link-cell-edit")).toBeVisible();
  await expect(row.locator("td").nth(3)).toBeFocused();

  const chip = page.locator("button.toolbar-chip", { hasText: "Suchen" }).first();
  await chip.focus();
  await page.keyboard.press("Enter");
  await page.getByLabel("Datenbank durchsuchen", { exact: true }).fill("Alp");
  await expect(said(page, "2 Einträge")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(chip).toBeFocused();
});

test("the panel of a toolbar chip closes when Tab leaves it, not within it", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "On phones the panel is a sheet, which keeps the focus");
  const { id } = await database(page, [TABLE], ["Alpha"], [{ id: "note", name: "Notiz", type: "text" }]);
  await page.goto(`/#page=${id}`);
  const chip = page.locator("button.toolbar-chip", { hasText: "Eigenschaften" });
  await expect(chip).toBeVisible({ timeout: LOAD });
  await chip.press("Enter");
  const panel = page.locator(".chip-popover");
  await expect(panel).toBeVisible();
  const inside = () => panel.evaluate((el) => el.contains(document.activeElement));
  const stops = await panel.evaluate((el) => [...el.querySelectorAll<HTMLElement>("button,input,select,a[href]")].filter((x) => x.tabIndex >= 0 && !(x as HTMLButtonElement).disabled && x.checkVisibility()).length);
  expect(stops).toBeGreaterThan(1);
  await page.keyboard.press("Tab");
  expect(await inside()).toBe(true);
  for (let i = 0; i < stops && (await panel.count()); i++) await page.keyboard.press("Tab");
  await expect(panel).toHaveCount(0);
  // The focus is on what comes after the chip, not lost.
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  await expect(chip).toHaveAttribute("aria-expanded", "false");
});

test("leaving the calendar of a date filter with Tab closes the filter's panel too", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "On phones the panel is a sheet, which keeps the focus");
  const view = { ...TABLE, filters: [{ field: "due", op: "after", value: "2026-03-12" }] };
  const { id } = await database(page, [view], ["Alpha"], [{ id: "due", name: "Fällig", type: "date" }]);
  await page.goto(`/#page=${id}`);
  const chip = page.locator("button.toolbar-chip", { hasText: "Fällig" });
  await expect(chip).toBeVisible({ timeout: LOAD });
  await chip.press("Enter");
  const panel = page.locator(".chip-popover"),
    calendar = page.locator(".date-picker-popover");
  await panel.getByRole("button", { name: /^Kalender öffnen/ }).press("Enter");
  await expect(calendar).toBeVisible();
  for (let i = 0; i < 20 && (await panel.count()); i++) {
    await page.keyboard.press("Tab");
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  }
  await expect(panel).toHaveCount(0);
  await expect(calendar).toHaveCount(0);
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
});
