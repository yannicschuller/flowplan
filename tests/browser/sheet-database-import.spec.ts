import { test, expect, type Page, type Route } from "@playwright/test";
import { ZipFile } from "yazl";

// Spreadsheets as databases, part two (#779): "Datei hochladen …" in "Neue
// Seite" with the kind "Datenbank" turns a .csv or .xlsx into a database
// that opens (a workbook with several sheets asks which one), and the
// import into an existing database lets the person map the columns – new
// properties for columns without one.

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
  for await (const chunk of z.outputStream) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

async function signIn(page: Page) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  return { boot, command };
}
const dismissWelcome = async (page: Page) => {
  const welcome = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
  await welcome.waitFor({ timeout: 3000 }).then(() => page.keyboard.press("Escape"), () => {});
};
const openedPage = (page: Page) => new URLSearchParams(new URL(page.url()).hash.slice(1)).get("page");
type Data = { page: { title: string; parent_id: string | null; space_id: string; kind: string }; database: { fields: { id: string; name: string; type: string }[] }; rows: { cells: Record<string, unknown> }[] };
const pageData = async (page: Page, id: string) => (await (await page.request.get(`/api/pages/${id}`)).json()) as Data;

test("Neue Seite, kind Datenbank, Datei hochladen: a workbook becomes a database that opens; the sheet asked for", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot } = await signIn(page);
  const stamp = `${info.project.name.replace(/\W/g, "")}${Date.now()}`;
  const book = await workbook({
    Notizen: row(1, str("A1", "Notiz")) + row(2, str("A2", "Nur Text")),
    Ausgaben:
      row(1, `${str("A1", "Posten")}${str("B1", "Betrag")}${str("C1", "Datum")}`) +
      row(2, `${str("A2", "Miete")}${num("B2", 950)}${num("C2", 46346, 1)}`) +
      row(3, `${str("A3", "Strom")}${num("B3", "52.5")}${num("C3", 46347, 1)}`),
  });
  await page.goto("/#home");
  await dismissWelcome(page);
  await page.goto("/#new");
  const dialog = page.getByRole("dialog", { name: "Neue Seite" });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  const hint = dialog.locator(".np-upload span");
  await expect(hint).toHaveText("Jede Datei wird eine eigene Seite.");
  await dialog.getByRole("radio", { name: "Datenbank", exact: true }).click();
  await expect(hint).toHaveText("CSV, Excel oder Numbers wird eine Datenbank, andere Dateien eine eigene Seite.");
  await page.screenshot({ path: `test-results/sheet-database-new-page-${info.project.name}.png` });
  const chooser = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "Datei hochladen …" }).click();
  await (await chooser).setFiles({ name: `Haushalt ${stamp}.xlsx`, mimeType: XLSX, buffer: book });
  // Two sheets: which one?
  const picker = page.getByRole("dialog", { name: `„Haushalt ${stamp}.xlsx“ als Datenbank` });
  const sheets = picker.getByRole("group", { name: "Welches Tabellenblatt?" });
  await expect(sheets.getByRole("radio")).toHaveCount(2, { timeout: 20_000 });
  await expect(sheets.getByRole("radio", { name: "Notizen" })).toBeChecked();
  await sheets.getByRole("radio", { name: "Ausgaben" }).check();
  await picker.getByRole("button", { name: "Datenbank erstellen" }).click();
  await expect(picker).toBeHidden({ timeout: 20_000 });
  // The new database opens, with the sheet's records.
  await expect.poll(async () => {
    const id = openedPage(page);
    return id ? (await pageData(page, id)).page.title : null;
  }, { timeout: 20_000 }).toBe(`Haushalt ${stamp} – Ausgaben`);
  const data = await pageData(page, openedPage(page)!);
  expect(data.page.kind).toBe("database");
  expect(data.page.parent_id).toBeNull();
  expect(data.page.space_id).toBe(boot.spaces[0].id);
  expect(data.database.fields.map((f) => [f.name, f.type])).toEqual([
    ["Posten", "text"],
    ["Betrag", "number"],
    ["Datum", "date"],
  ]);
  expect(data.rows.map((r) => [r.cells.title, r.cells.f1, r.cells.f2]).sort()).toEqual([
    ["Miete", 950, "2026-11-20"],
    ["Strom", 52.5, "2026-11-21"],
  ]);
  await expect(page.getByText("Strom").first()).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});

