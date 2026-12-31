import { test, expect } from "@playwright/test";

// A rollup over a relation lists the linked records by name, each a link to
// its own record (#1945), and a record can be duplicated as its own
// sub-record, which opens right away (#1939).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("rollups link the records they list, a copy lands below its original", async ({ page }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === "mobile";
  // Phones show the records as cards; the configuration asks for tables.
  if (phone) await page.addInitScript(() => localStorage.removeItem("flowplan-phone-table"));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const tag = `${info.project.name}${Date.now()}`;
  const db = async (title: string, more: Record<string, unknown>[] = []) => {
    const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${tag}`, kind: "database" });
    const { database } = await (await page.request.get(`/api/pages/${id}`)).json();
    await command({
      action: "database.update",
      pageId: id,
      version: database.version,
      fields: [{ id: "title", name: "Name", type: "text" }, ...more.map((f) => (f.parent ? { ...f, relationPage: id } : f))],
      views: [{ id: "t", name: "Tabelle", type: "table", filters: [], sorts: [] }],
    });
    return id as string;
  };
  const row = async (pageId: string, cells: Record<string, unknown>) => (await command({ action: "row.create", pageId, cells })).id as string;
  const continents = await db("Kontinente");
  const verdania = await row(continents, { title: "Verdania" });
  const regions = await db("Regionen", [{ id: "within", name: "Liegt in", type: "relation", relationPage: continents }]);
  const spokelands = await row(regions, { title: "The Spokelands", within: [verdania] });
  const places = await db("Orte", [
    { id: "region", name: "Region", type: "relation", relationPage: regions },
    { id: "roll", name: "Kontinent", type: "rollup", relationField: "region", rollupField: "within", aggregate: "show_unique" },
    { id: "parent", name: "Gehört zu", type: "relation", parent: true },
  ]);
  const crestvale = await row(places, { title: "Crestvale", region: [spokelands] });

  // In the opened record the name is a link that opens Verdania on top.
  await page.goto(`/#page=${places}&row=${crestvale}`);
  const name = page.getByRole("link", { name: "Verdania", exact: true });
  await expect(name.last()).toBeVisible({ timeout: 30_000 });
  await expect(name.last()).toHaveClass(/relation-chip/);
  await expect(page.getByText(verdania)).toHaveCount(0);
  await name.last().click();
  await expect(page.getByRole("dialog").getByText(`Kontinente ${tag}`).first()).toBeVisible();

  await page.goto("/#");
  await page.goto(`/#page=${places}`);
  if (phone) {
    const card = page.locator(`.phone-card-wrap[data-row-id="${crestvale}"]`);
    await card.getByRole("button", { name: /^Aktionen für/ }).tap();
  } else {
    const line = page.locator(`tr[data-row-id="${crestvale}"]`);
    await expect(line.getByRole("link", { name: "Verdania", exact: true })).toBeVisible({ timeout: 30_000 });
    await line.getByText("Crestvale", { exact: true }).click({ button: "right" });
  }
  await page.getByRole("menuitem", { name: "Als Untereintrag duplizieren", exact: true }).click();
  // The copy opens, with Crestvale as its parent.
  await expect(page).toHaveURL(new RegExp(`row=(?!${crestvale})[0-9a-f-]{36}`));
  const { rows } = await (await page.request.get(`/api/pages/${places}`)).json();
  const copy = rows.find((r: { id: string; cells: { title: string } }) => r.cells.title === "Crestvale" && r.id !== crestvale);
  expect(copy.cells).toMatchObject({ region: [spokelands], parent: [crestvale] });

  // The filter offers the records that appear in the rollup (#2003).
  await row(continents, { title: "Nirgends" });
  await row(places, { title: "Einsam" });
  await page.goto("/#");
  await page.goto(`/#page=${places}`);
  const main = page.locator("main");
  await expect(main.getByText("Einsam", { exact: true }).first()).toBeVisible({ timeout: 30_000 });
  await main.getByRole("button", { name: /^Filter/ }).first().click();
  await page.getByRole("button", { name: "Bedingung hinzufügen", exact: true }).click();
  await page.getByLabel("Filter-Eigenschaft", { exact: true }).selectOption("roll");
  await expect(page.getByLabel("Filterbedingung", { exact: true })).toHaveValue("eq");
  const value = page.getByLabel("Filterwert", { exact: true });
  await expect(value.locator("option")).toHaveText(["Auswählen …", "Verdania"]);
  await value.selectOption(verdania);
  await expect(main.getByText("Einsam", { exact: true })).toHaveCount(0);
  await expect
    .poll(async () => (await (await page.request.get(`/api/pages/${places}`)).json()).database.views[0].filterGroup?.rules?.[0])
    .toMatchObject({ field: "roll", op: "eq", value: verdania });
});
