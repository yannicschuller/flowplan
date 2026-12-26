import { test, expect } from "@playwright/test";
import { closeBoardGroup, openNewBoardGroup, viewTabs } from "./database-controls";
import { openRecordById } from "./record-open";
import type { JsonValue } from "../../modules/shared/json-value";

test("a new status becomes its own board column; a due date can be removed", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const response = await page.request.post("/api/command", {
    headers: { origin },
    data: {
      action: "page.create",
      workspaceId: boot.workspace.id,
      spaceId: boot.spaces[0].id,
      title: `Board ${info.project.name} ${Date.now()}`,
      kind: "database",
      starterTemplate: "project",
    },
  });
  const pageId = (await response.json()).id;
  await page.goto(`/#page=${pageId}`);
  await viewTabs(page).getByText("Board", { exact: true }).click();
  await expect(page.locator(".board-column").first()).toBeVisible();
  const before = await page.locator(".board-column").count();
  const settings = await openNewBoardGroup(page);
  // An existing column in other letter case (the template follows the language).
  const existing = (await page.locator(".board-column .tag").first().textContent())!.trim();
  await page.getByLabel("Name der neuen Gruppe").fill(existing.toLowerCase());
  await page.getByRole("button", { name: "Hinzufügen", exact: true }).click();
  await expect(page.locator(".board-add-group [role=alert]")).toContainText("gibt es schon");
  await page.getByLabel("Name der neuen Gruppe").fill("Warten auf Kunde");
  await page.getByLabel("Name der neuen Gruppe").press("Enter");
  const column = page.getByRole("region", { name: "Gruppe Warten auf Kunde" });
  // The phone's sheet is modal: the board behind it is hidden from the
  // accessibility tree until the sheet closes.
  await expect(page.getByRole("region", { name: "Gruppe Warten auf Kunde", includeHidden: true })).toBeVisible();
  await closeBoardGroup(page, settings);
  await expect(column).toBeVisible();
  await expect(page.locator(".board-column")).toHaveCount(before + 1);
  // A card created there gets the new status.
  await column.getByRole("button", { name: "Neue Aufgabe" }).click();
  const record = page.getByRole("dialog", { name: "Eintrag" });
  await expect(record.getByRole("button", { name: "Status: Warten auf Kunde" })).toBeVisible();
  await record.getByRole("button", { name: "Schließen" }).first().click();
  await expect(column.locator(".record-card").first()).toBeVisible();

  // Removing a date in a record (names come from the template's language).
  const data = await (await page.request.get(`/api/pages/${pageId}`)).json();
  const due = data.database.fields.find((f: { id: string }) => f.id === "date");
  const dated = data.rows.find((r: { cells: Record<string, JsonValue | undefined> }) => r.cells.date);
  await viewTabs(page).getByText(data.database.views[0].name, { exact: true }).click();
  await openRecordById(page, dated.id);
  // The date's editor opens on its value (#519).
  await page.getByRole("button", { name: new RegExp(`^${due.name}: .*, ändern$`) }).first().click();
  if (info.project.name === "mobile") {
    const none = page.getByRole("dialog", { name: `${due.name} ändern` }).getByRole("button", { name: "Kein Datum" });
    await none.click();
    await expect(none).toHaveAttribute("aria-pressed", "true");
  } else {
    const remove = page.getByRole("button", { name: `Datum entfernen: ${due.name}` }).first();
    await expect(remove).toBeVisible();
    await remove.click();
    await expect(page.getByLabel(due.name, { exact: true }).first()).toHaveValue("");
  }
  await expect
    .poll(async () => {
      const now = await (await page.request.get(`/api/pages/${pageId}`)).json();
      return now.rows.find((r: { id: string }) => r.id === dated.id).cells.date ?? "";
    })
    .toBe("");
  expect(errors).toEqual([]);
});
