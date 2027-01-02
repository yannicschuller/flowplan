import { test, expect, type Page } from "@playwright/test";

// #1517: the relation picker offers to create the record that is missing –
// also below partial matches, not once a record has exactly that title –
// and links it while the person stays in the record they edit. A repeated
// Enter or a double click makes one record; a refusal keeps the text.
type Rows = { id: string; version: number; cells: Record<string, unknown> }[];
async function setup(page: Page, tag: string, customerFields: unknown[] = []) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const rows = async (id: string) => (await (await page.request.get(`/api/pages/${id}`)).json()).rows as Rows;
  const database = async (title: string, fields: unknown[]) => {
    const id = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" })).id as string;
    const { database: db } = await (await page.request.get(`/api/pages/${id}`)).json();
    await command({ action: "database.update", pageId: id, version: db.version, fields, views: [{ id: "t", name: "Tabelle", type: "table", filters: [], sorts: [] }] });
    return id;
  };
  const customers = await database(`Kunden ${tag}`, [{ id: "title", name: "Name", type: "text" }, ...customerFields]);
  const orders = await database(`Angebote ${tag}`, [
    { id: "title", name: "Name", type: "text" },
    { id: "customer", name: "Kunde", type: "relation", relationPage: customers },
  ]);
  await command({ action: "row.create", pageId: customers, cells: { title: "Beispiel-Stiftung" } });
  const order = (await command({ action: "row.create", pageId: orders, cells: { title: "Kampagne" } })).id as string;
  return { command, rows, customers, orders, order };
}

test("a missing record is created in the relation picker and linked", async ({ page }, info) => {
  test.setTimeout(120_000);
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
  const entry = page.getByRole("dialog", { name: /^Eintrag „/ });
  await entry.getByRole("button", { name: /^Kunde: .*, ändern$/ }).click();
  const search = page.getByRole("searchbox", { name: "Kunde: Einträge suchen" });
  const offer = page.locator(".relation-create");
  // A database with nothing but titles has no filter (#1694).
  await expect(search).toBeVisible();
  await expect(page.locator(".relation-filter")).toHaveCount(0);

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
  test.setTimeout(120_000);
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
  // The list stays open for more (#1941).
  await expect(page.getByRole("checkbox", { name: "Beispiel", exact: true })).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(page.locator(".data-table .relation-links").getByRole("link", { name: "Beispiel", exact: true })).toBeVisible();
  const created = (await rows(customers)).filter((r) => r.cells.title === "Beispiel");
  expect(created).toHaveLength(1);
  // (The cell shows the link before the server has it.)
  await expect.poll(async () => (await rows(orders)).find((r) => r.id === order)?.cells.customer).toEqual([created[0].id]);
  for (const id of [orders, customers]) await command({ action: "page.delete", pageId: id });
});

// #1694: the picker filters the records by the linked database's properties.
const customerFields = [
  { id: "state", name: "Status", type: "select", options: ["Aktiv", "Ehemalig"] },
  { id: "land", name: "Land", type: "text" },
  { id: "since", name: "Seit", type: "date" },
];
async function customersFor({ command, customers }: Awaited<ReturnType<typeof setup>>) {
  const add = async (title: string, state: string, land: string) => (await command({ action: "row.create", pageId: customers, cells: { title, state, land, since: "2020-05-04" } })).id as string;
  return { acme: await add("Acme", "Aktiv", "Kiel"), contoso: await add("Contoso", "Aktiv", "Bonn"), nordwind: await add("Nordwind", "Ehemalig", "Kiel") };
}

