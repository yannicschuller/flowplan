import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { movesWithArrows } from "./bar-keys";

// Flowplan's own spreadsheet editor (components/office/sheet-editor.tsx),
// without an office server: a workbook made in the folder, typed into, there
// again after a reload, and seen by a second person who has it open.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function goTo(page: Page, cell: string) {
  const name = page.getByRole("textbox", { name: "Zelle, zu der es geht" });
  await name.fill(cell);
  await name.press("Enter");
  await expect(name).not.toBeFocused();
}
const content = (page: Page) => page.locator(".sheet-grid .ic-formula-bar-editor-wrapper textarea");
async function write(page: Page, cell: string, text: string) {
  await goTo(page, cell);
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
}
async function reads(page: Page, cell: string, text: string) {
  await expect(async () => {
    await goTo(page, cell);
    await expect(content(page)).toHaveValue(text, { timeout: 1_000 });
  }).toPass({ timeout: 20_000 });
}
const ready = (page: Page) => expect(page.locator(".office-screen[data-shown] .sheet-grid canvas")).toBeVisible({ timeout: 30_000 });
const saved = (page: Page) => expect(page.locator(".office-state")).toHaveAttribute("data-state", "saved", { timeout: 30_000 });

// A new workbook in a folder of its own.
async function workbook(page: Page, project: string) {
  page.context().setDefaultTimeout(15_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  await command({ action: "admin.settings", settings: { officeServerUrl: "" } });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "folder", title: `Tabellen ${project}${Date.now()}` });
  const made = await page.request.post("/api/office/new", { headers: { origin }, data: { pageId: id, kind: "sheet", name: "Kosten" } });
  expect(made.ok(), await made.text()).toBe(true);
  const file = (await made.json()) as { id: string };
  return { file, boot, command, end: () => command({ action: "page.delete", pageId: id }) };
}

test("a workbook is made, written, saved and shared with a second person", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const { file, end } = await workbook(page, info.project.name);
  await page.goto(`/#office/${file.id}`);
  await ready(page);
  await write(page, "A1", "1,5");
  await write(page, "A2", "2,5");
  await write(page, "A3", "=SUMME(A1:A2)");
  await reads(page, "A3", "=SUMME(A1:A2)");
  // One place per row to change its height (sheet/handles.ts).
  const places = await page.locator(".sheet-grid .row-resize-handle").evaluateAll((all) => all.map((el) => (el as HTMLElement).style.top));
  expect(places.length).toBeGreaterThan(8);
  expect(new Set(places).size).toBe(places.length);
  // The frame of a cell is as wide and high as the cell (and lies on its
  // lines), also after the selection has moved.
  await goTo(page, "B2");
  await expect(async () => {
    const frame = (await page.locator(".sheet-grid .ic-worksheet-cell-outline").boundingBox())!,
      head = (await page.locator(".sheet-grid .column-header", { hasText: /^B$/ }).boundingBox())!;
    expect(Math.abs(frame.x - head.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(frame.x + frame.width - head.x - head.width)).toBeLessThanOrEqual(2);
  }).toPass({ timeout: 5_000 });
  await saved(page);
  await page.reload();
  await ready(page);
  await reads(page, "A1", "1,5");

  // Somebody else, in a browser of their own.
  const context = await browser.newContext({ baseURL: origin, locale: "de-DE", viewport: page.viewportSize() });
  await context.request.post("/api/auth/demo", { headers: { origin } });
  const other = await context.newPage();
  await other.goto(`/#office/${file.id}`);
  await ready(other);
  await reads(other, "A3", "=SUMME(A1:A2)");
  await write(other, "B1", "Hallo");
  await reads(page, "B1", "Hallo");
  // A menu stays open while somebody else writes and the grid draws itself.
  await page.getByRole("button", { name: "Funktionen", exact: true }).click();
  const menu = page.getByRole("menu", { name: "Funktionen" });
  await expect(menu).toBeVisible();
  expect(await menu.evaluate((el) => getComputedStyle(el.closest(".dropdown")!).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  await write(other, "C1", "Welt");
  await saved(other);
  await page.waitForTimeout(500);
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await reads(page, "C1", "Welt");
  // A row above: what the others wrote moves along.
  await goTo(other, "A1");
  await other.getByRole("button", { name: "Zeilen und Spalten" }).click();
  await other.getByRole("menuitem", { name: "Zeile darüber einfügen" }).click();
  await reads(page, "A4", "=SUMME(A2:A3)");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await saved(page);
  await context.close();
  await end();
});

const tools = (page: Page) => page.getByRole("toolbar", { name: "Werkzeuge der Tabelle" });
// The menu of data tools; on phones the toolbar scrolls to it.
async function data(page: Page, item: RegExp) {
  await tools(page).getByRole("button", { name: "Daten", exact: true }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

test("the path above a workbook names its folder and the page above it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A phone folds the path to its last part.");
  const { boot, command, file, end } = await workbook(page, info.project.name);
  const above = `Haushalt ${Date.now()}`;
  const { id: parent } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "document", title: above });
  const { id: folder } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: parent, kind: "folder", title: "Belege" });
  const made = await page.request.post("/api/office/new", { headers: { origin }, data: { pageId: folder, kind: "sheet", name: "Kosten" } });
  await page.goto(`/#office/${((await made.json()) as typeof file).id}`);
  await ready(page);
  await expect(page.getByRole("navigation", { name: "Pfad" }).getByRole("link")).toHaveText([above, "Belege"]);
  await end();
  await command({ action: "page.delete", pageId: parent });
});

