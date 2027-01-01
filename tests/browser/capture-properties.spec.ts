import { expect, test } from "@playwright/test";

// "+ Eigenschaft" in quick capture (#1936): the new record gets the values
// set in the sheet; another database drops them.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.setTimeout(120_000);

test("quick capture: properties of the new record", async ({ page }) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const stamp = Date.now();
  const make = async (title: string, fields: Record<string, unknown>[]) => {
    const id = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" })).id as string;
    const { database } = await (await page.request.get(`/api/pages/${id}`)).json();
    await command({ action: "database.update", pageId: id, version: database.version, fields: [{ id: "title", name: "Name", type: "text" }, ...fields], views: database.views });
    return id;
  };
  const places = await make(`Orte ${stamp}`, []);
  await command({ action: "capture.record", pageId: places, title: "Turm" });
  const people = await make(`Figuren ${stamp}`, [
    { id: "kind", name: "Art", type: "select", options: ["NPC", "Held"] },
    { id: "tags", name: "Volk", type: "multiselect", options: ["Elf", "Zwerg"] },
    { id: "home", name: "Wohnort", type: "relation", relationPage: places },
    { id: "age", name: "Alter", type: "number" },
    { id: "gold", name: "Gold", type: "number" },
  ]);
  // A record template (#1937) from a record.
  const { rowId: sample } = await command({ action: "capture.record", pageId: people, title: "Muster", fields: { kind: "Held", age: 7 } });
  const templated = await page.request.post("/api/command", { headers: { origin }, data: { action: "row.template.save", pageId: people, rowId: sample, name: "Heldin" } });
  expect(templated.ok(), await templated.text()).toBe(true);

  await page.goto("/#capture");
  const sheet = page.getByRole("dialog", { name: "Erfassen" });
  await sheet.getByLabel("Titel", { exact: true }).fill("Mira");
  // Chosen here: the default is the shared demo account's, other specs set it.
  await sheet.getByRole("combobox", { name: "Datenbank", exact: true }).selectOption(people);
  await sheet.getByRole("combobox", { name: "Vorlage", exact: true }).selectOption({ label: "Heldin" });
  const add = async (name: string) => {
    await sheet.getByRole("button", { name: "Eigenschaft", exact: true }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
    await expect(page.getByRole("menu")).toHaveCount(0);
    return sheet.getByRole("group", { name, exact: true });
  };
  await (await add("Art")).locator("select").selectOption("NPC");
  const tribe = await add("Volk");
  await tribe.locator("select").selectOption("Elf");
  await expect(tribe.getByRole("button", { name: "Elf entfernen" })).toBeVisible();
  const home = await add("Wohnort");
  const search = home.getByRole("combobox", { name: "Wohnort" });
  await expect(search).toBeFocused();
  // Escape empties the search and keeps the capture.
  await search.fill("xy");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await search.fill("tur");
  await expect(home.getByRole("option", { name: "Turm" })).toBeVisible();
  // Enter takes the record, it does not save the capture.
  await search.press("Enter");
  await expect(home.getByRole("button", { name: "Turm entfernen" })).toBeVisible();
  // Text that is no number is refused, "1.234,5" is one (#1411).
  const gold = (await add("Gold")).getByRole("textbox");
  await gold.fill("viel");
  await sheet.getByRole("button", { name: "Erfassen", exact: true }).click();
  await expect(gold).toHaveAttribute("aria-invalid", "true");
  await expect(sheet).toBeVisible();
  await gold.fill("1.234,5");
  await sheet.getByRole("button", { name: "Erfassen", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect
    .poll(async () => {
      const data = await (await page.request.get(`/api/pages/${people}`)).json();
      const cells = (data.rows as { cells: Record<string, unknown> }[]).map((r) => r.cells).find((c) => c.title === "Mira");
      return cells && [cells.kind, cells.tags, (cells.home as string[])?.length, cells.age, cells.gold];
    })
    // "Art" was set over the template's "Held", "Alter" is the template's.
    .toEqual(["NPC", ["Elf"], 1, 7, 1234.5]);
});