test("the relation picker filters by the linked database's properties", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const db = await setup(page, `filter${info.project.name}${Date.now()}`, customerFields);
  const { command, rows, customers, orders, order } = db;
  const { acme, nordwind } = await customersFor(db);
  const linked = async () => (await rows(orders)).find((r) => r.id === order)?.cells.customer;
  await command({ action: "row.update", pageId: orders, rowId: order, version: (await rows(orders)).find((r) => r.id === order)!.version, cells: { customer: [nordwind] } });

  await page.goto(`/#page=${orders}&row=${order}`);
  const skip = page.getByRole("button", { name: "Überspringen" });
  if (await skip.waitFor({ timeout: 5000 }).then(() => true, () => false)) await skip.click();
  const entry = page.getByRole("dialog", { name: /^Eintrag „/ });
  await entry.getByRole("button", { name: /^Kunde: .*, ändern$/ }).click();
  const picker = page.locator(".relation-picker");
  const search = picker.getByRole("searchbox", { name: "Kunde: Einträge suchen" });
  const box = (name: string) => picker.getByRole("checkbox", { name, exact: true });
  const chips = picker.locator(".relation-filter .toolbar-chip");
  await expect(picker.getByText("1 ausgewählt · 4 Treffer")).toBeVisible();

  // One small button; a condition without its value limits nothing yet.
  await picker.getByRole("button", { name: "Filtern", exact: true }).click();
  await expect(picker.getByLabel("Filter-Eigenschaft")).toBeFocused();
  await expect(picker.getByText("4 Treffer")).toBeVisible();
  await picker.getByLabel("Filterwert", { exact: true }).selectOption("Aktiv");
  await expect(picker.getByText("1 ausgewählt · 2 Treffer")).toBeVisible();
  await expect(box("Acme")).toBeVisible();
  // The linked record that does not match stays, apart from the others.
  const outside = picker.getByRole("group", { name: "Passt nicht zum Filter" });
  await expect(outside.getByRole("checkbox", { name: "Nordwind" })).toBeChecked();

  // Escape closes the controls only and returns to their chip.
  await picker.getByLabel("Filterwert", { exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(picker.locator(".relation-filter-panel")).toHaveCount(0);
  await expect(chips.first()).toBeFocused();
  await expect(chips.first()).toHaveText("Status: Aktiv");

  // A second condition (AND), typed; Enter goes on to the search.
  await picker.getByRole("button", { name: "Filter hinzufügen", exact: true }).click();
  await picker.getByLabel("Filter-Eigenschaft").selectOption({ label: "Land" });
  await picker.getByLabel("Filterwert", { exact: true }).fill("kiel");
  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await expect(picker.getByText("1 ausgewählt · 1 Treffer")).toBeVisible();
  await expect(box("Contoso")).toHaveCount(0);
  await page.screenshot({ path: `test-results/${info.project.name}-relation-filter.png` });
  // Nothing sticks out of the picker, on a phone neither.
  expect(await picker.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);

  // The search looks within the filter; a record it hides is no missing one.
  await search.fill("Contoso");
  await expect(picker.getByText("„Contoso“ gibt es schon, passt aber nicht zum Filter.")).toBeVisible();
  await expect(picker.locator(".relation-create")).toHaveCount(0);

  // A record made here is ticked although it does not match.
  await search.fill("Neukunde");
  await picker.locator(".relation-create").click();
  await expect(outside.getByRole("checkbox", { name: "Neukunde" })).toBeChecked();
  const made = (await rows(customers)).find((r) => r.cells.title === "Neukunde")!.id;
  await expect.poll(linked).toEqual([nordwind, made]);

  // Ticking a match keeps what the filter hides; unticking a hidden one works.
  await search.fill("");
  await box("Acme").check();
  await expect.poll(linked).toEqual([nordwind, made, acme]);
  await outside.getByRole("checkbox", { name: "Nordwind" }).uncheck();
  await expect.poll(linked).toEqual([made, acme]);
  await expect(outside.getByRole("checkbox", { name: "Nordwind" })).not.toBeChecked();

  // Without the filter all are back, and opened again there is none.
  await picker.getByRole("button", { name: "Filter aufheben", exact: true }).click();
  await expect(chips).toHaveCount(0);
  await expect(picker.getByRole("button", { name: "Filtern", exact: true })).toBeFocused();
  await expect(picker.getByText("2 ausgewählt · 5 Treffer")).toBeVisible();

  expect(errors).toEqual([]);
  for (const id of [orders, customers]) await command({ action: "page.delete", pageId: id });
});

test("a table cell's list stays open for several records and closes with a click elsewhere", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Phones show the records as a list.");
  test.setTimeout(120_000);
  const db = await setup(page, `mehrere${Date.now()}`, customerFields);
  const { command, rows, customers, orders, order } = db;
  await customersFor(db);
  const linked = async () => ((await rows(orders)).find((r) => r.id === order)?.cells.customer as string[] | undefined)?.length ?? 0;
  const before = await linked();
  await page.goto(`/#page=${orders}`);
  const skip = page.getByRole("button", { name: "Überspringen" });
  if (await skip.waitFor({ timeout: 5000 }).then(() => true, () => false)) await skip.click();
  const cell = page.locator(`tr[data-row-id="${order}"]`).locator("td", { has: page.locator(".relation-links") });
  const picker = page.locator(".relation-picker");
  await cell.click();
  const free = picker.locator(".relation-options input:not(:checked)");
  const count = await free.count();
  expect(count).toBeGreaterThan(1);
  await free.first().click();
  await expect(free).toHaveCount(count - 1);
  await expect.poll(linked).toBe(before + 1);
  // Longer than the editor waits before it closes.
  await page.waitForTimeout(300);
  await free.first().click();
  await expect.poll(linked).toBe(before + 2);
  await page.waitForTimeout(300);
  await expect(picker).toBeVisible();
  await page.locator(".page-title, h1").first().click();
  await expect(picker).toHaveCount(0);
  await expect(page.locator(`tr[data-row-id="${order}"] .relation-links a`)).toHaveCount(before + 2);
  // By keyboard: the ticked box keeps the focus, Escape closes.
  await cell.click({ position: { x: 2, y: 2 } });
  await expect(picker.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect.poll(linked).not.toBe(before + 2);
  await page.waitForTimeout(300);
  await expect(picker.locator(".relation-options input").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  for (const id of [orders, customers]) await command({ action: "page.delete", pageId: id });
});

test("the filter's controls keep a table cell's editor open", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Phones show the records as a list.");
  test.setTimeout(120_000);
  const db = await setup(page, `filterzelle${Date.now()}`, customerFields);
  const { command, customers, orders, order } = db;
  await customersFor(db);
  await page.goto(`/#page=${orders}`);
  const skip = page.getByRole("button", { name: "Überspringen" });
  if (await skip.waitFor({ timeout: 5000 }).then(() => true, () => false)) await skip.click();
  await page.locator(`tr[data-row-id="${order}"]`).locator("td", { has: page.locator(".relation-links") }).click();
  const picker = page.locator(".relation-picker");
  await expect(picker.getByRole("searchbox")).toBeFocused();
  // By keyboard: Tab from the search reaches the filter.
  await page.keyboard.press("Tab");
  await expect(picker.getByRole("button", { name: "Filtern", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  const property = picker.getByLabel("Filter-Eigenschaft");
  await expect(property).toBeFocused();

  // The open list of a select: Escape closes it alone, a click picks.
  await page.keyboard.press("Enter");
  const list = page.locator(".fp-select-list");
  await expect(list).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
  await expect(property).toBeFocused();
  await picker.locator(".relation-filter-panel .fp-select").first().click();
  await list.getByText("Seit", { exact: true }).click();
  // The date picker, in a layer outside the cell.
  await picker.getByRole("button", { name: "Kalender öffnen: Filterwert" }).click();
  const calendar = page.locator(".date-picker-popover");
  await expect(calendar).toBeVisible();
  // Longer than the editor waits before it closes.
  await page.waitForTimeout(300);
  await expect(picker).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(calendar).toHaveCount(0);
  await expect(picker.locator(".relation-filter-panel")).toBeVisible();
  // A day picked with the keyboard, too.
  await picker.getByRole("button", { name: "Kalender öffnen: Filterwert" }).click();
  await expect(calendar.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(calendar).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(picker.locator(".relation-filter-panel")).toBeVisible();
  // A press beside the controls keeps the editor too.
  await picker.locator("small").first().click();
  await page.waitForTimeout(300);
  await expect(picker).toBeVisible();
  // Removed: the focus stays in the picker, then Escape closes the cell.
  await picker.getByRole("button", { name: /^Filter „.+“ entfernen$/ }).click();
  await expect(picker.getByRole("button", { name: "Filtern", exact: true })).toBeFocused();
  await page.waitForTimeout(300);
  await expect(picker).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  for (const id of [orders, customers]) await command({ action: "page.delete", pageId: id });
});

// #1709: the filter kept in the relation's settings.
test("the picker opens with the filter set on the property", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const db = await setup(page, `vorfilter${info.project.name}${Date.now()}`, customerFields);
  const { command, rows, customers, orders, order } = db;
  const { nordwind } = await customersFor(db);
  const schema = async () => (await (await page.request.get(`/api/pages/${orders}`)).json()).database;
  const linked = async () => (await rows(orders)).find((r) => r.id === order)?.cells.customer;
  const skipIntro = async () => {
    const skip = page.getByRole("button", { name: "Überspringen" });
    if (await skip.waitFor({ timeout: 5000 }).then(() => true, () => false)) await skip.click();
  };

  // Phones show the table's records as cards, without the column heads.
  if (info.project.name === "desktop") {
    await page.goto(`/#page=${orders}`);
    await skipIntro();
    await page.locator(".data-table th").getByRole("button", { name: "Kunde" }).click();
    const dialog = page.getByRole("dialog", { name: "Eigenschaft bearbeiten" });
    const setting = dialog.getByRole("group", { name: "Filter beim Auswählen" });
    await setting.getByRole("button", { name: "Filtern", exact: true }).click();
    await setting.getByLabel("Filterwert", { exact: true }).selectOption("Aktiv");
    await expect(setting.locator(".toolbar-chip")).toHaveText("Status: Aktiv");
    await page.screenshot({ path: `test-results/${info.project.name}-relation-default-filter.png` });
    await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  } else {
    const { fields, views, version } = await schema();
    const pickerFilter = { kind: "group", join: "and", rules: [{ kind: "condition", field: "state", op: "eq", value: "Aktiv" }] };
    await command({ action: "database.update", pageId: orders, version, views, fields: fields.map((f: { id: string }) => (f.id === "customer" ? { ...f, pickerFilter } : f)) });
  }
  const setting = async () => (await schema()).fields.find((f: { id: string }) => f.id === "customer").pickerFilter?.rules;
  await expect.poll(setting).toMatchObject([{ field: "state", op: "eq", value: "Aktiv" }]);

  const entry = page.getByRole("dialog", { name: /^Eintrag „/ });
  const picker = page.locator(".relation-picker");
  const chips = picker.locator(".relation-filter .toolbar-chip");
  const open = async () => {
    await page.goto(`/#page=${orders}&row=${order}`);
    await page.reload();
    await skipIntro();
    await entry.getByRole("button", { name: /^Kunde: .*, ändern$/ }).click();
  };
  await open();
  await expect(chips).toHaveText(["Status: Aktiv"]);
  await expect(picker.getByText("0 ausgewählt · 2 Treffer")).toBeVisible();
  await expect(picker.getByRole("checkbox", { name: "Nordwind" })).toHaveCount(0);

  // Removed, any other record can be linked; the setting stays.
  await picker.getByRole("button", { name: /^Filter „.+“ entfernen$/ }).click();
  await picker.getByRole("checkbox", { name: "Nordwind" }).check();
  await expect.poll(linked).toEqual([nordwind]);
  expect(await setting()).toHaveLength(1);
  await open();
  await expect(chips).toHaveText(["Status: Aktiv"]);
  await expect(picker.getByRole("group", { name: "Passt nicht zum Filter" }).getByRole("checkbox", { name: "Nordwind" })).toBeChecked();

  expect(errors).toEqual([]);
  for (const id of [orders, customers]) await command({ action: "page.delete", pageId: id });
});

// #2137: the order kept in the relation's settings, for the picker and the cell.
test("the picker and the cell follow the order set on the property", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, rows, customers, orders, order } = await setup(page, `reihenfolge${info.project.name}${Date.now()}`, [{ id: "number", name: "Nummer", type: "number" }]);
  const made: string[] = [];
  for (const [title, number] of [["Maerz", 3], ["Januar", 1], ["Februar", 2]] as const) made.push((await command({ action: "row.create", pageId: customers, cells: { title, number } })).id);
  const schema = async () => (await (await page.request.get(`/api/pages/${orders}`)).json()).database;
  const stored = async () => (await rows(orders)).find((r) => r.id === order)!;
  await command({ action: "row.update", pageId: orders, rowId: order, version: (await stored()).version, cells: { customer: [made[0], made[1]] } });

  // Phones show the table's records as cards, without the column heads.
  if (info.project.name === "desktop") {
    await page.goto(`/#page=${orders}`);
    const skip = page.getByRole("button", { name: "Überspringen" });
    if (await skip.waitFor({ timeout: 5000 }).then(() => true, () => false)) await skip.click();
    const links = page.locator(".data-table .relation-links a");
    await expect(links).toHaveText(["Maerz", "Januar"]);
    await page.locator(".data-table th").getByRole("button", { name: "Kunde" }).click();
    const dialog = page.getByRole("dialog", { name: "Eigenschaft bearbeiten" });
    await dialog.getByLabel("Reihenfolge nach").selectOption("Nummer");
    await dialog.getByRole("button", { name: "Speichern", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(links).toHaveText(["Januar", "Maerz"]);
  } else {
    const { fields, views, version } = await schema();
    await command({ action: "database.update", pageId: orders, version, views, fields: fields.map((f: { id: string }) => (f.id === "customer" ? { ...f, pickerSort: { field: "number", direction: "asc" } } : f)) });
  }
  expect((await schema()).fields.find((f: { id: string }) => f.id === "customer").pickerSort).toEqual({ field: "number", direction: "asc" });
  await page.goto("about:blank");
  await page.goto(`/#page=${orders}&row=${order}`);
  const skip = page.getByRole("button", { name: "Überspringen" });
  if (info.project.name !== "desktop" && (await skip.waitFor({ timeout: 5000 }).then(() => true, () => false))) await skip.click();
  await page.getByRole("dialog", { name: /^Eintrag „/ }).getByRole("button", { name: /^Kunde: .*, ändern$/ }).click();
  const names = page.locator(".relation-picker .relation-options label").filter({ hasText: /^(Januar|Februar|Maerz)$/ });
  await expect(names).toHaveText(["Januar", "Februar", "Maerz"]);
  // Only what is shown is sorted.
  expect((await stored()).cells.customer).toEqual([made[0], made[1]]);
  expect(errors).toEqual([]);
  await page.goto("about:blank");
  for (const id of [orders, customers]) await command({ action: "page.delete", pageId: id });
});