test("text from an input method goes into a cell that is only selected", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "a finger opens the cell first");
  const { file, end } = await workbook(page, info.project.name);
  await page.goto(`/#office/${file.id}`);
  await ready(page);
  await goTo(page, "B2");
  await page.keyboard.insertText("Übung");
  await page.keyboard.press("Enter");
  // Keys go on as before, from the cell below.
  await page.keyboard.type("abc");
  await page.keyboard.press("Enter");
  await reads(page, "B2", "Übung");
  await reads(page, "B3", "abc");
  await saved(page);
  await end();
});

test("conditional formatting: a rule is made, changed, undone and there after a reload", async ({ page }, info) => {
  test.setTimeout(90_000);
  const { file, end } = await workbook(page, info.project.name);
  await page.goto(`/#office/${file.id}`);
  await ready(page);
  await write(page, "A1", "5");
  await write(page, "A2", "50");
  await goTo(page, "A1:A2");
  await data(page, /^Bedingte Formatierung/);
  await page.getByRole("button", { name: "Neue Regel" }).click();
  await expect(page.getByRole("textbox", { name: "Zellbereich", exact: true })).toHaveValue("A1:A2");
  // The two colours stay side by side.
  const colours = await page.locator(".sheet-letters .sheet-color").evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top));
  expect(colours).toEqual([colours[0], colours[0]]);
  // Without a value it says so and stays.
  await page.getByRole("button", { name: "Regel speichern" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Hier fehlt noch ein Wert." })).toBeVisible();
  await page.getByRole("textbox", { name: "Wert", exact: true }).fill("10");
  await page.getByRole("button", { name: "Regel speichern" }).click();
  await page.getByRole("button", { name: /^Größer als 10 / }).click();
  await page.getByRole("combobox", { name: "Regel", exact: true }).selectOption("formula");
  await page.getByRole("textbox", { name: "Formel", exact: true }).fill("=UND(A1>1;A1<20)");
  await page.getByRole("button", { name: "Regel speichern" }).click();
  const rule = page.getByRole("button", { name: /^=UND\(A1>1;A1<20\)/ });
  await expect(rule).toBeVisible();
  await tools(page).getByRole("button", { name: /^Rückgängig/ }).click();
  await expect(page.getByRole("button", { name: /^Größer als 10 / })).toBeVisible();
  await tools(page).getByRole("button", { name: /^Wiederholen/ }).click();
  await expect(rule).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await saved(page);
  await page.reload();
  await ready(page);
  await data(page, /^Bedingte Formatierung/);
  await expect(rule).toBeVisible();
  await page.getByRole("button", { name: /^Regel löschen: =UND/ }).click();
  await expect(page.getByText("In diesem Blatt gibt es noch keine.")).toBeVisible();
  await saved(page);
  await end();
});

