import { expect, test } from "@playwright/test";

// A database view on a dashboard kept what it had read first: records and
// properties changed elsewhere came with the next visit (#1827's cause). A
// property that becomes a number takes its texts along.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("an open dashboard view follows records and properties changed elsewhere", async ({ page }) => {
  test.setTimeout(120_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const db = (await command({ action: "page.create", ...where, title: "Kosten", kind: "database" })).id as string;
  const property = async (name: string, type: string) => {
    const { database } = await (await page.request.get(`/api/pages/${db}`)).json();
    await command({
      action: "database.update",
      pageId: db,
      version: database.version,
      fields: [{ id: "title", name: "Name", type: "text" }, { id: "cost", name, type, ...(type === "number" ? { format: "eur" } : {}) }],
      views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
    });
  };
  await property("Betrag", "text");
  await command({ action: "row.create", pageId: db, cells: { title: "Miete", cost: "1.234,5" } });
  const board = (await command({ action: "page.create", ...where, title: "Übersicht", kind: "dashboard" })).id as string;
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

test("a removed tile is offered back, with what was set up in it and at its place", async ({ page }) => {
  test.setTimeout(90_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const board = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Notizen", kind: "dashboard" })).id as string;
  const text = (title: string) => ({ id: crypto.randomUUID(), type: "text", title, size: "medium", text: `Text ${title}` });
  await command({ action: "dashboard.save", pageId: board, tiles: ["Eins", "Zwei", "Drei"].map(text) });
  await page.goto(`/#page=${board}`);
  const headings = page.locator(".dashboard-tile h2");
  await expect(headings).toHaveText(["Eins", "Zwei", "Drei"], { timeout: 30_000 });
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await page.getByRole("button", { name: "Kachel-Menü" }).nth(1).click();
  await page.getByRole("menuitem", { name: "Entfernen" }).click();
  await expect(headings).toHaveText(["Eins", "Drei"]);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await page.locator(".toast", { hasText: "Kachel „Zwei“ entfernt." }).getByRole("button", { name: "Rückgängig" }).click();
  await expect(headings).toHaveText(["Eins", "Zwei", "Drei"]);
  await expect(page.locator(".dashboard-tile", { hasText: "Text Zwei" })).toBeVisible();
});

test("a view that takes long says so inside its tile", async ({ page }) => {
  test.setTimeout(90_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const db = (await command({ action: "page.create", ...where, title: "Langsam", kind: "database" })).id as string;
  const board = (await command({ action: "page.create", ...where, title: "Tafel", kind: "dashboard" })).id as string;
  await command({ action: "dashboard.save", pageId: board, tiles: [{ id: crypto.randomUUID(), type: "view", title: "Langsam", size: "full", source: db, view: "table", interactive: true }] });
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/api/pages/${db}*`, async (route) => {
    await held;
    await route.continue().catch(() => {});
  });
  await page.goto(`/#page=${board}`);
  const body = page.locator(".dashboard-tile-body").filter({ hasText: "Dauert länger als sonst." });
  await expect(body).toBeVisible({ timeout: 40_000 });
  const inside = await body.evaluate((el) => {
    const tile = el.getBoundingClientRect(),
      card = el.querySelector(".load-slow-card")!.getBoundingClientRect();
    return card.top >= tile.top - 1 && card.bottom <= tile.bottom + 1 && card.left >= tile.left - 1 && card.right <= tile.right + 1;
  });
  expect(inside, "the note is not cut off").toBe(true);
  release();
});
