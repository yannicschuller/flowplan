import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";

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

test("a workbook is made, written, saved and shared with a second person", async ({ page, browser }, info) => {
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
  await command({ action: "admin.settings", settings: { officeServerUrl: "" } });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "folder", title: `Tabellen ${info.project.name}${Date.now()}` });
  const made = await page.request.post("/api/office/new", { headers: { origin }, data: { pageId: id, kind: "sheet", name: "Kosten" } });
  expect(made.ok(), await made.text()).toBe(true);
  const file = (await made.json()) as { id: string };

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
  expect(await menu.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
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
  await command({ action: "page.delete", pageId: id });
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
