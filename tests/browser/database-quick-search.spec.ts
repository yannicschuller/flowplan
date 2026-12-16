// The quick search of a database view (#1171, modules/databases/ui/database-toolbar.tsx
// SearchChip): ⌘F / Ctrl+F focuses the field, the search filters as you
// type – over every record, also in a database whose table loads windows
// from the server (#1170) – in all columns or in the one chosen; Escape
// empties the field and keeps it, a second one folds it. On a phone the
// search sheet has the same column choice.
import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { searchView } from "./database-controls";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const dataDir = process.env.FLOWPLAN_DATA_DIR;
const hook = dataDir ? join(dataDir, "test-rows-page-threshold") : null;
test.afterEach(() => {
  if (hook) rmSync(hook, { force: true });
});

async function fixture(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Aufträge ${test.info().project.name} ${Date.now()}` });
  await command({
    action: "database.update",
    pageId: db.id,
    version: 1,
    fields: [
      { id: "title", name: "Kunde", type: "text" },
      { id: "order", name: "Auftragsnummer", type: "text" },
      { id: "note", name: "Notiz", type: "text" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  // 260 records: "B-1250" is an order number of one and in another's note,
  // far beyond the first window.
  await command({
    action: "rows.import",
    pageId: db.id,
    rows: Array.from({ length: 260 }, (_, i) => ({ title: `Kunde ${i}`, order: `B-${1000 + i}`, note: i === 7 ? "Rückruf zu B-1250" : "" })),
  });
  return z.string().parse(db.id);
}
const tableRows = (page: Page) => page.locator(".data-table tbody tr:not(.more-rows-row)");

test("the view's quick search: shortcut, one column or all, Escape", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The phone's search sheet is checked below.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Windows from the server where the hook is there (the search over every
  // record then runs on the server); the same answers either way.
  if (hook) writeFileSync(hook, "50");
  const db = await fixture(page);
  await page.goto(`/#page=${db}`);
  await expect(tableRows(page).first()).toBeVisible();
  // ⌘F / Ctrl+F: the field opens and takes the focus.
  await page.keyboard.press("ControlOrMeta+f");
  const field = page.getByLabel("Datenbank durchsuchen", { exact: true });
  await expect(field).toBeFocused();
  await expect(page.locator(".find-bar")).toHaveCount(0);
  // All columns: the order number and the note.
  await field.pressSequentially("B-1250");
  await expect(tableRows(page)).toHaveCount(2);
  await expect(page.locator(".record-count")).toHaveText("2 Einträge");
  // One column.
  await page.getByRole("combobox", { name: "Suchen in" }).selectOption({ label: "Auftragsnummer" });
  const scoped = page.getByLabel("In „Auftragsnummer“ suchen", { exact: true });
  await expect(scoped).toBeFocused();
  await expect(tableRows(page)).toHaveCount(1);
  await expect(tableRows(page).first()).toContainText("Kunde 250");
  // The next search in the same column.
  await scoped.fill("B-1007");
  await expect(tableRows(page)).toHaveCount(1);
  await expect(tableRows(page).first()).toContainText("Kunde 7");
  // Escape empties the field and keeps it with its column …
  await page.keyboard.press("Escape");
  await expect(scoped).toHaveValue("");
  await expect(scoped).toBeFocused();
  await expect(page.locator(".record-count")).toHaveText("260 Einträge");
  // … a second one folds it back into the chip, all columns again.
  await page.keyboard.press("Escape");
  await expect(page.locator("button.toolbar-chip", { hasText: "Suchen" })).toBeVisible();
  await page.screenshot({ path: info.outputPath("quick-search.png") });
  expect(errors).toEqual([]);
});

test("the phone's search sheet has the column choice", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The phone's layout.");
  const db = await fixture(page);
  await page.goto(`/#page=${db}`);
  await expect(page.locator(".phone-tool").first()).toBeVisible();
  await page.locator(".phone-tool").first().click();
  const sheet = page.getByRole("dialog", { name: "Suchen" });
  await sheet.getByRole("combobox", { name: "Suchen in" }).selectOption({ label: "Notiz" });
  await sheet.getByPlaceholder("Suchen …", { exact: true }).fill("B-1250");
  await expect(sheet.locator(".phone-search-count")).toHaveText("1 Eintrag");
  await sheet.screenshot({ path: info.outputPath("quick-search-phone.png") });
  // All columns again: the order number and the note.
  await sheet.getByRole("combobox", { name: "Suchen in" }).selectOption({ label: "Alle Spalten" });
  await expect(sheet.locator(".phone-search-count")).toHaveText("2 Einträge");
  await sheet.getByRole("button", { name: "Fertig", exact: true }).click();
  await expect(sheet).toHaveCount(0);
  // The helper's way still works.
  await searchView(page, "B-1007");
  await page.locator(".phone-tool").first().click();
  await expect(page.getByRole("dialog", { name: "Suchen" }).locator(".phone-search-count")).toHaveText("1 Eintrag");
});
