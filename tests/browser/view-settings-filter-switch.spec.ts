import { test, expect } from "@playwright/test";
import { openView, openViewSettings } from "./database-controls";

// The settings panel stays open when another view is chosen: a filter
// condition added in one view and still waiting to be saved (400 ms) is
// saved to that view, not to the one chosen next.
test("a filter change waiting to be saved stays with its view when another view is chosen", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The docked settings panel is a desktop feature.");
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
  await command({ action: "profile.onboarded" });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Filterwechsel ${Date.now()}`, kind: "database" });
  const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: first.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "notes", name: "Notizen", type: "text" },
    ],
    views: [
      { id: "alpha", name: "Alpha", type: "table", filters: [], sorts: [] },
      { id: "beta", name: "Beta", type: "table", filters: [], sorts: [] },
    ],
  });
  const rules = async (id: string) => {
    const views: { id: string; filterGroup?: { rules: unknown[] } }[] = (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.views;
    return views.find((v) => v.id === id)?.filterGroup?.rules.length ?? 0;
  };
  await page.goto(`/#page=${db.id}`);
  const settings = await openViewSettings(page, "filter");
  await settings.getByRole("button", { name: "Bedingung hinzufügen", exact: true }).click();
  // A condition without a value is dropped when its panel goes, so it gets one.
  await settings.getByLabel("Filterwert", { exact: true }).fill("Eins");
  await openView(page, "Beta");
  await expect.poll(() => rules("alpha"), { timeout: 15_000 }).toBe(1);
  expect(await rules("beta")).toBe(0);
  // Beta's panel starts from Beta's own filter.
  await expect(settings.getByText("Noch keine Filter", { exact: false })).toBeVisible();
  expect(errors).toEqual([]);
});

// A column menu's "Filter" seeds the filter row once: a seeded condition
// removed again stays removed when the view is left and opened again.
test("a seeded filter condition removed again does not come back with the view", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The filter row is a desktop feature.");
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
  await command({ action: "profile.onboarded" });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Filtersaat ${Date.now()}`, kind: "database" });
  const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: first.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "notes", name: "Notizen", type: "text" },
    ],
    views: [
      { id: "alpha", name: "Alpha", type: "table", filters: [], sorts: [] },
      { id: "beta", name: "Beta", type: "table", filters: [], sorts: [] },
    ],
  });
  const rules = async (id: string) => {
    const views: { id: string; filterGroup?: { rules: unknown[] } }[] = (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.views;
    return views.find((v) => v.id === id)?.filterGroup?.rules.length ?? 0;
  };
  await page.goto(`/#page=${db.id}`);
  await page.locator('.data-table thead th[data-field-id="notes"]').click({ button: "right" });
  await page.getByRole("menu", { name: "Spalte „Notizen“" }).getByRole("menuitem", { name: "Filtern" }).click();
  await expect.poll(() => rules("alpha"), { timeout: 15_000 }).toBe(1);
  const row = page.getByRole("group", { name: "Aktive Filter" });
  await expect(row.getByRole("button", { name: /Notizen/ })).toHaveCount(1);
  await page.getByRole("button", { name: "Filter löschen" }).click();
  await expect.poll(() => rules("alpha"), { timeout: 15_000 }).toBe(0);
  await expect(row.getByRole("button", { name: /Notizen/ })).toHaveCount(0);
  await openView(page, "Beta");
  await expect(row).toBeHidden();
  await openView(page, "Alpha");
  // Back in Alpha: the row has no condition, and none is saved again.
  await expect(row).toBeVisible();
  await expect(row.getByRole("button", { name: /Notizen/ })).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".data-table")).toBeVisible({ timeout: 30_000 });
  expect(await rules("alpha")).toBe(0);
  expect(errors).toEqual([]);
});

// On a phone a column menu's "Filter" opens the filter sheet with the
// condition; another view chosen afterwards gets nothing of it.
test("a phone's column filter stays in its view's filter sheet", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The filter sheet is the phone's.");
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
  await command({ action: "profile.onboarded" });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Telefonfilter ${Date.now()}`, kind: "database" });
  const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: first.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "notes", name: "Notizen", type: "text" },
    ],
    views: [
      { id: "alpha", name: "Alpha", type: "table", filters: [], sorts: [] },
      { id: "beta", name: "Beta", type: "board", filters: [], sorts: [] },
    ],
  });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Eins" } });
  const rules = async (id: string) => {
    const views: { id: string; filterGroup?: { rules: unknown[] } }[] = (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.views;
    return views.find((v) => v.id === id)?.filterGroup?.rules.length ?? 0;
  };
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".data-table tbody tr")).toHaveCount(1, { timeout: 30_000 });
  await page.locator('.data-table thead th[data-field-id="notes"]').locator("button").first().tap();
  await page.getByRole("menu", { name: "Spalte „Notizen“" }).getByRole("menuitem", { name: "Filtern" }).tap();
  // The sheet shows the condition on Notizen and saves it to Alpha.
  await expect.poll(() => rules("alpha"), { timeout: 15_000 }).toBe(1);
  await page.getByRole("button", { name: "Fertig", exact: true }).tap();
  await openView(page, "Beta");
  await expect(page.locator(".board")).toBeVisible();
  await expect(page.locator(".chip-popover")).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".data-table, .board").first()).toBeVisible({ timeout: 30_000 });
  expect(await rules("beta")).toBe(0);
  expect(errors).toEqual([]);
});

// The phone's seed is spent with its sheet: a seeded condition removed
// again does not come back when the screen turns wide and narrow again.
test("a phone's seeded filter removed again stays removed across a turn of the screen", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The filter sheet is the phone's.");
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
  await command({ action: "profile.onboarded" });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Telefondreh ${Date.now()}`, kind: "database" });
  const first = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: first.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "notes", name: "Notizen", type: "text" },
    ],
    views: [{ id: "alpha", name: "Alpha", type: "table", filters: [], sorts: [] }],
  });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Eins" } });
  const rules = async () => {
    const views: { id: string; filterGroup?: { rules: unknown[] } }[] = (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.views;
    return views[0]?.filterGroup?.rules.length ?? 0;
  };
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".data-table tbody tr")).toHaveCount(1, { timeout: 30_000 });
  await page.locator('.data-table thead th[data-field-id="notes"]').locator("button").first().tap();
  await page.getByRole("menu", { name: "Spalte „Notizen“" }).getByRole("menuitem", { name: "Filtern" }).tap();
  await expect.poll(rules, { timeout: 15_000 }).toBe(1);
  await page.getByRole("button", { name: "Bedingung 1 entfernen", exact: true }).tap();
  await expect.poll(rules, { timeout: 15_000 }).toBe(0);
  await page.setViewportSize({ width: 1200, height: 900 });
  await expect(page.locator(".database-toolbar")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".data-table tbody tr")).toHaveCount(1);
  // The filter sheet is back, without the removed condition.
  await expect(page.getByRole("dialog").getByRole("button", { name: "Fertig", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Bedingung 1 entfernen", exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".data-table tbody tr")).toHaveCount(1, { timeout: 30_000 });
  expect(await rules()).toBe(0);
  expect(errors).toEqual([]);
});
