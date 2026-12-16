import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { nextFrame } from "./frame-signals";

// Apple Numbers files (#790): a .numbers dropped into a document becomes a
// spreadsheet card, the viewer shows its sheets (each table of the file),
// and "In Tabelle umwandeln" turns a sheet into an embedded table – as for
// an .xlsx. The file is written by SheetJS at test time
// (tests/helpers/numbers.fixture.ts). Desktop and phone.

// Files dropped onto the document, as from the desktop
// (tests/browser/sheet-viewer.spec.ts).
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

// The card's block menu: on phones the handle of the block with the caret
// only (#138) – from the line below, up onto the card.
async function cardMenu(page: Page, name: string) {
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const label = `Blockaktionen: Medium · ${name}`;
  const handle = page.getByRole("button", { name: label, exact: true });
  if (test.info().project.name === "mobile") {
    await editor.locator("p").last().tap();
    await page.keyboard.press("End");
    const active = page.locator(".document-block-handle.active");
    for (let i = 0; i < 3; i++) {
      const [current] = await Promise.allSettled([active.getAttribute("aria-label", { timeout: 1000 })]);
      if (current.status === "fulfilled" && current.value === label) break;
      await page.keyboard.press("ArrowUp");
      await nextFrame(page, 2);
    }
    await expect(active).toHaveAttribute("aria-label", label);
    await handle.tap();
  } else {
    await editor.locator(".sheet-block").hover();
    await handle.click();
  }
}

test("a Numbers file in a document: the card, the viewer with its sheets, Convert to table", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { NUMBERS_BOOK } = await import("../helpers/numbers.fixture");
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Numbers ${info.project.name} ${Date.now()}`, kind: "document" },
  });
  const doc = createdResult(await created.json()).id;
  await page.goto(`/#page=${doc}`);
  const welcome = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
  if (await welcome.waitFor({ timeout: 3000 }).then(() => true, () => false)) await page.keyboard.press("Escape");
  const text = page.locator(".page-content .ProseMirror").first();
  await expect(text).toBeVisible({ timeout: 20_000 });
  await text.click();
  await page.keyboard.type("Haushalt:");
  await page.keyboard.press("Enter");

  // Dropped in: a spreadsheet card.
  await drop(page, [{ name: "Haushalt 2026.numbers", type: "application/vnd.apple.numbers", data: NUMBERS_BOOK }]);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const card = editor.getByRole("button", { name: "Vorschau von „Haushalt 2026.numbers“ öffnen" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card).toContainText("Tabelle · Vorschau öffnen");

  // The viewer: both sheets, the cells as Numbers shows them.
  await card.click();
  const viewer = page.getByRole("dialog", { name: "Haushalt 2026.numbers" });
  await expect(viewer).toBeVisible();
  await expect(viewer.locator(".viewer3d-format")).toHaveText("Numbers");
  const grid = viewer.locator("table.sheet-grid");
  await expect(grid).toBeVisible({ timeout: 15_000 });
  await expect(grid.locator(".sheet-head th")).toHaveText(["1", "Posten", "Betrag", "Datum", "Termin", "Bezahlt", "Notiz"]);
  const body = grid.locator("tbody tr:not(.sheet-spacer)");
  await expect(body.nth(0).locator("th, td")).toHaveText(["2", "Miete", "1200.5", "2026-01-15", "2026-01-15 09:30", "TRUE", "monatlich"]);
  const tabs = viewer.getByRole("tablist", { name: "Tabellenblätter" });
  await expect(tabs.getByRole("tab")).toHaveText(["Budget", "Kunden"]);
  await tabs.getByRole("tab", { name: "Kunden" }).click();
  await expect(tabs.getByRole("tab", { name: "Kunden" })).toHaveAttribute("aria-selected", "true");
  await expect(grid).toContainText("Acme");
  await page.screenshot({ path: `test-results/790-numbers-viewer-${info.project.name}.png` });
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();

  // Convert to table: the first sheet, kept below the card.
  await cardMenu(page, "Haushalt 2026.numbers");
  await page.getByRole("menuitem", { name: "In Tabelle umwandeln", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "„Haushalt 2026.numbers“ in Tabelle umwandeln" });
  await expect(dialog).toBeVisible();
  const sheets = dialog.getByRole("group", { name: "Welches Tabellenblatt?" });
  await expect(sheets.getByRole("radio")).toHaveCount(2, { timeout: 15_000 });
  await expect(sheets.getByRole("radio", { name: "Budget" })).toBeChecked();
  await dialog.getByRole("button", { name: "Umwandeln", exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  const tables = editor.locator(".linked-database");
  await expect(tables).toHaveCount(1, { timeout: 15_000 });
  await expect(tables.first()).toContainText("Miete", { timeout: 15_000 });
  await expect(editor.locator(".sheet-block")).toHaveCount(1);
  const read = async () => (await page.request.get(`/api/pages/${doc}`)).json();
  await expect.poll(async () => (await read()).html, { timeout: 15_000 }).toMatch(/data-linked-database/);
  const source = /data-linked-source="([0-9a-f-]{36})"/.exec((await read()).html)![1];
  const database = await (await page.request.get(`/api/pages/${source}`)).json();
  expect(database.page.title).toBe("Haushalt 2026 – Budget");
  expect(database.page.parent_id).toBe(doc);
  expect(z.array(z.looseObject({ name: z.string(), type: z.string() })).parse(database.database.fields).map((f) => [f.name, f.type])).toEqual([
    ["Posten", "text"],
    ["Betrag", "number"],
    ["Datum", "date"],
    ["Termin", "date"],
    ["Bezahlt", "checkbox"],
    ["Notiz", "text"],
  ]);
  await page.screenshot({ path: `test-results/790-numbers-table-${info.project.name}.png` });
  expect(errors).toEqual([]);
});