test("a sheet's tab opens its actions from the keyboard and takes the focus back", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Keys on the desktop layout");
  const { file, end } = await workbook(page, info.project.name);
  await page.goto(`/#office/${file.id}`);
  await ready(page);
  const tab = page.getByRole("tablist", { name: "Blätter" }).getByRole("tab", { selected: true });
  await expect(tab).toHaveAttribute("aria-haspopup", "menu");
  const menu = page.getByRole("menu", { name: /^Aktionen für / });
  for (const keys of ["Alt+ArrowDown", "Shift+F10"]) {
    await tab.focus();
    await page.keyboard.press(keys);
    await expect(menu).toBeVisible();
    await expect(menu).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitem", { name: "Umbenennen" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(tab).toBeFocused();
  }
  await end();
});

test("sorting keeps the heading and moves whole rows, search finds and replaces", async ({ page }, info) => {
  test.setTimeout(90_000);
  const { file, end } = await workbook(page, info.project.name);
  await page.goto(`/#office/${file.id}`);
  await ready(page);
  for (const [cell, text] of [["A1", "Name"], ["B1", "Menge"], ["A2", "Birne"], ["B2", "3"], ["A3", "Apfel"], ["B3", "1"]]) await write(page, cell, text);
  await goTo(page, "B2");
  await tools(page).getByRole("button", { name: "Daten", exact: true }).click();
  await expect(page.getByText("A1:B3 nach Spalte B")).toBeVisible();
  await expect(page.getByRole("menuitemcheckbox", { name: "Erste Zeile ist Überschrift" })).toBeChecked();
  await page.getByRole("menuitem", { name: "Aufsteigend sortieren" }).click();
  await reads(page, "A2", "Apfel");
  await reads(page, "B3", "3");
  await reads(page, "A1", "Name");
  await page.keyboard.press("ControlOrMeta+f");
  const search = page.getByRole("search").filter({ has: page.getByRole("textbox", { name: "In der Tabelle suchen" }) });
  const field = search.getByRole("textbox", { name: "In der Tabelle suchen" });
  await expect(field).toBeFocused();
  await field.fill("birne");
  await expect(search.getByRole("status")).toHaveText("1");
  await field.press("Enter");
  await expect(search.getByRole("status")).toHaveText("1 von 1");
  await expect(page.getByRole("textbox", { name: "Zelle, zu der es geht" })).toHaveValue("A3");
  await search.getByRole("button", { name: "Groß- und Kleinschreibung beachten" }).click();
  await expect(search.getByRole("status")).toHaveText("Nichts gefunden");
  await search.getByRole("button", { name: "Groß- und Kleinschreibung beachten" }).click();
  await search.getByRole("button", { name: "Ersetzen", exact: true }).click();
  await search.getByRole("textbox", { name: "Ersetzen durch" }).fill("Kirsche");
  await search.getByRole("button", { name: "Alle ersetzen" }).click();
  await expect(search.getByRole("status")).toHaveText("1 ersetzt");
  await reads(page, "A3", "Kirsche");
  await tools(page).getByRole("button", { name: /^Rückgängig/ }).click();
  await reads(page, "A3", "Birne");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await field.press("Escape");
  await expect(search).toHaveCount(0);
  await saved(page);
  await end();
});

