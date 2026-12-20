import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// A table row's right-click menu: "Symbol hinzufügen" (the record icon
// dialog), "Eigenschaft bearbeiten" (a cell of that row opens in place) and
// the row's keys beside "Duplizieren" and "Löschen": ⌘D / Ctrl+D and Delete
// on the focused row. Also the "+" beside the view tabs with a name, the
// "…" after the header's "+" (visible properties), "Neu"'s caret (templates,
// empty record) and the select search's wording.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "short", name: "Kurz", type: "text" },
      { id: "state", name: "Stand", type: "select", options: ["Offen", "Fertig"] },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Alpha", short: "a" } });
  const rows = async () => z.array(z.looseObject({ cells: z.looseObject({ title: z.unknown() }) })).parse((await read()).rows).map((r) => String(r.cells.title));
  const views = async () => z.array(z.looseObject({ name: z.string(), type: z.string() })).parse((await read()).database.views).map((v) => `${v.type}:${v.name}`);
  // Above the page threshold the page comes without records, with their number.
  const count = async () => {
    const answer = z.looseObject({ rows: z.array(z.unknown()), rowsPaged: z.object({ total: z.number() }).optional() }).parse(await read());
    return answer.rowsPaged?.total ?? answer.rows.length;
  };
  return { db, rows, views, count };
}

test("row menu: icon, edit a property in place, keys to duplicate and delete", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "right click and keys");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { db, rows } = await setup(page, `Zeilenmenü ${Date.now()}`);
  await page.goto(`/#page=${db.id}`);
  const row = page.locator(".data-table tbody tr[data-row-id]");
  await expect(row).toHaveCount(1, { timeout: 30_000 });

  await row.first().locator(".row-title-text").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Eintrag" });
  await expect(menu.getByRole("menuitem", { name: "Symbol hinzufügen" })).toBeVisible();
  // The keys are shown, but not part of the entries' names.
  const duplicate = menu.getByRole("menuitem", { name: "Duplizieren", exact: true });
  await expect(duplicate).toHaveAttribute("aria-keyshortcuts", /D$/);
  await expect(duplicate.locator("kbd")).toHaveText(/D$/);
  await expect(menu.getByRole("menuitem", { name: "Löschen", exact: true })).toHaveAttribute("aria-keyshortcuts", "Delete Backspace");
  await page.screenshot({ path: `test-results/table-record-menu-${info.project.name}.png` });

  // "Eigenschaft bearbeiten" → "Kurz": that cell's editor opens in the row.
  await menu.getByRole("menuitem", { name: "Eigenschaft bearbeiten" }).click();
  const sub = page.getByRole("menu", { name: "Eigenschaft bearbeiten" });
  await expect(sub.getByRole("menuitem")).toHaveText(["Kurz", "Stand"]);
  await sub.getByRole("menuitem", { name: "Kurz" }).click();
  await expect(menu).toBeHidden();
  const editor = row.first().getByRole("textbox", { name: "Kurz" });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveText("a");
  await page.keyboard.press("Escape");

  // "Symbol hinzufügen": the record icon dialog.
  await row.first().locator(".row-title-text").click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Symbol hinzufügen" }).click();
  const iconDialog = page.getByRole("dialog", { name: "Symbol des Eintrags" });
  await expect(iconDialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(iconDialog).toBeHidden();

  // ⌘D / Ctrl+D on the focused row duplicates it, Delete moves one to the trash.
  await row.first().locator(".row-title-link").focus();
  await page.keyboard.press("ControlOrMeta+d");
  await expect.poll(rows).toHaveLength(2);
  await expect(row).toHaveCount(2);
  await row.last().locator(".row-title-link").focus();
  await page.keyboard.press("Delete");
  await expect.poll(rows).toHaveLength(1);
  expect(errors).toEqual([]);
});

