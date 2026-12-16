import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { ZipFile } from "yazl";
import { nextFrame } from "./frame-signals";

// "In Tabelle umwandeln" (#790): a spreadsheet card's block menu turns the
// file into an embedded table – a database below the document, embedded at
// the card. "Datei behalten" puts the table below the card, "Datei
// ersetzen" in its place; the file stays the page's either way, and both
// survive a reload. Desktop and phone (the menu as a sheet there).

const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`;
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const str = (ref: string, text: string) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`;
const num = (ref: string, value: number | string) => `<c r="${ref}"><v>${value}</v></c>`;
const row = (n: number, cells: string) => `<row r="${n}">${cells}</row>`;
async function workbook(sheets: Record<string, string>) {
  const names = Object.keys(sheets);
  const z = new ZipFile();
  const add = (name: string, xml: string) => z.addBuffer(Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>${xml}`), name);
  add("_rels/.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  add("xl/workbook.xml", `<workbook ${NS}><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`);
  add(
    "xl/_rels/workbook.xml.rels",
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}</Relationships>`,
  );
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
  return { origin, boot, command };
}
const dismissWelcome = async (page: Page) => {
  const welcome = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
  if (await welcome.waitFor({ timeout: 3000 }).then(() => true, () => false)) await page.keyboard.press("Escape");
};

// The card's block menu: on phones the handle of the block with the caret
// only (#138) – from the line below, up onto the card.
async function cardMenu(page: Page, name: string) {
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const handle = page.getByRole("button", { name: `Blockaktionen: Medium · ${name}`, exact: true });
  if (test.info().project.name === "mobile") {
    await editor.locator("p", { hasText: "Ende" }).tap();
    await page.keyboard.press("Home");
    // Up past an embedded table below the card, if there is one.
    const active = page.locator(".document-block-handle.active");
    for (let i = 0; i < 3; i++) {
      const [current] = await Promise.allSettled([active.getAttribute("aria-label", { timeout: 1000 })]);
      if (current.status === "fulfilled" && current.value === `Blockaktionen: Medium · ${name}`) break;
      await page.keyboard.press("ArrowUp");
      await nextFrame(page, 2);
    }
    await expect(active).toHaveAttribute("aria-label", `Blockaktionen: Medium · ${name}`);
    await handle.tap();
  } else {
    await editor.locator(".sheet-block").hover();
    await handle.click();
  }
}