test("a dropdown list is made, chosen from with the keyboard and refuses other values", async ({ page }, info) => {
  test.setTimeout(90_000);
  const { file, end } = await workbook(page, info.project.name);
  await page.goto(`/#office/${file.id}`);
  await ready(page);
  await goTo(page, "B1:B3");
  await data(page, /^Auswahlliste/);
  const panel = page.getByRole("complementary", { name: "Auswahlliste" });
  await expect(panel.getByRole("textbox", { name: "Zellbereich", exact: true })).toHaveValue("B1:B3");
  await panel.getByRole("textbox", { name: "Werte", exact: true }).fill("offen\ngeprüft");
  await panel.getByRole("button", { name: "Liste speichern" }).click();
  await expect(panel).toHaveCount(0);
  await goTo(page, "B2");
  await page.getByRole("button", { name: "Liste öffnen" }).click();
  await page.getByRole("menuitemradio", { name: "geprüft" }).click();
  await reads(page, "B2", "geprüft");
  // The entry in the cell is the checked one.
  await goTo(page, "B2");
  await page.getByRole("button", { name: "Liste öffnen" }).click();
  await expect(page.getByRole("menuitemradio", { name: "geprüft" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("menuitemradio", { checked: true })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitemradio")).toHaveCount(0);
  await goTo(page, "B3");
  await page.keyboard.press("Alt+ArrowDown");
  const menu = page.getByRole("menu", { name: "Liste öffnen" });
  await expect(menu).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await expect(async () => expect(await content(page).inputValue()).not.toBe("")).toPass({ timeout: 5_000 });
  await write(page, "B1", "vielleicht");
  await expect(page.getByText("Diese Zelle nimmt nur Werte aus ihrer Liste.")).toBeVisible();
  await reads(page, "B1", "");
  await write(page, "B1", "OFFEN");
  await reads(page, "B1", "offen");
  await goTo(page, "C1");
  await expect(page.getByRole("button", { name: "Liste öffnen" })).toHaveCount(0);
  await saved(page);
  await page.reload();
  await ready(page);
  await goTo(page, "B1");
  await expect(page.getByRole("button", { name: "Liste öffnen" })).toBeVisible();
  await end();
});

test("a Flowplan database is written into the sheet from the chosen cell on", async ({ page }, info) => {
  test.setTimeout(90_000);
  const { file, boot, command, end } = await workbook(page, info.project.name);
  const title = `Rechnungen ${info.project.name}${Date.now()}`;
  const db = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, title, kind: "database", databaseKind: "empty" })) as { id: string };
  const { database } = await (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "price", name: "Preis", type: "number", format: "eur" },
      { id: "due", name: "Fällig", type: "date", format: "eu" },
    ],
    views: [{ id: "table", name: "Offene", type: "table", filters: [], sorts: [{ field: "price", direction: "desc" }] }],
  });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Miete", price: 900, due: "2026-11-03" } });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Strom", price: 1200.5, due: "2026-11-04" } });
  await page.goto(`/#office/${file.id}`);
  await ready(page);
  await goTo(page, "B2");
  await data(page, /^Flowplan-Datenbank einfügen/);
  const panel = page.getByRole("complementary", { name: "Flowplan-Datenbank einfügen" });
  await panel.getByRole("combobox", { name: "Datenbank" }).selectOption(db.id);
  await expect(panel.getByRole("combobox", { name: "Ansicht" })).toHaveValue("table");
  await panel.getByRole("button", { name: "Einfügen", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await reads(page, "B2", "Name");
  await reads(page, "B3", "Strom");
  await reads(page, "C3", "1200,5");
  await reads(page, "D4", "03.11.2026");
  await page.getByRole("button", { name: /^Rückgängig/ }).first().click();
  await reads(page, "B3", "");
  await command({ action: "page.delete", pageId: db.id });
  await end();
});

