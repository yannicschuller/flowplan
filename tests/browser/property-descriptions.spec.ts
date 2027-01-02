import { test, expect, type Page } from "@playwright/test";

// #2136: descriptions of properties and views at their names, and "Zellen
// umbrechen" for a single column in the menu of its header.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LONG = "Erst die Migration auf einer Kopie der Daten prüfen, dann jeden Schritt aufschreiben, der von Hand nachgebessert werden musste.";

async function setup(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" });
  const database = async () => (await (await page.request.get(`/api/pages/${db.id}`)).json()).database;
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await database()).version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "notes", name: "Notizen", type: "text", description: "Was beim Update zu tun ist" },
      { id: "log", name: "Protokoll", type: "text" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", description: "Alles für das nächste Update", filters: [], sorts: [], columnWidths: { notes: 200, log: 200 } }],
  });
  const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Plan", notes: LONG, log: LONG } });
  return { id: db.id as string, row: row.id as string, database };
}

test("a description shows at the name of a property and of a view", async ({ page }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === "mobile";
  const { id, row, database } = await setup(page, `Beschreibung ${info.project.name}`);
  const tip = page.locator(".description-tip");
  if (phone) {
    await page.goto(`/#page=${id}&row=${row}`);
    // In the record: a page of that name may stand in the sidebar.
    const name = page.locator(".record-dialog-phone").getByRole("button", { name: "Notizen", exact: true });
    await name.tap();
    await expect(tip).toContainText("Was beim Update zu tun ist");
    // The next tap closes it.
    await name.dispatchEvent("pointerdown", { bubbles: true });
    await expect(tip).toHaveCount(0);
    return;
  }
  await page.goto(`/#page=${id}`);
  const header = page.locator('.data-table thead th[data-field-id="notes"] button').first();
  await header.hover();
  await expect(tip).toContainText("Was beim Update zu tun ist");
  await page.locator('.data-table thead th[data-field-id="log"]').hover();
  await expect(tip).toHaveCount(0);
  await page.locator(".database-tabs button", { hasText: "Tabelle" }).hover();
  await expect(tip).toContainText("Alles für das nächste Update");

  // Written in the property's dialog; emptied, it is gone.
  await header.click();
  const field = page.getByRole("dialog").getByRole("textbox", { name: "Beschreibung" });
  await expect(field).toHaveValue("Was beim Update zu tun ist");
  await field.fill("  Nur das Nötigste  ");
  await page.getByRole("dialog").getByRole("button", { name: /speichern/i }).click();
  await expect.poll(async () => (await database()).fields[1].description).toBe("Nur das Nötigste");
});

test("the cells of one column wrap, the others stay on one line", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "right click");
  test.setTimeout(120_000);
  const { id, database } = await setup(page, `Umbruch je Spalte ${info.project.name}`);
  await page.goto(`/#page=${id}`);
  const cells = page.locator(".data-table tbody tr[data-row-id] td").filter({ hasText: "Erst die Migration" });
  await expect(cells).toHaveCount(2);
  const cut = (i: number) => cells.nth(i).evaluate((el) => el.scrollWidth > el.clientWidth);
  const height = async () => (await page.locator(".data-table tbody tr[data-row-id]").first().boundingBox())!.height;
  expect(await cut(0)).toBe(true);
  const low = await height();
  const choose = async (entry: string) => {
    await page.locator('.data-table thead th[data-field-id="notes"]').click({ button: "right" });
    await page.getByRole("menuitem", { name: entry, exact: true }).click();
  };
  await choose("Zellen umbrechen");
  await expect.poll(async () => (await database()).views[0].wrapFields).toEqual({ notes: true });
  await expect.poll(height).toBeGreaterThan(low * 2);
  expect(await cut(0)).toBe(false);
  expect(await cut(1)).toBe(true);
  await choose("Nicht umbrechen");
  await expect.poll(async () => (await database()).views[0].wrapFields).toBeUndefined();
  await expect.poll(height).toBe(low);
});
