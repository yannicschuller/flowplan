import { test, expect, type Page } from "@playwright/test";
import type { JsonMembers, JsonValue } from "../../modules/shared/json-value";

// #1517: the relation picker offers to create the record that is missing –
// also below partial matches, not once a record has exactly that title –
// and links it while the person stays in the record they edit. A repeated
// Enter or a double click makes one record; a refusal keeps the text.
type Rows = { id: string; cells: JsonMembers }[];
async function setup(page: Page, tag: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: JsonMembers) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const rows = async (id: string): Promise<Rows> => (await (await page.request.get(`/api/pages/${id}`)).json()).rows;
  const database = async (title: string, fields: JsonValue[]) => {
    const { id }: { id: string } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" });
    const { database: db } = await (await page.request.get(`/api/pages/${id}`)).json();
    await command({ action: "database.update", pageId: id, version: db.version, fields, views: [{ id: "t", name: "Tabelle", type: "table", filters: [], sorts: [] }] });
    return id;
  };
  const customers = await database(`Kunden ${tag}`, [{ id: "title", name: "Name", type: "text" }]);
  const orders = await database(`Angebote ${tag}`, [
    { id: "title", name: "Name", type: "text" },
    { id: "customer", name: "Kunde", type: "relation", relationPage: customers },
  ]);
  await command({ action: "row.create", pageId: customers, cells: { title: "Beispiel-Stiftung" } });
  const { id: order }: { id: string } = await command({ action: "row.create", pageId: orders, cells: { title: "Kampagne" } });
  return { command, rows, customers, orders, order };
}

test("a missing record is created in the relation picker and linked", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const tag = `${info.project.name}${Date.now()}`;
  const { command, rows, customers, orders, order } = await setup(page, tag);
  const titles = async () => (await rows(customers)).map((r) => r.cells.title).sort();
  const linked = async () => (await rows(orders)).find((r) => r.id === order)?.cells.customer;

  await page.goto(`/#page=${orders}&row=${order}`);
  // The introduction a new account sees first.
  const skip = page.getByRole("button", { name: "Überspringen" });
  if (await skip.waitFor({ timeout: 5000 }).then(() => true, () => false)) await skip.click();
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await entry.getByRole("button", { name: /^Kunde: .*, ändern$/ }).click();
  const search = page.getByRole("searchbox", { name: "Kunde: Einträge suchen" });
  const offer = page.locator(".relation-create");

  // Nothing typed, or a record of that title: no offer.
  await expect(search).toBeVisible();
  await expect(offer).toHaveCount(0);
  await search.fill(" beispiel-stiftung ");
  await expect(page.getByRole("checkbox", { name: "Beispiel-Stiftung" })).toBeVisible();
  await expect(offer).toHaveCount(0);

  // A partial match keeps its record and offers the new one below it.
  await search.fill("Beispiel");
  await expect(page.getByRole("checkbox", { name: "Beispiel-Stiftung" })).toBeVisible();
  await expect(offer).toHaveText(`„Beispiel“ in Kunden ${tag} erstellen`);
  if (info.project.name === "mobile") expect((await offer.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: `test-results/${info.project.name}-relation-create.png` });

  // Refused: it says so, the text stays, nothing is linked.
  await page.route("**/api/command", async (route) => {
    if (route.request().postDataJSON()?.action !== "row.create") return route.fallback();
    await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Keine Berechtigung für diese Seite." }) });
  });
  await offer.click();
  await expect(page.locator(".relation-picker").getByRole("alert")).toContainText("„Beispiel“ wurde nicht erstellt.");
  await expect(search).toHaveValue("Beispiel");
  expect(await titles()).toEqual(["Beispiel-Stiftung"]);
  await page.unroute("**/api/command");

  // A double click makes one record, ticked at once; the record stays open.
  await offer.dblclick();
  await expect(page.getByRole("checkbox", { name: "Beispiel", exact: true })).toBeChecked();
  await expect(offer).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`page=${orders}.*row=${order}`));
  expect(await titles()).toEqual(["Beispiel", "Beispiel-Stiftung"]);
  const first = (await rows(customers)).find((r) => r.cells.title === "Beispiel")!.id;
  await expect.poll(linked).toEqual([first]);

  // By keyboard: Enter creates when nothing matches, however often pressed,
  // and adds to what is linked already.
  await search.fill("Nordwind");
  await expect(offer).toBeVisible();
  await search.press("Enter");
  await search.press("Enter");
  await expect(page.getByRole("checkbox", { name: "Nordwind" })).toBeChecked();
  expect(await titles()).toEqual(["Beispiel", "Beispiel-Stiftung", "Nordwind"]);
  const second = (await rows(customers)).find((r) => r.cells.title === "Nordwind")!.id;
  await expect.poll(linked).toEqual([first, second]);

  // A locked database takes no new records: no offer.
  await command({ action: "page.update", pageId: customers, patch: { locked: true } });
  await page.reload();
  await entry.getByRole("button", { name: /^Kunde: .*, ändern$/ }).click();
  await search.fill("Neuer Kunde");
  await expect(page.getByText("Keine passenden Einträge.")).toBeVisible();
  await expect(offer).toHaveCount(0);

  expect(errors).toEqual([]);
  await command({ action: "page.update", pageId: customers, patch: { locked: false } });
  for (const id of [orders, customers]) await command({ action: "page.delete", pageId: id });
});

test("a table cell creates and links the missing record too", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Phones show the records as a list.");
  const tag = `zelle${Date.now()}`;
  const { command, rows, customers, orders, order } = await setup(page, tag);
  await page.goto(`/#page=${orders}`);
  const skip = page.getByRole("button", { name: "Überspringen" });
  if (await skip.waitFor({ timeout: 5000 }).then(() => true, () => false)) await skip.click();
  await page.locator(`tr[data-row-id="${order}"]`).locator("td", { has: page.locator(".relation-links") }).click();
  const search = page.getByRole("searchbox", { name: "Kunde: Einträge suchen" });
  await search.fill("Beispiel");
  // ↑ from the search reaches the last entry.
  await search.press("ArrowUp");
  await expect(page.locator(".relation-create")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".data-table .relation-links").getByRole("link", { name: "Beispiel", exact: true })).toBeVisible();
  const created = (await rows(customers)).filter((r) => r.cells.title === "Beispiel");
  expect(created).toHaveLength(1);
  // (The cell shows the link before the server has it.)
  await expect.poll(async () => (await rows(orders)).find((r) => r.id === order)?.cells.customer).toEqual([created[0].id]);
  for (const id of [orders, customers]) await command({ action: "page.delete", pageId: id });
});
