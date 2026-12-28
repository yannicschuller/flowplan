import { expect, test } from "@playwright/test";

// A database view on a dashboard kept what it had read first: records and
// properties changed elsewhere came with the next visit (#1827's cause). A
// property that becomes a number takes its texts along.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("an open dashboard view follows records and properties changed elsewhere", async ({ page }) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const { id: db }: { id: string } = await command({ action: "page.create", ...where, title: "Kosten", kind: "database" });
  const property = async (name: string, type: string) => {
    const { database } = await (await page.request.get(`/api/pages/${db}`)).json();
    await command({
      action: "database.update",
      pageId: db,
      version: database.version,
      fields: [{ id: "title", name: "Name", type: "text" }, { id: "cost", name, type, ...(type === "number" && { format: "eur" }) }],
      views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
    });
  };
  await property("Betrag", "text");
  await command({ action: "row.create", pageId: db, cells: { title: "Miete", cost: "1.234,5" } });
  const { id: board }: { id: string } = await command({ action: "page.create", ...where, title: "Übersicht", kind: "dashboard" });
  await command({
    action: "dashboard.save",
    pageId: board,
    tiles: [{ id: crypto.randomUUID(), type: "view", title: "Kosten", size: "full", source: db, view: "table", interactive: true }],
  });

  await page.goto(`/#page=${board}`);
  const tile = page.locator(".dashboard-view-embed");
  await expect(tile.getByText("Miete", { exact: true }).first()).toBeVisible({ timeout: 30_000 });

  await command({ action: "row.create", pageId: db, cells: { title: "Strom", cost: "80" } });
  await expect(tile.getByText("Strom", { exact: true }).first()).toBeVisible({ timeout: 20_000 });

  await property("Summe", "number");
  await expect(tile.getByText("Summe", { exact: true }).first()).toBeAttached({ timeout: 20_000 });
  await expect(tile.getByText(/1\.234,50\s€/).first()).toBeAttached();
});
