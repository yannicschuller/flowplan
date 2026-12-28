import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";

// #796: a table column's header has a menu – right click, Shift+F10 / the
// context menu key, by touch a long press (held, let go where it was):
// "Eigenschaft bearbeiten", sorting, "Spalte ausblenden" (not for the
// title), "Breite an Inhalt anpassen" and "Alle Spalten anpassen", saved in
// the view like the toolbar and the view settings. A double-click on the
// resize handle fits that column. A plain click still edits the property.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LONG = "Ein ziemlich langer Text, der nicht in eine schmale Spalte passt";

async function setup(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "short", name: "Kurz", type: "text" },
      { id: "long", name: "Lang", type: "text" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Beta", short: "ab", long: LONG } });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Alpha", short: "x", long: "kurz" } });
  const view = async () => z.looseObject({ sorts: z.array(z.looseObject({ field: z.string(), direction: z.string() })), hiddenFields: z.array(z.string()).optional(), columnWidths: z.record(z.string(), z.number()).optional(), filterGroup: z.looseObject({ rules: z.array(z.looseObject({ field: z.string(), op: z.string() })) }).optional() }).parse((await read()).database.views[0]);
  return { db, view, command };
}

const header = (page: Page, id: string) => page.locator(`.data-table thead th[data-field-id="${id}"]`);
const width = (page: Page, id: string) => header(page, id).evaluate((th) => Math.round(th.getBoundingClientRect().width));
const titles = (page: Page) => page.locator(".data-table tbody .row-title-text").allTextContents();

test("right click on a column header: edit, sort, hide, fit; Shift+F10; double-click on the edge fits", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "right click and keys");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { db, view, command } = await setup(page, `Spaltenmenü ${Date.now()}`);
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".data-table tbody tr")).toHaveCount(2, { timeout: 30_000 });
  expect(await titles(page)).toEqual(["Beta", "Alpha"]);

  // The menu of an ordinary column: every entry, as a keyboard menu.
  await header(page, "short").click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Spalte „Kurz“" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Eigenschaft bearbeiten",
    "Typ ändern",
    "Filtern",
    "Sortieren",
    "Gruppieren",
    "Berechnen",
    "Spalte fixieren",
    "Spalte ausblenden",
    "Breite an Inhalt anpassen",
    "Alle Spalten anpassen",
    "Links einfügen",
    "Rechts einfügen",
    "Eigenschaft duplizieren",
    "Eigenschaft löschen",
  ]);
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Typ ändern" })).toBeFocused();
  await page.screenshot({ path: `test-results/796-header-menu-${info.project.name}.png` });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // The title: no "hide".
  await header(page, "title").click({ button: "right" });
  const titleMenu = page.getByRole("menu", { name: "Spalte „Name“" });
  await expect(titleMenu.getByRole("menuitem", { name: "Sortieren" })).toBeVisible();
  await expect(titleMenu.getByRole("menuitem", { name: "Spalte ausblenden" })).toHaveCount(0);
  await expect(titleMenu.getByRole("menuitem", { name: "Eigenschaft löschen" })).toHaveCount(0);
  await titleMenu.getByRole("menuitem", { name: "Sortieren" }).click();
  await page.getByRole("menuitemradio", { name: "Aufsteigend", exact: true }).click();
  await expect.poll(async () => (await view()).sorts).toEqual([{ field: "title", direction: "asc" }]);
  await expect.poll(() => titles(page)).toEqual(["Alpha", "Beta"]);
  // Descending from the keyboard: Shift+F10 on the focused header.
  await header(page, "title").locator("button").first().focus();
  await page.keyboard.press("Shift+F10");
  await page.getByRole("menu", { name: "Spalte „Name“" }).getByRole("menuitem", { name: "Sortieren" }).click();
  await page.getByRole("menuitemradio", { name: "Absteigend", exact: true }).click();
  await expect.poll(async () => (await view()).sorts).toEqual([{ field: "title", direction: "desc" }]);
  await expect.poll(() => titles(page)).toEqual(["Beta", "Alpha"]);

  // Fit to content: the short column narrower than its 180 px, the long one wider.
  expect(await width(page, "short")).toBe(180);
  await header(page, "short").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Breite an Inhalt anpassen" }).click();
  await expect.poll(async () => (await view()).columnWidths?.short ?? 0).toBeGreaterThan(0);
  const short = (await view()).columnWidths!.short;
  expect(short).toBeGreaterThanOrEqual(80);
  expect(short).toBeLessThan(140);
  await expect.poll(() => width(page, "short")).toBe(short);
  // The long one by a double-click on its edge.
  const edge = header(page, "long").locator(".column-resizer");
  await edge.dblclick();
  await expect.poll(async () => (await view()).columnWidths?.long ?? 0).toBeGreaterThan(300);
  const long = (await view()).columnWidths!.long;
  expect(long).toBeLessThanOrEqual(800);
  // Nothing of the long text is cut off now.
  const clipped = await page.locator(".data-table tbody tr", { hasText: "Beta" }).locator("td").nth(2).evaluate((td) => {
    const range = document.createRange();
    range.selectNodeContents(td);
    return range.getBoundingClientRect().right > td.getBoundingClientRect().right;
  });
  expect(clipped).toBe(false);
  // "Fit all" leaves both as they are and fits the title too.
  await header(page, "long").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Alle Spalten anpassen" }).click();
  await expect.poll(async () => Object.keys((await view()).columnWidths || {}).sort()).toEqual(["long", "short", "title"]);
  expect((await view()).columnWidths!.short).toBe(short);
  expect((await view()).columnWidths!.long).toBe(long);

  // Hide: gone from the table, in the view's hidden properties.
  await header(page, "short").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Spalte ausblenden" }).click();
  await expect(header(page, "short")).toHaveCount(0);
  await expect.poll(async () => (await view()).hiddenFields).toEqual(["short"]);

  // A plain click opens the same menu; "Eigenschaft bearbeiten" opens the property.
  await header(page, "long").locator("button").first().click();
  await page.getByRole("menuitem", { name: "Eigenschaft bearbeiten", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Eigenschaft bearbeiten" })).toBeVisible();
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
  await page.goto("/#home");
  await command({ action: "page.delete", pageId: db.id });
});

