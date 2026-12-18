import { parsedJson } from "../../modules/shared/json-value";
import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { ZipFile } from "yazl";

// Spreadsheets as databases (#779): a database's import takes an .xlsx and
// asks which sheet; the spreadsheet viewer's "Als Datenbank" makes a new
// database from the shown sheet next to the page and opens it.

const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const str = (ref: string, text: string) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
const num = (ref: string, value: number | string, style = 0) => `<c r="${ref}"${style ? ` s="${style}"` : ""}><v>${value}</v></c>`;
const row = (n: number, cells: string) => `<row r="${n}">${cells}</row>`;
async function workbook(sheets: Record<string, string>) {
  const names = Object.keys(sheets);
  const z = new ZipFile();
  const add = (name: string, xml: string) => z.addBuffer(Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>${xml}`), name);
  add("_rels/.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  add("xl/workbook.xml", `<workbook ${NS}><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`);
  add(
    "xl/_rels/workbook.xml.rels",
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rT" Type="${REL}/styles" Target="styles.xml"/></Relationships>`,
  );
  add("xl/styles.xml", `<styleSheet ${NS}><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`);
  Object.values(sheets).forEach((rows, i) => add(`xl/worksheets/sheet${i + 1}.xml`, `<worksheet ${NS}><sheetData>${rows}</sheetData></worksheet>`));
  z.end();
  const chunks: Buffer[] = [];
  for await (const chunk of z.outputStream) {
    if (!Buffer.isBuffer(chunk)) throw new Error("Expected binary ZIP data");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function signIn(page: Page) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  return { boot, command };
}
const dismissWelcome = async (page: Page) => {
  const welcome = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
  if (await welcome.waitFor({ timeout: 3000 }).then(() => true, () => false)) await page.keyboard.press("Escape");
};

test("an .xlsx into a database: the sheet asked for, its rows as records", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await signIn(page);
  const stamp = `${info.project.name} ${Date.now()}`;
  const database = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Ausgaben ${stamp}`, kind: "database", databaseKind: "empty" })).id;
  const schema = async () => (await (await page.request.get(`/api/pages/${database}`)).json()).database;
  const before = await schema();
  await command({
    action: "database.update",
    pageId: database,
    version: before.version,
    fields: [...before.fields, { id: "betrag", name: "Betrag", type: "number" }, { id: "datum", name: "Datum", type: "date" }],
    views: before.views,
  });
  const title = before.fields[0];
  const book = await workbook({
    Notizen: row(1, str("A1", "Nur Text")),
    Ausgaben:
      row(1, `${str("A1", title.name)}${str("B1", "Betrag")}${str("C1", "Datum")}${str("D1", "Unbekannt")}`) +
      row(2, `${str("A2", "Miete")}${num("B2", 950)}${num("C2", 46346, 1)}${str("D2", "x")}`) +
      row(3, `${str("A3", "Strom")}<c r="B3"><f>40+12.5</f><v>52.5</v></c>${num("C3", 46347, 1)}`),
  });

  await page.goto(`/#page=${database}`);
  await dismissWelcome(page);
  // The toolbar's Import is an entry of "Weitere Werkzeuge" on a desktop.
  const button = page.getByRole("button", { name: "Importieren", exact: true }).or(page.getByRole("button", { name: "Weitere Werkzeuge", exact: true }));
  await expect(button).toBeVisible({ timeout: 20_000 });
  await page.locator('input[type=file][accept*=".xlsx"]').setInputFiles({ name: "haushalt.xlsx", mimeType: XLSX, buffer: book });
  // Two sheets: which one, the first chosen.
  const picker = page.getByRole("dialog", { name: "Excel importieren" });
  await expect(picker).toBeVisible({ timeout: 15_000 });
  const sheets = picker.getByRole("group", { name: "Welches Tabellenblatt?" });
  await expect(sheets.getByRole("radio")).toHaveCount(2);
  await expect(sheets.getByRole("radio", { name: "Notizen" })).toBeChecked();
  await sheets.getByRole("radio", { name: "Ausgaben" }).check();
  await page.screenshot({ path: `test-results/sheet-database-picker-${info.project.name}.png` });
  await picker.getByRole("button", { name: "Importieren" }).click();
  await expect(picker).toBeHidden();
  // "Unbekannt" has no property: the mapping step (#779) proposes a new
  // checkbox ("x" reads as ticked) – skipped here.
  const mapping = page.getByRole("dialog", { name: "Spalten zuordnen" });
  await expect(mapping.getByLabel("Ziel der Spalte „Unbekannt“")).toHaveValue("new:checkbox", { timeout: 15_000 });
  await mapping.getByLabel("Ziel der Spalte „Unbekannt“").selectOption("skip");
  await mapping.getByRole("button", { name: "Importieren" }).click();
  await expect(mapping).toBeHidden();
  const rows = async () =>
    z.array(z.looseObject({ cells: z.record(z.string(), parsedJson.optional()) })).parse((await (await page.request.get(`/api/pages/${database}`)).json()).rows)
      .map((r) => [r.cells[title.id], r.cells.betrag, r.cells.datum])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  await expect.poll(rows).toEqual([
    ["Miete", 950, "2026-11-20"],
    ["Strom", 52.5, "2026-11-21"],
  ]);
  await expect(page.getByText("Strom").first()).toBeVisible();
  expect(errors).toEqual([]);
});

