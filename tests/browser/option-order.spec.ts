import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";

// The order of a select's options (#1105): moved in the property settings
// (dragging the handle, Alt + arrow key, the chip's menu); a table sorted by
// the property follows it, and the sort menu switches to alphabetical.
const origin = () => process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command(page: Page, data: Record<string, JsonValue | undefined>) {
  const response = await page.request.post("/api/command", { headers: { origin: origin() }, data });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}
const read = async (page: Page, pageId: string) => (await (await page.request.get(`/api/pages/${pageId}`)).json()).database;

async function sortedDatabase(page: Page, name: string) {
  await page.request.post("/api/auth/demo", { headers: { origin: origin() } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const pageId = z.string().parse((await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: name, kind: "database", databaseKind: "empty" })).id);
  const db = await read(page, pageId);
  const fields = [
    { id: "title", name: "Name", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt"] },
  ];
  const views = [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [{ field: "status", direction: "asc" }] }];
  await command(page, { action: "database.update", pageId, version: db.version, fields, views });
  for (const status of ["Erledigt", "Offen", "In Arbeit"]) await command(page, { action: "row.create", pageId, cells: { title: `Eintrag ${status}`, status } });
  return pageId;
}
const titles = async (page: Page) =>
  (await page.locator(".data-table tbody tr").allInnerTexts()).map((t) => t.match(/Eintrag (Offen|In Arbeit|Erledigt)/)?.[1]).filter(Boolean);

test("options are moved in the property settings and the sorted table follows them", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mobile = info.project.name !== "desktop";
  const pageId = await sortedDatabase(page, `Reihenfolge ${info.project.name} ${Date.now()}`);
  await page.goto(`/#page=${pageId}`);
  // Sorted by the options' order, not by name.
  await expect.poll(() => titles(page), { timeout: 30_000 }).toEqual(["Offen", "In Arbeit", "Erledigt"]);

  await page.locator(".data-table th").getByRole("button", { name: "Status" }).click();
  await page.getByRole("menuitem", { name: "Eigenschaft bearbeiten", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Eigenschaft bearbeiten" });
  const handle = (option: string) => dialog.getByRole("button", { name: `„${option}“ verschieben` });
  const chips = async () => (await dialog.locator(".option-colors-list .option-color-button .tag").allInnerTexts()).map((t) => t.trim());
  await expect.poll(chips).toEqual(["Offen", "In Arbeit", "Erledigt"]);

  // Alt + arrow key on the handle: one place, the focus stays.
  await handle("Erledigt").focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect.poll(chips).toEqual(["Offen", "Erledigt", "In Arbeit"]);
  await expect(handle("Erledigt")).toBeFocused();
  await expect(dialog.getByRole("status")).toHaveText("„Erledigt“ ist jetzt an Position 2 von 3.");
  // The text field shows the new order.
  await expect(dialog.getByRole("textbox", { name: /Optionen, durch Komma getrennt/ })).toHaveValue("Offen, Erledigt, In Arbeit");

  // The chip's menu: "Nach vorn".
  await dialog.getByRole("button", { name: /^Farbe von Erledigt/ }).click();
  await page.getByRole("menuitem", { name: "Nach vorn" }).click();
  await expect.poll(chips).toEqual(["Erledigt", "Offen", "In Arbeit"]);

  // Dragging the handle (a mouse): In Arbeit before Offen.
  if (!mobile) {
    const target = dialog.locator('.option-colors-list li[data-option-index="1"]');
    await handle("In Arbeit").dragTo(target, { targetPosition: { x: 2, y: 8 } });
    await expect.poll(chips).toEqual(["Erledigt", "In Arbeit", "Offen"]);
  }
  const expected = mobile ? ["Erledigt", "Offen", "In Arbeit"] : ["Erledigt", "In Arbeit", "Offen"];
  await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await read(page, pageId)).fields.find((f: { id: string }) => f.id === "status").options).toEqual(expected);
  // The sorted table follows the new order.
  await expect.poll(() => titles(page)).toEqual(expected);

  // The sort menu: alphabetical instead (desktop toolbar).
  if (!mobile) {
    await page.getByRole("button", { name: /^Sortieren/ }).first().click();
    await page.getByLabel("Sortieren nach", { exact: true }).selectOption("name");
    await expect.poll(async () => (await read(page, pageId)).views[0].sorts).toEqual([{ field: "status", direction: "asc", by: "name" }]);
    await expect.poll(() => titles(page)).toEqual(["Erledigt", "In Arbeit", "Offen"].sort((a, b) => a.localeCompare(b, "de")));
  }
  expect(errors).toEqual([]);
});