// A finger held on the screen, then let go (Input.dispatchTouchEvent).
// #1793: the filters open with a condition on the column; only a condition
// with a value is saved.
test("add filter from a column header: the column is chosen, the value has the focus", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "right click");
  const { db, view, command } = await setup(page, `Spaltenfilter ${Date.now()}`);
  const conditions = async () => (await view()).filterGroup?.rules ?? [];
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".data-table tbody tr")).toHaveCount(2, { timeout: 30_000 });
  const open = async () => {
    await header(page, "short").click({ button: "right" });
    await page.getByRole("menu", { name: "Spalte „Kurz“" }).getByRole("menuitem", { name: "Filtern" }).click();
    // K-Note: the filter row with the condition's own panel open.
    const panel = page.getByRole("dialog", { name: /^Filter: / });
    await expect(panel.getByLabel("Filter-Eigenschaft")).toHaveValue("short");
    await expect(panel.getByRole("textbox", { name: "Filterwert" })).toBeFocused();
    return panel;
  };
  // Closed without a value: nothing is kept.
  const panel = await open();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  const before = (await page.request.get(`/api/pages/${db.id}`).then((r) => r.json())).database.version;
  await open();
  await page.keyboard.type("ab");
  await expect(page.locator(".data-table tbody tr")).toHaveCount(1);
  await expect.poll(conditions).toMatchObject([{ field: "short", op: "contains", value: "ab" }]);
  expect(before).toBeLessThan((await page.request.get(`/api/pages/${db.id}`).then((r) => r.json())).database.version);
  await page.keyboard.press("Escape");
  // Again on the same column: its condition opens; the filter icon adds none.
  await expect((await open()).getByRole("textbox", { name: "Filterwert" })).toHaveValue("ab");
  await page.keyboard.press("Escape");
  await expect.poll(conditions).toHaveLength(1);
  const chips = page.getByRole("group", { name: "Aktive Filter" }).getByRole("button", { name: /^Kurz enthält/ });
  await expect(chips).toHaveCount(1);
  // K-Note: the icon opens the list for another filter, the row stays.
  await page.getByRole("button", { name: /^Filtern/ }).click();
  await expect(page.getByRole("dialog", { name: "Filter hinzufügen" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(chips).toHaveCount(1);
  await expect.poll(conditions).toHaveLength(1);
  await page.goto("/#home");
  await command({ action: "page.delete", pageId: db.id });
});

async function longPress(page: Page, x: number, y: number) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await page.waitForTimeout(700);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

test("a long press on a column header opens its menu on touch screens", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "touch emulation runs in the mobile project");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { db, view, command } = await setup(page, `Spaltenmenü ${Date.now()}`);
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".data-table tbody tr")).toHaveCount(2, { timeout: 30_000 });
  const box = (await header(page, "short").boundingBox())!;
  await longPress(page, box.x + box.width / 2, box.y + box.height / 2);
  const menu = page.getByRole("menu", { name: "Spalte „Kurz“" });
  await expect(menu).toBeVisible();
  // The tap that ended the press did not open the property.
  await expect(page.getByRole("dialog", { name: "Eigenschaft bearbeiten" })).toHaveCount(0);
  await page.screenshot({ path: `test-results/796-header-menu-${info.project.name}.png` });
  await menu.getByRole("menuitem", { name: "Sortieren" }).tap();
  await page.getByRole("menuitemradio", { name: "Absteigend", exact: true }).tap();
  await expect.poll(async () => (await view()).sorts).toEqual([{ field: "short", direction: "desc" }]);
  // "Filter" opens the sheet with the column chosen (#1793).
  const again = (await header(page, "short").boundingBox())!;
  await longPress(page, again.x + again.width / 2, again.y + again.height / 2);
  await page.getByRole("menu", { name: "Spalte „Kurz“" }).getByRole("menuitem", { name: "Filtern" }).tap();
  const sheet = page.getByRole("dialog", { name: "Filter" });
  await expect(sheet.getByLabel("Filter-Eigenschaft")).toHaveValue("short");
  await sheet.getByRole("button", { name: "Fertig" }).tap();
  await expect(sheet).toBeHidden();
  // A short tap opens the menu too; "Eigenschaft bearbeiten" opens the property.
  await header(page, "short").locator("button").first().tap();
  await page.getByRole("menuitem", { name: "Eigenschaft bearbeiten", exact: true }).tap();
  await expect(page.getByRole("dialog", { name: "Eigenschaft bearbeiten" })).toBeVisible();
  expect(errors).toEqual([]);
  await page.goto("/#home");
  await command({ action: "page.delete", pageId: db.id });
});
