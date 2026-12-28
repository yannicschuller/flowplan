import { test, expect } from "@playwright/test";

// #1827: the workflow editor kept the properties it had read first until the
// app was restarted. They follow the database: while the editor is open, and
// when it is opened again.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("the property pickers follow the database", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Editing is for tablets and computers.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const { id: db }: { id: string } = await command({ action: "page.create", ...where, title: "Aufträge 1827", kind: "database" });
  const { id: workflow }: { id: string } = await command({ action: "page.create", ...where, title: "Ablauf 1827", kind: "workflow" });
  const fields = async (names: string[]) => {
    const { database } = await (await page.request.get(`/api/pages/${db}`)).json();
    await command({
      action: "database.update",
      pageId: db,
      version: database.version,
      fields: [{ id: "title", name: "Name", type: "text" }, ...names.map((name) => ({ id: name.toLowerCase(), name, type: "text" }))],
      views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
    });
  };
  await fields(["Rabatt"]);
  const trigger = { id: "n_changed01", type: "trigger.record.changed", typeVersion: 1, label: "Geändert", note: "", position: { x: 0, y: 0 }, disabled: false, config: { database: db, fields: [] } };
  await command({ action: "workflow.draft", pageId: workflow, graph: { nodes: [trigger], edges: [] } });

  await page.goto(`/#page=${workflow}`);
  const panel = page.locator(".wf-panel");
  await page.locator(".react-flow__node").first().click({ timeout: 30_000 });
  await expect(panel.getByText("Rabatt", { exact: true })).toBeVisible({ timeout: 15_000 });

  // While it is open.
  await fields(["Rabatt", "Lieferung"]);
  await expect(panel.getByText("Lieferung", { exact: true })).toBeVisible({ timeout: 20_000 });

  // Away and back in the same window, without a reload.
  await page.evaluate((id) => (location.hash = `page=${id}`), db);
  await expect(page.locator(".wf-panel")).toHaveCount(0);
  await fields(["Lieferung", "Skonto"]);
  await page.evaluate((id) => (location.hash = `page=${id}`), workflow);
  await page.locator(".react-flow__node").first().click({ timeout: 30_000 });
  await expect(panel.getByText("Skonto", { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByText("Rabatt", { exact: true })).toHaveCount(0);
});