test("Neue Seite, kind Datenbank: a CSV becomes a database at once; other kinds keep making file pages", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page);
  const stamp = `${info.project.name.replace(/\W/g, "")}${Date.now()}`;
  await page.goto("/#home");
  await dismissWelcome(page);
  await page.goto("/#new");
  const dialog = page.getByRole("dialog", { name: "Neue Seite" });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("radio", { name: "Datenbank", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "Datei hochladen …" }).click();
  await (await chooser).setFiles({ name: `Städte ${stamp}.csv`, mimeType: "text/csv", buffer: Buffer.from("Stadt;Einwohner;Hauptstadt\nKöln;1084831;nein\nBerlin;3755251;ja\n") });
  await expect.poll(async () => {
    const id = openedPage(page);
    return id ? (await pageData(page, id)).page.title : null;
  }, { timeout: 20_000 }).toBe(`Städte ${stamp}`);
  const data = await pageData(page, openedPage(page)!);
  expect(data.database.fields.map((f) => f.type)).toEqual(["text", "number", "checkbox"]);
  await expect(page.getByText("Berlin").first()).toBeVisible({ timeout: 20_000 });

  // The kind Dokument: the CSV becomes a page with the file, as before (#569).
  await page.goto("/#new");
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("radio", { name: "Dokument", exact: true }).click();
  const second = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "Datei hochladen …" }).click();
  await (await second).setFiles({ name: `Liste ${stamp}.csv`, mimeType: "text/csv", buffer: Buffer.from("a,b\n1,2\n") });
  const panel = page.getByRole("region", { name: "Dateien als Seiten hochladen" });
  await expect(panel.getByText("1 Seite erstellt")).toBeVisible({ timeout: 20_000 });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const made = (boot.pages as { title: string; kind: string }[]).find((p) => p.title === `Liste ${stamp}`);
  expect(made?.kind).toBe("document");
  expect(errors).toEqual([]);
});

test("import with headers the database does not have: the mapping step, new properties with their values, a column skipped", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { boot, command } = await signIn(page);
  const stamp = `${info.project.name} ${Date.now()}`;
  const database = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Ausgaben ${stamp}`, kind: "database", databaseKind: "empty" })).id;
  const before = (await pageData(page, database)).database;
  await command({
    action: "database.update",
    pageId: database,
    version: (await (await page.request.get(`/api/pages/${database}`)).json()).database.version,
    fields: [...before.fields, { id: "betrag", name: "Betrag", type: "number" }],
    views: (await (await page.request.get(`/api/pages/${database}`)).json()).database.views,
  });
  // No column named like the title ("Name"); "betrag" in another case;
  // three columns the database does not have.
  const book = await workbook({
    Ausgaben:
      row(1, `${str("A1", "Posten")}${str("B1", "betrag")}${str("C1", "Bezahlt am")}${str("D1", "Erledigt")}${str("E1", "Notiz")}`) +
      row(2, `${str("A2", "Miete")}${num("B2", 950)}${num("C2", 46346, 1)}${str("D2", "ja")}${str("E2", "intern")}`) +
      row(3, `${str("A3", "Strom")}${num("B3", "52.5")}${num("C3", 46347, 1)}${str("D3", "nein")}`),
  });
  await page.goto(`/#page=${database}`);
  await dismissWelcome(page);
  await expect(page.getByRole("button", { name: "Importieren", exact: true })).toBeVisible({ timeout: 20_000 });
  await page.locator('input[type=file][accept*=".xlsx"]').setInputFiles({ name: "ausgaben.xlsx", mimeType: XLSX, buffer: book });
  const mapping = page.getByRole("dialog", { name: "Spalten zuordnen" });
  await expect(mapping).toBeVisible({ timeout: 20_000 });
  const target = (column: string) => mapping.getByLabel(`Ziel der Spalte „${column}“`);
  // The proposal: the title from the first column, the property of the
  // same name, new properties of the detected types.
  await expect(target("Posten")).toHaveValue("field:title");
  await expect(target("betrag")).toHaveValue("field:betrag");
  await expect(target("Bezahlt am")).toHaveValue("new:date");
  await expect(target("Erledigt")).toHaveValue("new:checkbox");
  await expect(target("Notiz")).toHaveValue("new:text");
  await target("Notiz").selectOption("skip");
  await expect(target("Notiz")).toHaveValue("skip");
  await expect(mapping.getByRole("status")).toHaveText("2 Einträge · 2 neue Eigenschaften");
  await page.screenshot({ path: `test-results/sheet-database-mapping-${info.project.name}.png` });
  await mapping.getByRole("button", { name: "Importieren" }).click();
  await expect(mapping).toBeHidden({ timeout: 20_000 });
  await expect.poll(async () => (await pageData(page, database)).database.fields.map((f) => [f.name, f.type]), { timeout: 20_000 }).toEqual([
    [before.fields[0].name, "text"],
    ["Betrag", "number"],
    ["Bezahlt am", "date"],
    ["Erledigt", "checkbox"],
  ]);
  const data = await pageData(page, database);
  const [paid, done] = data.database.fields.slice(2).map((f) => f.id);
  expect(data.rows.map((r) => [r.cells.title, r.cells.betrag, r.cells[paid], r.cells[done]]).sort()).toEqual([
    ["Miete", 950, "2026-11-20", true],
    ["Strom", 52.5, "2026-11-21", false],
  ]);
  await expect(page.getByText("Strom").first()).toBeVisible();
  expect(errors).toEqual([]);
});