test("a chart is made from cells, changed in its panel, moved with the keys and there after a reload", async ({ page }, info) => {
  test.setTimeout(120_000);
  const { file, end } = await workbook(page, info.project.name);
  await page.goto(`/#office/${file.id}`);
  await ready(page);
  for (const [cell, text] of [["A1", "Monat"], ["B1", "Nord"], ["C1", "Süd"], ["A2", "Januar"], ["B2", "10"], ["C2", "20"], ["A3", "Februar"], ["B3", "15"], ["C3", "12"]]) await write(page, cell, text);
  await goTo(page, "B2");
  await data(page, /^Diagramm einfügen/);
  // Named for people who do not see it: its kind and what it shows.
  await expect(page.getByRole("group", { name: "Säulendiagramm: Nord, Süd" })).toBeVisible();
  const panel = page.getByRole("complementary", { name: "Diagramm" });
  await expect(panel.getByRole("textbox", { name: "Zellbereich" })).toHaveValue("A1:C3");
  await panel.getByRole("combobox", { name: "Art" }).selectOption({ label: "Liniendiagramm" });
  const title = panel.getByRole("textbox", { name: "Titel", exact: true });
  await title.fill("Umsatz");
  await title.press("Enter");
  await panel.getByRole("button", { name: "Fertig" }).click();
  const chart = page.getByRole("group", { name: "Liniendiagramm: Umsatz. Nord, Süd" });
  await expect(chart).toBeFocused();
  // Moved with the keys, and back.
  const left = () => chart.evaluate((el) => (el as HTMLElement).style.left);
  const before = await left();
  await page.keyboard.press("ArrowRight");
  await expect.poll(left).not.toBe(before);
  await page.keyboard.press("Control+z");
  await expect.poll(left).toBe(before);
  // Its axis follows the cells.
  await expect(chart.locator("svg").first()).not.toContainText("400");
  await write(page, "B2", "400");
  await expect(chart.locator("svg").first()).toContainText("400");
  await saved(page);
  await page.reload();
  await ready(page);
  await expect(chart).toBeVisible();
  await chart.click({ position: { x: 30, y: 30 } });
  await page.keyboard.press("Delete");
  await expect(chart).toHaveCount(0);
  await saved(page);
  await end();
});

