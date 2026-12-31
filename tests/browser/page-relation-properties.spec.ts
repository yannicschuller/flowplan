import { test, expect, type Page } from "@playwright/test";

// #1972: a page's property can be a relation to records of a database, and a
// rollup over it. Made in the property dialog, filled with the picker of
// databases; a chip opens its record over the page.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const at = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  return { boot, command, at };
}

test("a relation and a rollup among a page's properties: made, filled, opened", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mobile = info.project.name === "mobile";
  const { boot, command, at } = await setup(page);
  const stamp = Date.now();
  const relation = `Kunden ${stamp}`,
    rollup = `Umsatz ${stamp}`;
  const database = (await command({ action: "page.create", ...at, kind: "database", title: `Kundenliste ${stamp}` })).id as string;
  const { version } = (await (await page.request.get(`/api/pages/${database}`)).json()).database;
  await command({
    action: "database.update",
    pageId: database,
    version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "sales", name: "Betrag", type: "number" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], default: true }],
  });
  for (const [title, sales] of [["ACME", 40], ["Nordwind", 2], ["Contoso", 100]]) await command({ action: "row.create", pageId: database, cells: { title, sales } });
  const doc = (await command({ action: "page.create", ...at, title: `Gespräch ${stamp}` })).id as string;
  try {
    await page.goto(`/#page=${doc}`);
    const bar = page.getByRole("region", { name: "Tags und Eigenschaften" });
    const create = async (name: string, type: string) => {
      await bar.getByRole("button", { name: "Eigenschaft", exact: true }).click();
      await page.getByRole("menuitem", { name: "Neue Eigenschaft …", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Neue Eigenschaft", exact: true });
      await dialog.getByLabel("Name", { exact: true }).fill(name);
      await dialog.getByRole("radio", { name: type, exact: true }).click();
      return dialog;
    };
    await expect(bar).toBeVisible({ timeout: LOAD });
    let dialog = await create(relation, "Relation");
    // Without its database it cannot be saved.
    await expect(dialog.getByRole("button", { name: "Speichern", exact: true })).toBeDisabled();
    await dialog.getByLabel("Verknüpfte Datenbank").selectOption(database);
    await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(dialog).toHaveCount(0);

    // Empty: the row offers the picker, on phones as a sheet.
    const choose = bar.getByRole("button", { name: `${relation}: Einträge wählen`, exact: true });
    await expect(choose).toBeVisible({ timeout: LOAD });
    if (mobile) expect((await choose.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    await choose.click();
    const picker = page.getByRole("dialog", { name: relation, exact: true });
    await picker.getByRole("checkbox", { name: "ACME", exact: true }).check();
    await expect(picker.getByText("1 ausgewählt")).toBeVisible();
    await picker.getByRole("checkbox", { name: "Nordwind", exact: true }).check();
    await expect(picker.getByText("2 ausgewählt")).toBeVisible();
    await picker.getByRole("button", { name: "Fertig", exact: true }).click();
    await expect(picker).toHaveCount(0);
    const chips = bar.locator("a.relation-chip");
    await expect(chips).toHaveText(["ACME", "Nordwind"]);
    if (mobile) expect((await chips.first().boundingBox())!.height).toBeGreaterThanOrEqual(43.5);

    // The rollup calculates over it and shows without being added.
    dialog = await create(rollup, "Rollup");
    const boots = await (await page.request.get("/api/bootstrap")).json();
    const def = boots.taxonomy.properties.find((p: { name: string }) => p.name === relation);
    await dialog.getByLabel("Rollup-Relation").selectOption(def.id);
    await expect(dialog.getByLabel("Rollup-Eigenschaft").locator("option", { hasText: "Betrag" })).toHaveCount(1);
    await dialog.getByLabel("Rollup-Eigenschaft").selectOption("sales");
    await dialog.getByLabel("Rollup-Berechnung").selectOption("sum");
    await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(bar.locator(".page-property-rollup .page-property-value")).toHaveText("42", { timeout: LOAD });

    // A chip opens its record over the page; closing leads back to it.
    await chips.first().click();
    const record = page.locator(".record-dialog");
    await expect(record).toBeVisible({ timeout: LOAD });
    await expect(record).toContainText("40");
    await page.goBack();
    await expect(record).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`#page=${doc}$`));
    expect(errors).toEqual([]);
  } finally {
    const now = await (await page.request.get("/api/bootstrap")).json();
    for (const p of now.taxonomy.properties.filter((p: { name: string }) => p.name === relation || p.name === rollup))
      await command({ action: "property.delete", workspaceId: boot.workspace.id, propertyId: p.id });
  }
});