// The server has it, but its answer never arrives (#2081): the page sends the
// same request again, and nothing is there twice.
test("an import whose answer gets lost is there once: records in a database, a file as a new one", async ({ page }, info) => {
  test.setTimeout(120_000);
  const { boot, command } = await signIn(page);
  const stamp = `${info.project.name.replace(/\W/g, "")}${Date.now()}`;
  const database = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Vorrat ${stamp}`, kind: "database", databaseKind: "empty" })).id;
  const keys: Record<string, (string | undefined)[]> = { rows: [], file: [] };
  const loseFirst = async (route: Route, sent: (string | undefined)[]) => {
    sent.push(route.request().headers()["idempotency-key"]);
    if (sent.length > 1) return route.fallback();
    await route.fetch();
    await route.abort("connectionreset");
  };
  await page.route("**/api/command", (route) => (route.request().postData()?.includes('"rows.import"') ? loseFirst(route, keys.rows) : route.fallback()));
  await page.route("**/api/import/sheet-database", (route) => loseFirst(route, keys.file));
  await page.goto(`/#page=${database}`);
  await dismissWelcome(page);
  await expect(page.getByRole("button", { name: "Importieren", exact: true })).toBeVisible({ timeout: 20_000 });
  await page.locator('input[type=file][accept*=".csv"]').setInputFiles({ name: "vorrat.csv", mimeType: "text/csv", buffer: Buffer.from("Artikel;Menge\nReis;2\nLinsen;5\n") });
  const mapping = page.getByRole("dialog", { name: "Spalten zuordnen" });
  await mapping.getByRole("button", { name: "Importieren" }).click({ timeout: 20_000 });
  await expect(mapping).toBeHidden({ timeout: 20_000 });
  // While it waits for the next try, the progress is shown, also for a small file.
  await expect(page.getByRole("dialog", { name: "Import läuft" })).toBeHidden({ timeout: 20_000 });
  expect((await pageData(page, database)).rows.map((r) => r.cells.title).sort()).toEqual(["Linsen", "Reis"]);
  expect((await pageData(page, database)).database.fields).toHaveLength(2);
  expect(keys.rows).toHaveLength(2);
  expect(keys.rows[0]).toBeTruthy();
  expect(keys.rows[1]).toBe(keys.rows[0]);

  await page.goto("/#new");
  const dialog = page.getByRole("dialog", { name: "Neue Seite" });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("radio", { name: "Datenbank", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await dialog.getByRole("button", { name: "Datei hochladen …" }).click();
  await (await chooser).setFiles({ name: `Keller ${stamp}.csv`, mimeType: "text/csv", buffer: Buffer.from("Artikel;Menge\nWein;12\n") });
  await expect(page.getByText("Wein").first()).toBeVisible({ timeout: 20_000 });
  const pages = (await (await page.request.get("/api/bootstrap")).json()).pages as { title: string }[];
  expect(pages.filter((p) => p.title === `Keller ${stamp}`)).toHaveLength(1);
  expect(keys.file).toHaveLength(2);
  expect(keys.file[1]).toBe(keys.file[0]);
});

test("an import that broke off goes on with the rest when the file is imported again, and can be cancelled while the server is away", async ({ page }, info) => {
  test.setTimeout(150_000);
  const { boot, command } = await signIn(page);
  const database = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Rest ${info.project.name}${Date.now()}`, kind: "database", databaseKind: "empty" })).id;
  // The records of each batch sent, and what becomes of the next ones.
  const sent: number[] = [];
  const fates: ("through" | "refused")[] = [];
  let away = false;
  await page.route("**/api/command", async (route) => {
    const body = route.request().postDataJSON() as { action?: string; rows?: unknown[] } | null;
    if (body?.action !== "rows.import") return route.fallback();
    if (away) return route.abort("connectionreset");
    sent.push(body.rows!.length);
    if (fates.shift() === "refused") return route.fulfill({ status: 500, json: { error: "Serverfehler" } });
    return route.fallback();
  });
  await page.goto(`/#page=${database}`);
  await dismissWelcome(page);
  await expect(page.getByRole("button", { name: "Importieren", exact: true })).toBeVisible({ timeout: 20_000 });
  const mapping = page.getByRole("dialog", { name: "Spalten zuordnen" });
  const progress = page.getByRole("dialog", { name: "Import läuft" });
  const choose = async (name: string, text: string) => {
    await page.locator('input[type=file][accept*=".csv"]').setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(text) });
    await mapping.getByRole("button", { name: "Importieren" }).click({ timeout: 20_000 });
  };
  const large = `Artikel;Menge\n${Array.from({ length: 5003 }, (_, i) => `Artikel ${i};${i}`).join("\n")}\n`;
  fates.push("through", "refused");
  await choose("gross.csv", large);
  await expect(page.getByText("Import gestoppt: 5.000 von 5.003 Einträgen sind importiert.").first()).toBeVisible({ timeout: 60_000 });
  await expect(progress).toBeHidden();
  // Asked first how it goes on: cancelled, nothing is sent.
  const question = page.getByRole("alertdialog");
  await choose("gross.csv", large);
  await expect(question).toContainText("Dieser Import ist schon einmal abgebrochen.", { timeout: 20_000 });
  await question.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(question).toBeHidden();
  await mapping.getByRole("button", { name: "Abbrechen", exact: true }).click();
  expect(sent).toEqual([5000, 3]);
  await choose("gross.csv", large);
  await question.getByRole("button", { name: "Nur den Rest" }).click({ timeout: 20_000 });
  // The 5,000 that were in are not sent once more, and are not new.
  await expect(page.getByText(/(^|[^.\d])3 Einträge importiert\./).first()).toBeVisible({ timeout: 60_000 });
  expect(sent).toEqual([5000, 3, 3]);

  // The server is away: said so, and Cancel ends the waiting.
  sent.length = 0;
  away = true;
  await choose("klein.csv", "Artikel;Menge\nReis;2\nLinsen;5\n");
  await expect(progress).toContainText("Keine Verbindung zum Server.", { timeout: 20_000 });
  await progress.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(progress).toBeHidden({ timeout: 10_000 });
  await expect(page.getByText("Import abgebrochen: 0 von 2 Einträgen sind importiert.").first()).toBeVisible();
  away = false;
  await choose("klein.csv", "Artikel;Menge\nReis;2\nLinsen;5\n");
  await expect(mapping).toBeHidden({ timeout: 20_000 });
  await expect.poll(() => sent).toEqual([2]);
});