test("add view with a name, the header's visible properties, New's templates, select wording", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "desktop toolbar");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { db, rows, views } = await setup(page, `Ansicht und Neu ${Date.now()}`);
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".data-table tbody tr[data-row-id]")).toHaveCount(1, { timeout: 30_000 });

  // The shown tab says it opens a menu.
  await expect(page.locator(".database-tabs").getByRole("button", { name: "Tabelle", exact: true })).toHaveAttribute("aria-haspopup", "menu");

  // "+" beside the tabs: a name typed (letters stay in the field), then a type.
  await page.locator(".database-tabs").getByRole("button", { name: "Ansicht hinzufügen" }).click();
  const name = page.getByRole("textbox", { name: "Name der Ansicht" });
  await name.click();
  await page.keyboard.type("Board der Woche");
  await expect(name).toHaveValue("Board der Woche");
  await page.getByRole("menuitem", { name: /^Board/ }).click();
  await expect.poll(views).toEqual(["table:Tabelle", "board:Board der Woche"]);
  await page.locator(".database-tabs").getByRole("button", { name: "Tabelle", exact: true }).click();
  await expect(page.locator(".data-table")).toBeVisible();

  // "…" after the header's "+": the toolbar's visible properties.
  await page.locator(".data-table thead").getByRole("button", { name: "Sichtbare Eigenschaften" }).click();
  const panel = page.getByRole("complementary", { name: "Ansichtseinstellungen" });
  await expect(panel.getByRole("heading", { name: "Sichtbarkeit der Eigenschaften" })).toBeVisible();
  await panel.getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(panel).toBeHidden();

  // "Neu"'s caret: an empty record (its dialog opens), the record templates.
  await page.getByRole("button", { name: "Vorlagen für neue Einträge" }).click();
  await expect(page.getByRole("menuitem", { name: "Neue Vorlage" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Leerer Eintrag" }).click();
  await expect.poll(rows).toHaveLength(2);
  await page.keyboard.press("Escape");

  // A select cell's search.
  const cell = page.locator(".data-table tbody tr[data-row-id]").first().locator("td").nth(3);
  await cell.click();
  await expect(page.getByPlaceholder("Option wählen oder erstellen")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});

// Review round: the row's keys act on every selected record (also those of a
// paged "select all" not loaded), a duplicate can be undone, and the "+"
// beside the tabs opened with the keyboard starts in its name field.
const dataDir = process.env.FLOWPLAN_DATA_DIR;
const hook = dataDir ? join(dataDir, "test-rows-page-threshold") : null;
test.afterEach(() => {
  if (hook) rmSync(hook, { force: true });
});

for (const trigger of ["⌘D", "toolbar"]) test(`${trigger} duplicates every selected record, also those not loaded, with undo`, async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "keys");
  test.skip(!hook, "needs the server's data folder (FLOWPLAN_DATA_DIR) for the threshold hook");
  writeFileSync(hook!, "50");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { db, count } = await setup(page, `Auswahl ${Date.now()}`);
  const response = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "rows.import", pageId: db.id, rows: Array.from({ length: 249 }, (_, i) => ({ title: `Zeile ${i + 1}` })) },
  });
  expect(response.ok(), await response.text()).toBe(true);
  await page.goto(`/#page=${db.id}`);
  const row = page.locator(".data-table tbody tr[data-row-id]");
  await expect(row).toHaveCount(200, { timeout: 30_000 });
  const bar = page.getByRole("toolbar", { name: "Ausgewählte Einträge" });
  await page.getByRole("checkbox", { name: "Alle sichtbaren Einträge auswählen" }).check();
  await bar.getByRole("button", { name: "Alle 250 auswählen", exact: true }).click();
  await expect(bar).toContainText("Alle 250 ausgewählt");

  await row.first().locator(".row-title-link").focus();
  if (trigger === "toolbar") await bar.getByRole("button", { name: "Duplizieren", exact: true }).click();
  else await page.keyboard.press("ControlOrMeta+d");
  // Undone with Mod+Z while the notice shows: the reload of 500 records
  // keeps the page too busy for a pointer to settle on the notice in time.
  const notice = page.getByRole("status").filter({ hasText: "250 Einträge dupliziert" });
  await expect(notice).toBeVisible();
  expect(await count()).toBe(500);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(count).toBe(250);
  await expect(page.getByRole("status").filter({ hasText: "Rückgängig gemacht" })).toBeVisible({ timeout: 20_000 });

  // One focused record, nothing selected: its duplicate can be undone too.
  await row.first().locator(".row-title-link").focus();
  await page.keyboard.press("ControlOrMeta+d");
  await expect(page.getByRole("status").filter({ hasText: "1 Eintrag dupliziert" })).toBeVisible();
  expect(await count()).toBe(251);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(count).toBe(250);
  expect(errors).toEqual([]);
});

