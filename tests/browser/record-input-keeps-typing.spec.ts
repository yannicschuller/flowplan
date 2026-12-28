import { test, expect, type Page } from "@playwright/test";
import { newRecordButton } from "./database-controls";

// What was typed stays: Escape in a record's title or a property closes the
// dialog and keeps the text, Enter in a number cell saves it, and a
// double-click on an empty multi-select cell opens it without ticking an
// option.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, name: string) {
  // The introduction of a first account closes when it shows.
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Willkommen bei Flowplan" }), (intro) =>
    intro.getByRole("button", { name: "Überspringen" }).click(),
  );
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const db = (await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `${name} ${Date.now()}`,
    kind: "database",
  })) as { id: string };
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "amount", name: "Menge", type: "number" },
      { id: "tags", name: "Etiketten", type: "multiselect", options: ["Rot", "Grün"] },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const rows = async () => (await read()).rows as { id: string; cells: Record<string, unknown> }[];
  return { db, command, rows };
}

test("Escape on a record's title keeps what was typed", async ({ page }, info) => {
  const { db, rows } = await setup(page, `Titel ${info.project.name}`);
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".database")).toBeVisible();

  // A new record: the title is focused, typed, and Escape closes.
  await (await newRecordButton(page)).click();
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  const title = entry.getByRole("textbox", { name: "Titel des Eintrags" });
  await expect(title).toBeFocused({ timeout: 15000 });
  await page.keyboard.type("Einkauf");
  await page.keyboard.press("Escape");
  await expect(entry).toBeHidden();
  await expect.poll(async () => (await rows()).map((r) => r.cells.title), { timeout: 10000 }).toEqual(["Einkauf"]);

  // An existing record: the title changed, then Escape.
  await page.getByRole("button", { name: "Eintrag öffnen: Einkauf" }).first().click();
  await expect(title).toHaveValue("Einkauf");
  await title.click();
  await title.press("End");
  await page.keyboard.type(" morgen");
  await page.keyboard.press("Escape");
  await expect(entry).toBeHidden();
  await expect.poll(async () => (await rows()).map((r) => r.cells.title), { timeout: 10000 }).toEqual(["Einkauf morgen"]);

  // A property typed into, then Escape.
  await page.getByRole("button", { name: "Eintrag öffnen: Einkauf morgen" }).first().click();
  // The number's field is in its editor, opened on the value (#519):
  // Escape closes the editor and keeps the number, a second one the record.
  await entry.getByRole("button", { name: "Menge: leer, ändern" }).click();
  await expect(page.getByRole("textbox", { name: "Menge" })).toBeFocused();
  await page.keyboard.type("3");
  await page.keyboard.press("Escape");
  await expect(entry.getByRole("button", { name: "Menge: 3, ändern" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(entry).toBeHidden();
  await expect.poll(async () => (await rows())[0].cells.amount, { timeout: 10000 }).toBe(3);
  await page.reload();
  await expect(page.getByRole("button", { name: "Eintrag öffnen: Einkauf morgen" }).first()).toBeVisible();
});

// The own change reloads the page and so does the news of it: when the second
// reload overtook the first, the new record was gone until its answer came,
// and its dialog closed under the hands.
test("a new record stays open while two reloads overtake each other", async ({ page }, info) => {
  const { db, rows } = await setup(page, `Überholt ${info.project.name}`);
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".database")).toBeVisible();
  let boots = 0;
  let pages = 0;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  await page.route("**/api/bootstrap*", async (route) => {
    const first = ++boots === 1;
    const response = await route.fetch();
    if (first) await wait(900);
    await route.fulfill({ response }).catch(() => {});
  });
  await page.route((url) => url.pathname === `/api/pages/${db.id}`, async (route) => {
    const response = await route.fetch();
    pages++;
    await wait(1500);
    await route.fulfill({ response }).catch(() => {});
  });
  await (await newRecordButton(page)).click();
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  const title = entry.getByRole("textbox", { name: "Titel des Eintrags" });
  await expect(title).toBeFocused({ timeout: 15000 });
  await title.evaluate((el) => el.setAttribute("data-same", ""));
  // Both reloads have come and gone: still the same field, with the focus.
  await expect.poll(() => boots, { timeout: 15000 }).toBeGreaterThan(1);
  await expect.poll(() => pages, { timeout: 15000 }).toBeGreaterThan(0);
  await wait(2500);
  await expect(title).toBeFocused();
  await expect(title).toHaveAttribute("data-same", "");
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.keyboard.type("Einkauf");
  await page.keyboard.press("Escape");
  await expect(entry).toBeHidden();
  await expect.poll(async () => (await rows()).map((r) => r.cells.title), { timeout: 10000 }).toEqual(["Einkauf"]);
});

test("Enter saves a number cell of the table", async ({ page }, info) => {
  const { db, command, rows } = await setup(page, `Zahl ${info.project.name}`);
  await command({ action: "row.create", pageId: db.id, cells: { title: "Äpfel" } });
  await page.goto(`/#page=${db.id}`);
  const row = page.locator(".data-table tbody tr[data-row-id]").first();
  await expect(row).toBeVisible();

  await row.locator("td").nth(2).click();
  const amount = row.getByRole("textbox", { name: "Menge" });
  await amount.click();
  await page.keyboard.type("7");
  await page.keyboard.press("Enter");
  await expect(amount).toBeHidden();
  await expect.poll(async () => (await rows())[0].cells.amount, { timeout: 10000 }).toBe(7);
  await expect(row.locator("td").nth(2)).toHaveText("7");
});

test("a double-click on an empty multi-select cell ticks nothing", async ({ page }, info) => {
  // On phones the sticky title column covers the start of the cell, where
  // the options open; a double-click is a pointer gesture of wide screens.
  test.skip(info.project.name === "mobile", "Double-clicks on table cells are tested on wide screens.");
  const { db, command, rows } = await setup(page, `Auswahl ${info.project.name}`);
  await command({ action: "row.create", pageId: db.id, cells: { title: "Birnen" } });
  await page.goto(`/#page=${db.id}`);
  const row = page.locator(".data-table tbody tr[data-row-id]").first();
  await expect(row).toBeVisible();

  // The first click opens the option search in the cell, under the pointer (#423).
  const cell = row.locator("td").nth(3);
  await cell.dblclick({ position: { x: 16, y: 12 } });
  await expect(page.getByRole("combobox", { name: /^Etiketten: Option suchen/ })).toBeFocused();
  const options = page.getByRole("listbox", { name: "Optionen von Etiketten" }).getByRole("option");
  await expect(options).toHaveText(["Rot", "Grün"]);
  await page.waitForTimeout(500);
  expect((await rows())[0].cells.tags ?? []).toEqual([]);

  // A click of its own still picks an option.
  await options.filter({ hasText: "Rot" }).click();
  await expect.poll(async () => (await rows())[0].cells.tags, { timeout: 10000 }).toEqual(["Rot"]);
});