// Files dropped onto the document, as from the desktop.
async function drop(page: Page, files: { name: string; type: string; data: Buffer }[]) {
  await page
    .locator(".page-content .ProseMirror")
    .first()
    .evaluate((el, list) => {
      const data = new DataTransfer();
      for (const f of list) data.items.add(new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name, { type: f.type }));
      const box = el.getBoundingClientRect();
      const at = { clientX: box.left + 20, clientY: box.bottom - 10, bubbles: true, cancelable: true, dataTransfer: data };
      el.dispatchEvent(new DragEvent("dragover", at));
      el.dispatchEvent(new DragEvent("drop", at));
    }, files.map((f) => ({ ...f, data: f.data.toString("base64") })));
}

test("the viewer's Als Datenbank: the shown sheet as a new database next to the page, opened", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await signIn(page);
  const stamp = `${info.project.name} ${Date.now()}`;
  const folder = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Projekte ${stamp}`, kind: "document" })).id;
  const doc = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: folder, title: `Zahlen ${stamp}`, kind: "document" })).id;
  const book = await workbook({
    Januar: row(1, `${str("A1", "Region")}${str("B1", "Umsatz")}`) + row(2, `${str("A2", "Nord")}${num("B2", 1200)}`),
    Februar:
      row(1, `${str("A1", "Region")}${str("B1", "Umsatz")}${str("C1", "Datum")}`) +
      row(2, `${str("A2", "Ost")}${num("B2", 77)}${num("C2", 46346, 1)}`) +
      row(3, `${str("A3", "West")}<c r="B3"><f>77*2</f><v>154</v></c>${num("C3", 46347, 1)}`),
  });
  await page.goto(`/#page=${doc}`);
  await dismissWelcome(page);
  const text = page.locator(".page-content .ProseMirror").first();
  await expect(text).toBeVisible({ timeout: 20_000 });
  await text.click();
  await page.keyboard.type("Zahlen:");
  await page.keyboard.press("Enter");
  await drop(page, [{ name: "umsatz.xlsx", type: XLSX, data: book }]);
  const card = page.getByLabel("Dokumentinhalt", { exact: true }).getByRole("button", { name: "Vorschau von „umsatz.xlsx“ öffnen" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();
  const viewer = page.getByRole("dialog", { name: "umsatz.xlsx" });
  await expect(viewer.locator("table.sheet-grid")).toBeVisible({ timeout: 15_000 });
  await viewer.getByRole("tablist", { name: "Tabellenblätter" }).getByRole("tab", { name: "Februar" }).click();
  await expect(viewer.locator("tbody tr:not(.sheet-spacer)")).toHaveCount(2);
  const action = viewer.getByRole("button", { name: "Als Datenbank" });
  await expect(action).toBeVisible();
  await page.screenshot({ path: `test-results/sheet-database-viewer-${info.project.name}.png` });
  await action.click();
  await expect(viewer).toBeHidden({ timeout: 15_000 });
  // The new database opens.
  await expect.poll(() => new URL(page.url()).hash).not.toBe(`#page=${doc}`);
  const created = /page=([0-9a-f-]{36})/.exec(new URL(page.url()).hash)?.[1];
  expect(created).toBeTruthy();
  const data = await (await page.request.get(`/api/pages/${created}`)).json();
  expect(data.page.title).toBe("umsatz – Februar");
  expect(data.page.parent_id).toBe(folder);
  expect(z.array(z.looseObject({ name: z.string(), type: z.string() })).parse(data.database.fields).map((f) => [f.name, f.type])).toEqual([
    ["Region", "text"],
    ["Umsatz", "number"],
    ["Datum", "date"],
  ]);
  expect(z.array(z.looseObject({ cells: z.record(z.string(), parsedJson.optional()) })).parse(data.rows).map((r) => [r.cells.title, r.cells.f1, r.cells.f2]).sort()).toEqual([
    ["Ost", 77, "2026-11-20"],
    ["West", 154, "2026-11-21"],
  ]);
  await expect(page.getByText("West").first()).toBeVisible({ timeout: 15_000 });
  expect(errors).toEqual([]);
});
