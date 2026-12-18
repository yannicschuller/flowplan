import { test, expect } from "@playwright/test";
import { escapeViewSettings } from "./database-controls";

// #933: a board in a database without a select property showed one "Ohne
// Gruppe" column and no way to add another. Now a hint says where columns
// come from (its button opens Group by), and "Gruppe hinzufügen" creates a
// select property "Status" with the typed option, groups the board by it
// and shows the option as a column; the records stay in "Ohne Gruppe".
test("a board without a select property: add group creates a column", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Ohne Auswahl ${info.project.name} ${Date.now()}`, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "note", name: "Notiz", type: "text" },
    ],
    views: [{ id: "board", name: "Board", type: "board", filters: [], sorts: [] }],
  });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Erste Idee" } });
  await page.goto(`/#page=${db.id}`);

  const ungrouped = page.getByRole("region", { name: "Gruppe Ohne Gruppe" });
  await expect(ungrouped).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".board-column")).toHaveCount(1);

  // The hint, and its button opens Group by.
  const hint = page.getByRole("note").filter({ hasText: "Auswahl-, Status- oder Personen-Eigenschaft" });
  await expect(hint).toBeVisible();
  await hint.getByRole("button", { name: "Gruppieren nach" }).click();
  // Larger screens: the view settings' Gruppieren page; phones: the Group chip's dialog.
  const panel = page.getByRole("complementary", { name: "Ansichtseinstellungen", exact: true }).or(page.getByRole("dialog", { name: "Gruppierung" }));
  await expect(panel).toBeVisible();
  await expect(panel.getByText("Automatisch", { exact: true })).toBeVisible();
  await escapeViewSettings(page, panel);

  // Add group: the first column.
  await page.locator("button.board-add-group").click();
  await page.getByLabel("Name der neuen Gruppe").fill("Als Nächstes");
  await page.getByLabel("Name der neuen Gruppe").press("Enter");
  const column = page.getByRole("region", { name: "Gruppe Als Nächstes" });
  await expect(column).toBeVisible();
  await expect(page.locator(".board-column")).toHaveCount(2);
  // The record stays in "Ohne Gruppe"; the hint is gone.
  await expect(ungrouped.locator(".record-card")).toHaveCount(1);
  await expect(hint).toBeHidden();

  // Stored: a select property "Status" with the option, the board grouped by it.
  const data = await read();
  const status = data.database.fields.find((f: { name: string }) => f.name === "Status");
  expect(status).toMatchObject({ type: "select", options: ["Als Nächstes"] });
  expect(data.database.views[0].groupBy).toBe(status.id);

  // Further columns go on through the usual Add group.
  await page.locator("button.board-add-group").click();
  await page.getByLabel("Name der neuen Gruppe").fill("Erledigt");
  await page.getByLabel("Name der neuen Gruppe").press("Enter");
  await expect(page.getByRole("region", { name: "Gruppe Erledigt" })).toBeVisible();
  await expect
    .poll(async () => (await read()).database.fields.filter((f: { type: string }) => f.type === "select").map((f: { options: string[] }) => f.options))
    .toEqual([["Als Nächstes", "Erledigt"]]);
  expect(errors).toEqual([]);
});
