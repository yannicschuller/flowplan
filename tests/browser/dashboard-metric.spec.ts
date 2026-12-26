import { test, expect } from "@playwright/test";

// A metric card in a document: choose a database and a calculation, the
// number appears and is saved with the page.
test("insert a metric from a database into a document", async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => (await page.request.post("/api/command", { headers: { origin }, data })).json();
  const title = `Hours ${Date.now()}`;
  const source = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" })).id;
  const db = await (await page.request.get(`/api/pages/${source}`)).json();
  const version = db.database?.version ?? db.version;
  await command({
    action: "database.update",
    pageId: source,
    version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "hours", name: "Stunden", type: "number" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  for (const hours of [3, 4.5]) await command({ action: "row.create", pageId: source, cells: { title: "x", hours } });
  const pageId = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Dashboard ${Date.now()}`, kind: "document" })).id;

  await page.goto(`/#page=${pageId}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  await page.keyboard.type("/Kennzahl");
  await page.keyboard.press("Enter");
  const card = editor.locator(".metric-block");
  await expect(card).toBeVisible();
  await card.getByLabel("Datenbank").selectOption({ label: title });
  await expect(card.locator(".metric-value")).toHaveText("2", { timeout: 20_000 });
  await card.getByLabel("Berechnung").selectOption({ label: "Summe" });
  await expect(card.locator(".metric-value")).toHaveText("7,5");
  await card.getByLabel("Beschriftung").fill("Stunden gesamt");
  await card.getByLabel("Beschriftung").press("Enter");
  await card.getByRole("button", { name: "Fertig" }).click();
  await expect(card.locator(".metric-label")).toHaveText("Stunden gesamt");
  await expect
    .poll(async () => (await (await page.request.get(`/api/pages/${pageId}`)).json()).html, { timeout: 20_000 })
    .toContain("data-metric");
  expect(errors).toEqual([]);
});

// #1826: the number on a dashboard opens the view whose records it counts,
// not the database's first one.
test("a metric tile opens the view it counts, with its filters", async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  await command({ action: "profile.onboarded" });
  const source = (await command({ action: "page.create", ...where, title: `Rechnungen ${Date.now()}`, kind: "database" })).id;
  await command({
    action: "database.update",
    pageId: source,
    version: (await (await page.request.get(`/api/pages/${source}`)).json()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "state", name: "Stand", type: "select", options: ["Offen", "Bezahlt"] },
    ],
    views: [
      { id: "all", name: "Alles", type: "gallery", filters: [], sorts: [] },
      { id: "open", name: "Offene", type: "gallery", filters: [{ field: "state", op: "eq", value: "Offen" }], sorts: [] },
    ],
  });
  for (const [title, state] of [["Alpha", "Offen"], ["Beta", "Bezahlt"], ["Gamma", "Bezahlt"]]) await command({ action: "row.create", pageId: source, cells: { title, state } });
  const dashboard = (await command({ action: "page.create", ...where, title: `Zahlen ${Date.now()}`, kind: "dashboard" })).id;
  await command({ action: "dashboard.save", pageId: dashboard, tiles: [{ id: "t1", type: "number", size: "small", title: "Offen", source, view: "open", aggregate: "count" }] });

  await page.goto(`/#page=${dashboard}`);
  const value = page.locator("a.dashboard-value");
  await expect(value).toHaveText("1", { timeout: 30_000 });
  await value.click();
  await expect(page.locator(".record-card", { hasText: "Alpha" })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".record-card")).toHaveCount(1);
  expect(errors).toEqual([]);
});