test("a workbook downloads as CSV, OpenDocument and pages for a PDF", async ({ page }, info) => {
  test.setTimeout(120_000);
  page.context().setDefaultTimeout(15_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "folder", title: `Export ${info.project.name}${Date.now()}` });
  const made = await page.request.post("/api/office/new", { headers: { origin }, data: { pageId: id, kind: "sheet", name: "Kosten" } });
  expect(made.ok(), await made.text()).toBe(true);
  // Nothing goes to a printer.
  await page.addInitScript(() => {
    window.print = () => {};
  });
  await page.goto(`/#office/${((await made.json()) as { id: string }).id}`);
  await ready(page);
  const pick = async (item: RegExp) => {
    await page.getByRole("button", { name: "Herunterladen" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  const file = async (item: RegExp) => {
    const download = page.waitForEvent("download", { timeout: 30_000 });
    await pick(item);
    const got = await download;
    return { name: got.suggestedFilename(), data: readFileSync((await got.path())!) };
  };

  await write(page, "A1", "Holz; Nägel");
  await write(page, "B1", "1234,5");
  await write(page, "B2", "=B1*2");
  await reads(page, "B2", "=B1*2");
  const csv = await file(/^CSV/);
  expect(csv.name).toBe("Kosten.csv");
  expect(csv.data.toString()).toBe('\ufeff"Holz; Nägel";1234,5\r\n;2469\r\n');
  const ods = await file(/^OpenDocument/);
  expect(ods.name).toBe("Kosten.ods");
  expect(ods.data.toString("latin1")).toContain("application/vnd.oasis.opendocument.spreadsheet");
  await pick(/^PDF/);
  const sheet = page.frameLocator("iframe.print-frame").locator(".book-sheet");
  await expect(sheet).toHaveCount(1, { timeout: 30_000 });
  await expect(sheet.locator("td")).toHaveText(["Holz; Nägel", "1234,5", "", "2469"]);
  await command({ action: "page.delete", pageId: id });
});

test("a cell still being written survives a reload, and a new version from outside takes nothing away", async ({ page }, info) => {
  test.setTimeout(90_000);
  const { file, end } = await workbook(page, info.project.name);
  const blank = await (await page.request.get(`/api/files/${file.id}`)).body();
  await page.goto(`/#office/${file.id}`);
  await ready(page);
  await write(page, "A1", "eins");
  await saved(page);
  // No Enter: the reload asks (accepted here), and the text is kept.
  await goTo(page, "A2");
  await page.keyboard.type("angefangen");
  await page.reload();
  await ready(page);
  await reads(page, "A2", "angefangen");
  await saved(page);
  // Somebody uploads another version while the next cell is being written.
  await goTo(page, "A3");
  await page.keyboard.type("noch dabei");
  const upload = await page.request.post("/api/upload", {
    headers: { origin },
    multipart: { purpose: "version", fileId: file.id, file: { name: "Kosten.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: blank } },
  });
  expect(upload.ok(), await upload.text()).toBe(true);
  const note = page.locator(".office-note[role=alert]");
  await expect(note).toContainText("Deine steht jetzt unter ihren Versionen", { timeout: 15_000 });
  const { versions } = await (await page.request.get(`/api/files/${file.id}/versions`)).json();
  expect(versions[0].size).toBe(blank.length);
  expect(versions[1].size).not.toBe(blank.length);
  await note.getByRole("button", { name: "Neu öffnen" }).click();
  await ready(page);
  await expect(page.locator(".office-mode")).toHaveCount(0);
  await write(page, "A1", "weiter");
  await saved(page);
  await end();
});

test("the grid is no trap: Escape, then Tab leaves it; a screen reader hears the cell", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a keyboard");
  test.setTimeout(90_000);
  const { file, end } = await workbook(page, info.project.name);
  await page.goto(`/#office/${file.id}`);
  await ready(page);
  await write(page, "A1", "12,5");
  const name = page.getByRole("textbox", { name: "Zelle, zu der es geht" }),
    spoken = page.locator(".sheet-body > p[aria-live=polite]");
  await goTo(page, "A1");
  await expect(spoken).toHaveText("A1: 12,5");
  // Tab alone goes to the next cell.
  await page.keyboard.press("Tab");
  await expect(name).toHaveValue("B1");
  await expect(spoken).toHaveText("B1: leer");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(spoken).toHaveText("B1:B2");
  const inside = () => page.evaluate(() => !!document.activeElement?.closest(".sheet-grid"));
  expect(await inside()).toBe(true);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  expect(await inside()).toBe(false);
  await goTo(page, "B1");
  // Another key in between: Tab belongs to the cells again.
  await page.keyboard.press("Escape");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Tab");
  await expect(name).toHaveValue("C2");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+Tab");
  await expect(name).toBeFocused();
  await end();
});

test("the tools are one Tab stop with arrow keys, and so are the colours in their menu", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a keyboard");
  const { file, end } = await workbook(page, info.project.name);
  await page.goto(`/#office/${file.id}`);
  await ready(page);
  await write(page, "A1", "laut");
  await goTo(page, "A1");
  await movesWithArrows(tools(page), /^Fett/, /^Kursiv/);
  // A tool used with the mouse: the keys go on in the cells.
  await tools(page).getByRole("button", { name: /^Fett/ }).click();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByRole("textbox", { name: "Zelle, zu der es geht" })).toHaveValue("A2");
  await tools(page).getByRole("button", { name: "Füllfarbe", exact: true }).focus();
  await page.keyboard.press("Enter");
  const colours = page.getByRole("menu", { name: "Füllfarbe" }).getByRole("group", { name: "Farben" }).getByRole("menuitemradio");
  await page.keyboard.press("ArrowDown");
  await expect(colours.first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect(colours.nth(11)).toBeFocused();
  await page.keyboard.press("Escape");
  await end();
});

test("on a phone Data and Find and replace are in view beside the scrolling tools", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { file, end } = await workbook(page, info.project.name);
  await page.goto(`/#office/${file.id}`);
  await ready(page);
  await expect(tools(page).getByRole("button", { name: "Daten", exact: true })).toBeInViewport({ ratio: 1 });
  const find = tools(page).getByRole("button", { name: /^Suchen und ersetzen/ });
  await expect(find).toBeInViewport({ ratio: 1 });
  expect((await find.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await end();
});