test("the add-view popover opened with the keyboard starts in its name field", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "keys");
  const { db, views } = await setup(page, `Ansicht Tasten ${Date.now()}`);
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".data-table tbody tr[data-row-id]")).toHaveCount(1, { timeout: 30_000 });
  await page.locator(".database-tabs").getByRole("button", { name: "Ansicht hinzufügen" }).focus();
  await page.keyboard.press("Enter");
  const name = page.getByRole("textbox", { name: "Name der Ansicht" });
  await expect(name).toBeFocused();
  await page.keyboard.type("Liste A");
  // Down to the types, up again into the field.
  await page.keyboard.press("ArrowDown");
  const first = page.locator(".view-add-grid [role=menuitem]").first();
  await expect(first).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(name).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".view-add-grid [role=menuitem]").nth(1)).toBeFocused();
  const type = await page.locator(".view-add-grid [role=menuitem]").nth(1).getAttribute("title");
  expect(type).toBeTruthy();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await views()).at(-1)).toMatch(/:Liste A$/);
});

test("undo of a duplicate keeps a copy edited since", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "keys");
  const { db } = await setup(page, `Kopie geändert ${Date.now()}`);
  await page.goto(`/#page=${db.id}`);
  const row = page.locator(".data-table tbody tr[data-row-id]");
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  const original = await row.first().getAttribute("data-row-id");
  await row.first().locator(".row-title-link").focus();
  await page.keyboard.press("ControlOrMeta+d");
  await expect(row).toHaveCount(2);
  const notice = page.getByRole("status").filter({ hasText: "1 Eintrag dupliziert" });
  await expect(notice).toBeVisible();
  // Another session edits the copy; the table shows it.
  const answer = z.object({ rows: z.array(z.looseObject({ id: z.string(), version: z.number() })) }).parse(await (await page.request.get(`/api/pages/${db.id}`)).json());
  const copy = answer.rows.find((r) => r.id !== original)!;
  const edit = await page.request.post("/api/command", { headers: { origin }, data: { action: "row.update", pageId: db.id, rowId: copy.id, version: copy.version, cells: { short: "geändert" } } });
  expect(edit.ok(), await edit.text()).toBe(true);
  await expect(page.locator(`.data-table tbody tr[data-row-id="${copy.id}"]`)).toContainText("geändert");
  await notice.getByRole("button", { name: "Rückgängig" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Nicht rückgängig gemacht: 1 Eintrag seitdem geändert." })).toBeVisible();
  const after = z.object({ rows: z.array(z.looseObject({ id: z.string() })) }).parse(await (await page.request.get(`/api/pages/${db.id}`)).json());
  expect(after.rows.map((r) => r.id)).toContain(copy.id);
});

test("undo of a duplicate keeps a copy whose text was written since", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "keys");
  const { db } = await setup(page, `Kopie Text ${Date.now()}`);
  await page.goto(`/#page=${db.id}`);
  const row = page.locator(".data-table tbody tr[data-row-id]");
  await expect(row).toHaveCount(1, { timeout: 30_000 });
  const original = await row.first().getAttribute("data-row-id");
  await row.first().locator(".row-title-link").focus();
  await page.keyboard.press("ControlOrMeta+d");
  await expect(row).toHaveCount(2);
  const notice = page.getByRole("status").filter({ hasText: "1 Eintrag dupliziert" });
  // Held under the pointer, the notice stays while the other tab writes.
  await notice.getByRole("button", { name: "Rückgängig" }).hover();
  const read = async () => z.object({ rows: z.array(z.looseObject({ id: z.string(), content: z.string().nullish() })) }).parse(await (await page.request.get(`/api/pages/${db.id}`)).json()).rows;
  const copy = (await read()).find((r) => r.id !== original)!;
  // Another tab writes into the copy's text (no new version of the record).
  const other = await page.context().newPage();
  await other.goto(`/#page=${db.id}&row=${copy.id}`);
  const editor = other.getByRole("dialog", { name: "Eintrag", exact: true }).getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await other.keyboard.type("Neuer Text");
  await expect.poll(async () => (await read()).find((r) => r.id === copy.id)?.content ?? "", { timeout: 15_000 }).toContain("Neuer Text");
  await other.close();
  await notice.getByRole("button", { name: "Rückgängig" }).click();
  await expect(page.getByText("Mindestens ein ausgewählter Eintrag wurde geändert.", { exact: false })).toBeVisible();
  expect((await read()).map((r) => r.id)).toContain(copy.id);
});