test("Convert to table: keep the file (table below the card), then replace it (table in its place); the file stays, a reload keeps both", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { origin, boot, command } = await signIn(page);
  const stamp = `${info.project.name} ${Date.now()}`;
  const doc = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Bericht ${stamp}`, kind: "document" })).id;
  const book = await workbook({
    Januar: row(1, `${str("A1", "Region")}${str("B1", "Umsatz")}`) + row(2, `${str("A2", "Nord")}${num("B2", 1200)}`),
    Februar: row(1, `${str("A1", "Region")}${str("B1", "Umsatz")}`) + row(2, `${str("A2", "Ost")}${num("B2", 77)}`) + row(3, `${str("A3", "West")}${num("B3", 154)}`),
  });
  // The workbook uploaded into the document, its card between two lines.
  const upload = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId: doc, file: { name: "umsatz.xlsx", mimeType: XLSX, buffer: book } } });
  expect(upload.ok(), await upload.text()).toBe(true);
  const { url } = await upload.json();
  const read = async () => (await page.request.get(`/api/pages/${doc}`)).json();
  const { htmlState } = await import("../../modules/document-model/document-server");
  await command({
    action: "document.sync",
    pageId: doc,
    generation: (await read()).generation,
    update: Buffer.from(htmlState(`<p>Zahlen:</p><div data-sheet-file="true" data-title="umsatz.xlsx"><a href="${url}">umsatz.xlsx</a></div><p>Ende</p>`)).toString("base64"),
  });
  await page.goto(`/#page=${doc}`);
  await dismissWelcome(page);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor.getByRole("button", { name: "Vorschau von „umsatz.xlsx“ öffnen" })).toBeVisible({ timeout: 20_000 });
  // The kinds of the document's blocks, in order.
  const outline = () =>
    editor.locator(":scope > *").evaluateAll((els) =>
      els
        .map((el) =>
          el.matches(".sheet-block") || el.querySelector(".sheet-block") ? "card" : el.matches(".linked-database") || el.querySelector(".linked-database") ? "table" : el.textContent?.trim() || "",
        )
        .filter(Boolean),
    );

  // 1) Keep the file: the table goes right below the card.
  await cardMenu(page, "umsatz.xlsx");
  const item = page.getByRole("menuitem", { name: "In Tabelle umwandeln", exact: true });
  await expect(item).toBeVisible();
  await page.screenshot({ path: `test-results/790-menu-${info.project.name}.png` });
  await item.click();
  const dialog = page.getByRole("dialog", { name: "„umsatz.xlsx“ in Tabelle umwandeln" });
  await expect(dialog).toBeVisible();
  const sheets = dialog.getByRole("group", { name: "Welches Tabellenblatt?" });
  await expect(sheets.getByRole("radio")).toHaveCount(2, { timeout: 15_000 });
  await expect(sheets.getByRole("radio", { name: "Januar" })).toBeChecked();
  await sheets.getByRole("radio", { name: "Februar" }).check();
  await expect(dialog.getByRole("checkbox", { name: "Kopfzeile: Die erste Zeile nennt die Spalten" })).toBeChecked();
  await expect(dialog.getByRole("radio", { name: "Datei behalten – die Tabelle kommt unter die Karte" })).toBeChecked();
  await page.screenshot({ path: `test-results/790-dialog-${info.project.name}.png` });
  await dialog.getByRole("button", { name: "Umwandeln", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  const tables = editor.locator(".linked-database");
  await expect(tables).toHaveCount(1, { timeout: 15_000 });
  await expect(tables.first()).toContainText("West", { timeout: 15_000 });
  await expect(page.getByText("In Tabelle umgewandelt")).toBeVisible();
  await expect.poll(outline).toEqual(["Zahlen:", "card", "table", "Ende"]);
  // Stored through the editor; the database is a sub-page of the document.
  await expect.poll(async () => (await read()).html, { timeout: 15_000 }).toMatch(/data-sheet-file[\s\S]*data-linked-database/);
  const source = /data-linked-source="([0-9a-f-]{36})"/.exec((await read()).html)![1];
  const database = await (await page.request.get(`/api/pages/${source}`)).json();
  expect(database.page.title).toBe("umsatz – Februar");
  expect(database.page.parent_id).toBe(doc);
  expect(z.array(z.looseObject({ name: z.string(), type: z.string() })).parse(database.database.fields).map((f) => [f.name, f.type])).toEqual([
    ["Region", "text"],
    ["Umsatz", "number"],
  ]);
  await page.reload();
  await expect(editor.locator(".linked-database")).toHaveCount(1, { timeout: 20_000 });
  await expect.poll(outline, { timeout: 15_000 }).toEqual(["Zahlen:", "card", "table", "Ende"]);

  // 2) Replace the file: the table takes the card's place.
  await cardMenu(page, "umsatz.xlsx");
  await page.getByRole("menuitem", { name: "In Tabelle umwandeln", exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(sheets.getByRole("radio")).toHaveCount(2, { timeout: 15_000 });
  await dialog.getByRole("radio", { name: "Datei ersetzen – die Tabelle kommt an ihre Stelle" }).check();
  await dialog.getByRole("button", { name: "Umwandeln", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(editor.locator(".sheet-block")).toHaveCount(0, { timeout: 15_000 });
  await expect(editor.locator(".linked-database")).toHaveCount(2);
  await expect(editor.locator(".linked-database").first()).toContainText("Nord", { timeout: 15_000 });
  await expect.poll(outline).toEqual(["Zahlen:", "table", "table", "Ende"]);
  if (info.project.name === "desktop") {
    // One undo step brings the card back (the database stays), redo takes it again.
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(outline).toEqual(["Zahlen:", "card", "table", "Ende"]);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(outline).toEqual(["Zahlen:", "table", "table", "Ende"]);
  }
  await expect.poll(async () => (await read()).html, { timeout: 15_000 }).not.toContain("data-sheet-file");
  // The file is still the page's: in the media library, and downloadable.
  const media = await (await page.request.get(`/api/media?${new URLSearchParams({ workspace: boot.workspace.id, page: doc })}`)).json();
  expect(z.array(z.looseObject({ name: z.string() })).parse(media.items).map((f) => f.name)).toContain("umsatz.xlsx");
  expect((await page.request.get(url)).ok()).toBe(true);
  await page.reload();
  await expect(editor.locator(".linked-database")).toHaveCount(2, { timeout: 20_000 });
  await expect.poll(outline, { timeout: 15_000 }).toEqual(["Zahlen:", "table", "table", "Ende"]);
  await expect(editor.locator(".sheet-block")).toHaveCount(0);
  expect(errors).toEqual([]);
});

// #796: a right click on the card opens the same block menu as its handle
// (with "In Tabelle umwandeln"), not the editor's text menu; text beside it
// keeps the text menu.
test("a right click on a spreadsheet card opens its block menu", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "right click");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { origin, boot, command } = await signIn(page);
  const doc = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Karte ${Date.now()}`, kind: "document" })).id;
  const upload = await page.request.post("/api/upload", { headers: { origin }, multipart: { pageId: doc, file: { name: "liste.csv", mimeType: "text/csv", buffer: Buffer.from("Name;Wert\nA;1\n") } } });
  expect(upload.ok(), await upload.text()).toBe(true);
  const { url } = await upload.json();
  const { htmlState } = await import("../../modules/document-model/document-server");
  const generation = (await (await page.request.get(`/api/pages/${doc}`)).json()).generation;
  await command({
    action: "document.sync",
    pageId: doc,
    generation,
    update: Buffer.from(htmlState(`<p>Zahlen:</p><div data-sheet-file="true" data-title="liste.csv"><a href="${url}">liste.csv</a></div><p>Ende</p>`)).toString("base64"),
  });
  await page.goto(`/#page=${doc}`);
  await dismissWelcome(page);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const card = editor.getByRole("button", { name: "Vorschau von „liste.csv“ öffnen" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click({ button: "right" });
  const item = page.getByRole("menuitem", { name: "In Tabelle umwandeln", exact: true });
  await expect(item).toBeVisible();
  await expect(page.locator(".text-menu.context")).toHaveCount(0);
  await page.screenshot({ path: `test-results/796-sheet-card-menu-${info.project.name}.png` });
  await page.keyboard.press("Escape");
  await expect(item).toBeHidden();
  // The viewer did not open; the text keeps its own menu.
  await expect(page.locator(".sheet-viewer")).toHaveCount(0);
  await editor.locator("p", { hasText: "Ende" }).click({ button: "right" });
  await expect(page.locator(".text-menu.context")).toBeVisible();
  expect(errors).toEqual([]);
  await page.goto("/#home");
  await command({ action: "page.delete", pageId: doc });
});
