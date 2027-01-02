import { test, expect, type Locator, type Page } from "@playwright/test";
import { pageErrors, penStroke, touchDrag } from "./engines";
import { fakeIosKeyboard, keyboard } from "./ios-keyboard";
import { keepInstanceAi } from "./instance-ai";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { samplePdf } from "../helpers/pdf";

keepInstanceAi();

// Notebooks (components/notebook) and drawing blocks (components/ink/
// draw-block-editor.tsx): sheets, pen input (penStroke in ./engines), saving while writing, paper, PDF
// import and export, and handwriting recognition through a stubbed
// window.FlowplanApp.recognizeInk (the contract of lib/ink/recognition.ts).
test.use({ hasTouch: true });

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.NOTEBOOK_SCREENSHOTS || "";
type Point = { x: number; y: number };

const path = (from: Point, to: Point, steps = 14) =>
  Array.from({ length: steps + 1 }, (_, i) => ({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps + Math.sin(i) * 5 }));
async function lasso(page: Page, box: { x: number; y: number; width: number; height: number }) {
  const ring = [
    { x: box.x, y: box.y },
    { x: box.x + box.width, y: box.y },
    { x: box.x + box.width, y: box.y + box.height },
    { x: box.x, y: box.y + box.height },
    { x: box.x, y: box.y + 1 },
  ];
  await page.mouse.move(ring[0].x, ring[0].y);
  await page.mouse.down();
  for (const p of ring.slice(1)) await page.mouse.move(p.x, p.y, { steps: 5 });
  await page.mouse.up();
}

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    if (!response.ok()) throw new Error(await response.text());
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  // No AI on the server (the AI specs restore theirs, tests/browser/
  // instance-ai.ts, but an instance may have it on): with the instance's
  // AI, "In Text umwandeln" opens the AI dialog instead of the device's
  // recognition.
  await command({ action: "admin.ai", settings: { enabled: false } });
  const create = async (title: string, kind: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind })).id as string;
  return { boot, command, create };
}
const sheet = (page: Page, n: number) => page.locator(".notebook-sheet").nth(n);
const strokes = (scope: ReturnType<Page["locator"]>) => scope.locator(".ink-strokes > g[clip-path] > path:not(.ink-draft):not(.ink-lasso)");
async function openNotebook(page: Page, id: string, sheets = 1) {
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".notebook-sheet")).toHaveCount(sheets, { timeout: 30_000 });
  return page.getByRole("toolbar", { name: "Schreibwerkzeuge" });
}

test("notebook: add and reorder sheets, write with the pen, reload, change paper, export as PDF", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Pen input runs on the desktop project.");
  const errors = pageErrors(page);
  const { create } = await setup(page);
  const id = await create(`Heft ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, id);
  await expect(tools.getByRole("radio", { name: "Stift", exact: true })).toHaveAttribute("aria-checked", "true");
  const controls = page.getByRole("toolbar", { name: "Notizbuch" });
  await expect(controls.getByText("Blatt 1 von 1")).toBeVisible();

  // A second sheet at the end; the view goes there.
  await page.locator(".notebook-add-end").click();
  await expect(page.locator(".notebook-sheet")).toHaveCount(2);
  await expect(controls.getByText("Blatt 2 von 2")).toBeVisible();

  // Back to the first through the overview, then write on it with the pen; it saves itself.
  const thumbs = page.getByRole("navigation", { name: "Blattübersicht" });
  // It opens by itself in a window this wide, a moment after the sheets.
  await expect(thumbs).toBeVisible();
  await thumbs.getByRole("button", { name: "Blatt 1", exact: true }).click();
  await expect(controls.getByText("Blatt 1 von 2")).toBeVisible();
  const box = (await sheet(page, 0).boundingBox())!;
  await penStroke(page, path({ x: box.x + 90, y: box.y + 140 }, { x: box.x + 380, y: box.y + 180 }));
  await expect(strokes(sheet(page, 0))).toHaveCount(1);
  await expect(strokes(sheet(page, 0)).first()).toHaveAttribute("fill", "#1f1f1f");
  await expect(controls.getByRole("status")).toHaveText("Gespeichert", { timeout: 10_000 });
  let data = await (await page.request.get(`/api/pages/${id}`)).json();
  const [first, second] = data.notebook.sheets.map((s: { id: string }) => s.id);
  expect(data.notebook.sheets[0].version).toBe(1);
  expect(data.notebook.sheets[0].ink.pages[first]).toHaveLength(1);

  // Reorder in the overview: the written sheet goes down, then up again with the keyboard, then down by dragging.
  await thumbs.getByRole("button", { name: "Aktionen für Blatt 1" }).click();
  await page.getByRole("menuitem", { name: "Nach unten" }).click();
  await expect(strokes(sheet(page, 1))).toHaveCount(1);
  await expect(strokes(sheet(page, 0))).toHaveCount(0);
  const order = async () => (await (await page.request.get(`/api/pages/${id}`)).json()).notebook.sheets.map((s: { id: string }) => s.id);
  await expect.poll(order).toEqual([second, first]);
  await thumbs.getByRole("button", { name: "Blatt 2", exact: true }).focus();
  await page.keyboard.press("Alt+ArrowUp");
  await expect(strokes(sheet(page, 0))).toHaveCount(1);
  await expect.poll(order).toEqual([first, second]);
  await thumbs.locator(".notebook-thumb").nth(0).dragTo(thumbs.locator(".notebook-thumb").nth(1), { targetPosition: { x: 40, y: 150 } });
  await expect.poll(order).toEqual([second, first]);

  // After reloading, the ink is still there, on the moved sheet.
  await page.reload();
  await openNotebook(page, id, 2);
  await expect(strokes(sheet(page, 1))).toHaveCount(1);
  await expect(strokes(sheet(page, 0))).toHaveCount(0);

  // Dotted paper for the first sheet only.
  await page.getByRole("navigation", { name: "Blattübersicht" }).getByRole("button", { name: "Blatt 1", exact: true }).click();
  await expect(controls.getByText("Blatt 1 von 2")).toBeVisible();
  await controls.getByRole("button", { name: "Papier ändern" }).click();
  const dialog = page.getByRole("dialog", { name: "Papier" });
  await dialog.getByText("Gepunktet", { exact: true }).click();
  await dialog.getByRole("button", { name: "Übernehmen" }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => sheet(page, 0).locator(".notebook-paper circle").count()).toBeGreaterThan(500);
  await expect(sheet(page, 1).locator(".notebook-paper circle")).toHaveCount(0);
  data = await (await page.request.get(`/api/pages/${id}`)).json();
  expect(data.notebook.sheets[0].paper).toEqual({ template: "dotted" });

  // Export: one PDF page per sheet.
  await controls.getByRole("button", { name: "Weitere Aktionen" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Als PDF exportieren" }).click();
  const file = await (await download).path();
  const pdf = await PDFDocument.load(readFileSync(file!));
  expect(pdf.getPageCount()).toBe(2);
  // (Playwright's WebKit writes a space as "_".)
  expect((await download).suggestedFilename()).toMatch(/^Heft[ _]\d+\.pdf$/);
  expect(errors).toEqual([]);
});

// Dropped right after the only move over the sheet, before the line that marks
// the place is drawn: the sheet stayed where it was.
test("a sheet dragged quickly in the strip lands where it was let go", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The strip beside the sheets is the desktop's.");
  const errors = pageErrors(page);
  const { create, command } = await setup(page);
  const id = await create(`Flott ${Date.now()}`, "notebook");
  await command({ action: "notebook.sheet.add", pageId: id });
  await openNotebook(page, id, 2);
  const order = async () => (await (await page.request.get(`/api/pages/${id}`)).json()).notebook.sheets.map((s: { id: string }) => s.id);
  const [first, second] = await order();
  const thumbs = page.getByRole("navigation", { name: "Blattübersicht" }).locator(".notebook-thumb");
  await expect(thumbs).toHaveCount(2);
  const drop = (from: number, to: number, share: number) =>
    thumbs.evaluateAll(
      async (all, { from, to, share }) => {
        const dataTransfer = new DataTransfer();
        const box = all[to].getBoundingClientRect();
        const say = (el: Element, type: string) =>
          el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientX: box.x + 40, clientY: box.y + box.height * share }));
        say(all[from], "dragstart");
        await new Promise((resolve) => setTimeout(resolve, 100));
        say(all[to], "dragover");
        say(all[to], "drop");
        say(all[from], "dragend");
      },
      { from, to, share },
    );
  await drop(0, 1, 0.8);
  await expect.poll(order).toEqual([second, first]);
  // Into the upper half: before it, so here back to the beginning.
  await expect(thumbs.first()).not.toHaveClass(/is-dragging/);
  await drop(1, 0, 0.2);
  await expect.poll(order).toEqual([first, second]);
  expect(errors).toEqual([]);
});

test("the notebook's menus by keyboard: arrows, Escape, and the ink tools keep still", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Keys on the desktop layout.");
  const { create } = await setup(page);
  const tools = await openNotebook(page, await create(`Heft Tasten ${Date.now()}`, "notebook"));
  const controls = page.getByRole("toolbar", { name: "Notizbuch" });
  const thumbs = page.getByRole("navigation", { name: "Blattübersicht" });
  await expect(thumbs).toBeVisible();
  for (const button of [controls.getByRole("button", { name: "Weitere Aktionen" }), thumbs.getByRole("button", { name: "Aktionen für Blatt 1" })]) {
    await button.focus();
    await page.keyboard.press("Enter");
    const items = page.getByRole("menu").locator("[role^='menuitem']:not(:disabled)");
    await expect(items.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(items.last()).toBeFocused();
    // A letter that would choose the eraser on the sheet.
    await page.keyboard.press("e");
    await expect(tools.getByRole("radio", { name: "Stift", exact: true })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(button).toBeFocused();
  }
});

test("a sheet's menu: about eight entries, the rarer ones under \"Mehr\", deleting last", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The phone's sheet is below.");
  const { create, command } = await setup(page);
  const id = await create(`Heft Menü ${Date.now()}`, "notebook");
  await command({ action: "notebook.sheet.add", pageId: id, count: 1 });
  await openNotebook(page, id, 2);
  const thumbs = page.getByRole("navigation", { name: "Blattübersicht" });
  await expect(thumbs).toBeVisible();
  const button = thumbs.getByRole("button", { name: "Aktionen für Blatt 1" });
  const menu = page.getByRole("menu", { name: "Blatt 1", exact: true });
  const level = page.getByRole("menu", { name: "Mehr", exact: true });
  const entry = (name: string) => menu.getByRole("menuitem", { name, exact: true });
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(menu.getByRole("menuitem")).toHaveText(["Als Lesezeichen", "Umbenennen …", "Neues Blatt danach", "Duplizieren", "Nach oben", "Nach unten", "Mehr", "Löschen"]);
  await expect(entry("Löschen")).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("End");
  await expect(entry("Löschen")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(entry("Mehr")).toBeFocused();

  // Right or Enter into the second level, Left or Escape out of it alone.
  await page.keyboard.press("ArrowRight");
  await expect(level.getByRole("menuitem")).toHaveText(["Blatt als Kapitel markieren …", "Link einfügen …", "PDF davor einfügen …", "PDF danach einfügen …", "Papier ändern …", "In anderes Notizbuch …"]);
  await expect(level.getByRole("menuitem").first()).toBeFocused();
  for (const [back, again] of [["ArrowLeft", "Enter"], ["Escape", "ArrowRight"]]) {
    await page.keyboard.press(back);
    await expect(level).toHaveCount(0);
    await expect(entry("Mehr")).toBeFocused();
    await page.keyboard.press(again);
    await expect(level.getByRole("menuitem").first()).toBeFocused();
  }
  // After the dialog of an entry the focus is at the sheet's button again.
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Blatt als Kapitel markieren" });
  await expect(dialog.getByLabel("Titel des Kapitels")).toBeFocused();
  await expect(menu).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(button).toBeFocused();

  // The button opens it under itself, and closes it when pressed again.
  await button.click();
  await expect(menu).toBeVisible();
  const [at, box] = [(await button.boundingBox())!, (await menu.boundingBox())!];
  expect(box.y).toBeGreaterThanOrEqual(at.y + at.height);
  await button.click();
  await expect(menu).toHaveCount(0);
});

// Under a finger the rows are 44 px high, which the menu only knows once it
// stands there: above its button it must not reach out of the window.
test("a sheet's menu stays in a low window, its first and its last entry to be seen", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The phone has a sheet.");
  const { create, command } = await setup(page);
  const id = await create(`Heft niedrig ${Date.now()}`, "notebook");
  await command({ action: "notebook.sheet.add", pageId: id, count: 7 });
  await page.setViewportSize({ width: 1024, height: 690 });
  await openNotebook(page, id, 8);
  expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
  const thumbs = page.getByRole("navigation", { name: "Blattübersicht" });
  // (Closed at first: the window is narrower than 1100 px.)
  await page.getByRole("toolbar", { name: "Notizbuch" }).getByRole("button", { name: "Blattübersicht" }).click();
  const button = thumbs.getByRole("button", { name: "Aktionen für Blatt 4" });
  const menu = page.getByRole("menu", { name: "Blatt 4", exact: true });
  for (const top of [300, 346, 380, 560]) {
    await button.evaluate((el, to) => {
      let box: HTMLElement | null = el.parentElement;
      while (box && !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
      box!.scrollTop += el.getBoundingClientRect().top - to;
    }, top);
    await expect.poll(async () => Math.abs((await button.boundingBox())!.y - top), { message: `the button at ${top}` }).toBeLessThan(40);
    await button.click();
    await expect(menu.getByRole("menuitem", { name: "Als Lesezeichen" })).toBeInViewport({ ratio: 1 });
    await expect(menu.getByRole("menuitem", { name: "Löschen" })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
  }
});

test("a PDF becomes a notebook: one sheet per page, ink on top, exported again", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "One run is enough.");
  const { create } = await setup(page);
  const id = await create(`Skript ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, id);
  const controls = page.getByRole("toolbar", { name: "Notizbuch" });
  await controls.getByRole("button", { name: "Weitere Aktionen" }).click();
  await page.getByRole("menuitem", { name: "PDF einfügen …" }).click();
  // As sheets (the dialog's first choice; "Als Anhang" keeps it whole, #392).
  await expect(page.getByRole("radio", { name: /Als Blätter/ })).toBeChecked();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "PDF wählen …" }).click();
  await (await chooser).setFiles({ name: "Skript.pdf", mimeType: "application/pdf", buffer: samplePdf(["Kapitel eins", "Kapitel zwei", "Kapitel drei"]) });
  // The empty first sheet made way for the three pages.
  await expect(page.locator(".notebook-sheet")).toHaveCount(3, { timeout: 20_000 });
  await expect(page.locator(".notebook-sheet canvas.notebook-pdf")).toHaveCount(3);
  await expect.poll(() => sheet(page, 0).locator("canvas").evaluate((c: HTMLCanvasElement) => c.width), { timeout: 15_000 }).toBeGreaterThan(300);
  const data = await (await page.request.get(`/api/pages/${id}`)).json();
  expect(data.notebook.sheets.map((s: { background: { page: number } }) => s.background.page)).toEqual([1, 2, 3]);
  expect(data.notebook.sheets[0].background.width).toBe(612);

  // Write on page 2.
  const thumbs = page.getByRole("navigation", { name: "Blattübersicht" });
  await expect(thumbs).toBeVisible();
  await thumbs.getByRole("button", { name: "Blatt 2", exact: true }).click();
  await expect(controls.getByText("Blatt 2 von 3")).toBeVisible();
  const box = (await sheet(page, 1).boundingBox())!;
  await penStroke(page, path({ x: box.x + 80, y: box.y + 200 }, { x: box.x + 300, y: box.y + 220 }));
  await expect(strokes(sheet(page, 1))).toHaveCount(1);
  await expect(controls.getByRole("status")).toHaveText("Gespeichert", { timeout: 10_000 });
  await expect(tools).toBeVisible();

  await controls.getByRole("button", { name: "Weitere Aktionen" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: "Als PDF exportieren" }).click();
  const pdf = await PDFDocument.load(readFileSync((await (await download).path())!));
  expect(pdf.getPageCount()).toBe(3);
  expect(pdf.getPage(1).getWidth()).toBe(612);
  // A second PDF goes in front of the first sheet; the written sheet keeps its ink.
  await thumbs.getByRole("button", { name: "Aktionen für Blatt 1" }).click();
  const front = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Mehr", exact: true }).click();
  await page.getByRole("menuitem", { name: "PDF davor einfügen …" }).click();
  await (await front).setFiles({ name: "Deckblatt.pdf", mimeType: "application/pdf", buffer: samplePdf(["Deckblatt", "Inhalt"]) });
  await expect(page.locator(".notebook-sheet")).toHaveCount(5, { timeout: 20_000 });
  const after = await (await page.request.get(`/api/pages/${id}`)).json();
  expect(after.notebook.sheets.map((s: { background: { page: number } }) => s.background.page)).toEqual([1, 2, 1, 2, 3]);
  expect(after.notebook.sheets[0].background.file).not.toBe(after.notebook.sheets[2].background.file);
  await expect(strokes(sheet(page, 3))).toHaveCount(1);
});

test("drawing block in a document: /zeichnen, the pen draws, it is saved and comes back", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Pen input runs on the desktop project.");
  const { create } = await setup(page);
  const id = await create(`Protokoll ${Date.now()}`, "document");
  await page.goto(`/#page=${id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.click();
  await page.keyboard.type("Skizze:");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/zeichnen");
  await expect(page.getByRole("option", { name: /Zeichnen/ }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  const block = page.locator(".ink-block");
  await expect(block).toHaveCount(1);
  await expect(block.locator(".ink-layer")).toHaveCount(1, { timeout: 15_000 });
  await expect(block.locator(".notebook-paper line").first()).toBeAttached();

  const box = (await block.locator(".ink-block-surface").boundingBox())!;
  await penStroke(page, path({ x: box.x + 60, y: box.y + 60 }, { x: box.x + 300, y: box.y + 110 }));
  await expect(strokes(block)).toHaveCount(1);
  const tools = page.getByRole("toolbar", { name: "Zeichenwerkzeuge" });
  await expect(tools.getByRole("status")).toHaveText("Gespeichert", { timeout: 10_000 });
  // The paper of the block: grid.
  await tools.getByRole("combobox", { name: "Papier" }).selectOption("grid");
  await tools.getByRole("button", { name: "Fertig" }).click();
  await expect(tools).toHaveCount(0);

  const blockId = await page.locator("[data-ink-block]").first().getAttribute("data-ink-block");
  const versions = await (await page.request.get(`/api/pages/${id}/ink`)).json();
  expect(versions.versions[blockId!]).toBeGreaterThanOrEqual(1);
  // The document stores only the block (id, height, paper), the ink lives apart.
  await expect.poll(async () => String((await (await page.request.get(`/api/pages/${id}`)).json()).html)).toContain(`data-ink-block="${blockId}"`);
  await expect.poll(async () => String((await (await page.request.get(`/api/pages/${id}`)).json()).html)).toContain('data-ink-paper="grid"');

  await page.reload();
  await expect(page.locator(".ink-block .ink-layer")).toHaveCount(1, { timeout: 30_000 });
  await expect(strokes(page.locator(".ink-block"))).toHaveCount(1);
});

// The iPad app's recognition, stubbed: answers every request with text;
// "convert" requests with "Hallo Welt", search requests with "Zebrastreifen".
async function stubRecognition(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __inkRequests: unknown[]; FlowplanApp: unknown };
    w.__inkRequests = [];
    w.FlowplanApp = {
      platform: "ios",
      version: "test",
      recognizeInk(request: { id: string; strokes: { points: [number, number][] }[] }) {
        w.__inkRequests.push(request);
        const xs = request.strokes.flatMap((s) => s.points.map((p) => p[0]));
        const ys = request.strokes.flatMap((s) => s.points.map((p) => p[1]));
        const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
        const text = request.id.startsWith("convert") ? "Hallo Welt" : "Zebrastreifen";
        setTimeout(() => window.dispatchEvent(new CustomEvent("flowplan:ink-recognized", { detail: { id: request.id, text, lines: [{ text, box }] } })), 30);
      },
    };
  });
}

test("handwriting recognition: search finds it, Convert to text replaces the strokes (notebook and drawing block)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Pen input runs on the desktop project.");
  await stubRecognition(page);
  const { boot, create } = await setup(page);
  const id = await create(`Erkennung ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, id);
  const controls = page.getByRole("toolbar", { name: "Notizbuch" });
  const box = (await sheet(page, 0).boundingBox())!;
  await penStroke(page, path({ x: box.x + 100, y: box.y + 150 }, { x: box.x + 300, y: box.y + 160 }));
  await expect(controls.getByRole("status")).toHaveText("Gespeichert", { timeout: 10_000 });

  // After saving, the app was asked (pen strokes in pt of the sheet) and its text is searchable.
  const request = await page.waitForFunction(() => (window as unknown as { __inkRequests: { id: string }[] }).__inkRequests.find((r) => r.id.startsWith("search")));
  const sent = (await request.jsonValue()) as { id: string; width: number; height: number; strokes: { points: number[][] }[] };
  expect(sent.width).toBe(595.28);
  expect(sent.height).toBe(841.89);
  expect(sent.strokes).toHaveLength(1);
  expect(sent.strokes[0].points[0]).toHaveLength(2);
  await expect
    .poll(async () => ((await (await page.request.get(`/api/search?workspace=${boot.workspace.id}&q=Zebrastreifen`)).json()) as { id: string }[]).map((r) => r.id), { timeout: 15_000 })
    .toContain(id);

  // Lasso, then Convert to text: typed text in place of the strokes; undo brings them back.
  await tools.getByRole("radio", { name: "Lasso", exact: true }).click();
  await lasso(page, { x: box.x + 80, y: box.y + 120, width: 250, height: 70 });
  const bar = page.getByRole("toolbar", { name: "Auswahl" });
  await bar.getByRole("button", { name: "In Text umwandeln" }).click();
  await expect(sheet(page, 0).locator(".ink-strokes text")).toHaveText("Hallo Welt");
  await expect(strokes(sheet(page, 0))).toHaveCount(0);
  await tools.getByRole("button", { name: "Rückgängig" }).click();
  await expect(strokes(sheet(page, 0))).toHaveCount(1);
  await expect(sheet(page, 0).locator(".ink-strokes text")).toHaveCount(0);
  await tools.getByRole("button", { name: "Wiederholen" }).click();
  await expect(sheet(page, 0).locator(".ink-strokes text")).toHaveText("Hallo Welt");

  // In a drawing block: the text becomes a paragraph below it.
  const doc = await create(`Block ${Date.now()}`, "document");
  await page.goto(`/#page=${doc}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.click();
  await page.keyboard.type("/draw");
  await page.keyboard.press("Enter");
  const block = page.locator(".ink-block");
  await expect(block.locator(".ink-layer")).toHaveCount(1, { timeout: 15_000 });
  const area = (await block.locator(".ink-block-surface").boundingBox())!;
  await penStroke(page, path({ x: area.x + 60, y: area.y + 60 }, { x: area.x + 260, y: area.y + 80 }));
  await expect(strokes(block)).toHaveCount(1);
  const blockTools = page.getByRole("toolbar", { name: "Zeichenwerkzeuge" });
  await blockTools.getByRole("radio", { name: "Lasso", exact: true }).click();
  await lasso(page, { x: area.x + 40, y: area.y + 30, width: 260, height: 80 });
  await page.getByRole("toolbar", { name: "Auswahl" }).getByRole("button", { name: "In Text umwandeln" }).click();
  await expect(strokes(block)).toHaveCount(0);
  await expect(editor.locator("p", { hasText: "Hallo Welt" })).toHaveCount(1);
  // The paragraph follows the block.
  expect(
    await editor.evaluate((el) => {
      const blockNode = el.querySelector(".ink-block-node")!;
      const paragraph = [...el.querySelectorAll("p")].find((p) => p.textContent === "Hallo Welt")!;
      return !!(blockNode.compareDocumentPosition(paragraph) & Node.DOCUMENT_POSITION_FOLLOWING);
    }),
  ).toBe(true);
});

test("without the app there is no Convert to text", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "One run is enough.");
  const { create } = await setup(page);
  const id = await create(`Ohne App ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, id);
  const box = (await sheet(page, 0).boundingBox())!;
  await penStroke(page, path({ x: box.x + 100, y: box.y + 150 }, { x: box.x + 300, y: box.y + 160 }));
  await tools.getByRole("radio", { name: "Lasso", exact: true }).click();
  await lasso(page, { x: box.x + 80, y: box.y + 120, width: 250, height: 70 });
  const bar = page.getByRole("toolbar", { name: "Auswahl" });
  await expect(bar).toBeVisible();
  await expect(bar.getByRole("button", { name: "In Text umwandeln" })).toHaveCount(0);
});

test("lasso: tap selects one stroke, turn with the handle, cut and paste onto another sheet, each one undo step", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Pen input runs on the desktop project.");
  const { create } = await setup(page);
  const id = await create(`Lasso ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, id);
  const controls = page.getByRole("toolbar", { name: "Notizbuch" });
  const box = (await sheet(page, 0).boundingBox())!;
  await penStroke(page, path({ x: box.x + 100, y: box.y + 150 }, { x: box.x + 300, y: box.y + 160 }));
  await penStroke(page, path({ x: box.x + 100, y: box.y + 300 }, { x: box.x + 300, y: box.y + 310 }));
  await expect(strokes(sheet(page, 0))).toHaveCount(2);
  await tools.getByRole("radio", { name: "Lasso", exact: true }).click();
  // A tap on the first stroke picks only it.
  await page.mouse.click(box.x + 200, box.y + 155 + Math.sin(7) * 5);
  const bar = page.getByRole("toolbar", { name: "Auswahl" });
  await expect(bar).toBeVisible();
  await expect(sheet(page, 0).locator(".ink-handle")).toHaveCount(5);
  // Turn by the handle above the box: one undo step.
  const handle = (await sheet(page, 0).locator(".ink-handle-rotate").boundingBox())!;
  const before = await strokes(sheet(page, 0)).first().getAttribute("d");
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 150, handle.y + 80, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => strokes(sheet(page, 0)).first().getAttribute("d")).not.toBe(before);
  await tools.getByRole("button", { name: "Rückgängig" }).click();
  await expect.poll(() => strokes(sheet(page, 0)).first().getAttribute("d")).toBe(before);
  // Cut, then paste onto a second sheet.
  await page.mouse.click(box.x + 200, box.y + 155 + Math.sin(7) * 5);
  await bar.getByRole("button", { name: "Ausschneiden" }).click();
  await expect(strokes(sheet(page, 0))).toHaveCount(1);
  await page.locator(".notebook-add-end").click();
  await expect(page.locator(".notebook-sheet")).toHaveCount(2);
  // A tap on the new sheet makes it the one to paste onto. The sheet's top
  // can lie above the window once it is scrolled to: a click there missed
  // and the paste went back onto the first sheet. The locator scrolls.
  await sheet(page, 1).click({ position: { x: 40, y: 40 } });
  await tools.getByRole("button", { name: "Einfügen" }).click();
  await expect(strokes(sheet(page, 1))).toHaveCount(1);
  await expect(controls.getByRole("status")).toHaveText("Gespeichert", { timeout: 10_000 });
});

test("the selection bar stays at the selection when the notebook is zoomed", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Pen input runs on the desktop project.");
  const { create } = await setup(page);
  const id = await create(`Zoom ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, id);
  const box = (await sheet(page, 0).boundingBox())!;
  await penStroke(page, path({ x: box.x + 200, y: box.y + 300 }, { x: box.x + 400, y: box.y + 310 }));
  await expect(strokes(sheet(page, 0))).toHaveCount(1);
  await tools.getByRole("radio", { name: "Lasso", exact: true }).click();
  await page.mouse.click(box.x + 300, box.y + 305 + Math.sin(7) * 5);
  const bar = page.getByRole("toolbar", { name: "Auswahl" });
  await expect(bar).toBeVisible();
  // From the bar down to the stroke, in pixels.
  const gap = async () => (await strokes(sheet(page, 0)).first().boundingBox())!.y - (await bar.boundingBox())!.y;
  const before = await gap(),
    width = box.width;
  const larger = page.getByRole("toolbar", { name: "Notizbuch" }).getByRole("button", { name: "Vergrößern" });
  await larger.click();
  await larger.click();
  await expect.poll(async () => (await sheet(page, 0).boundingBox())!.width).toBeGreaterThan(width * 1.4);
  await expect.poll(async () => Math.abs((await gap()) - before)).toBeLessThan(20);
});

test("a sheet added and one deleted elsewhere show in the open notebook; writing on the new one is saved", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Pen input runs on the desktop project.");
  const { command, create } = await setup(page);
  const id = await create(`Zwei Geräte ${Date.now()}`, "notebook");
  await openNotebook(page, id);
  const first = await sheet(page, 0).getAttribute("data-sheet");
  const { created } = await command({ action: "notebook.sheet.add", pageId: id, after: null });
  await expect(page.locator(".notebook-sheet")).toHaveCount(2, { timeout: 30_000 });
  await command({ action: "notebook.sheet.delete", pageId: id, sheetId: first });
  await expect(page.locator(".notebook-sheet")).toHaveCount(1, { timeout: 30_000 });
  await expect(sheet(page, 0)).toHaveAttribute("data-sheet", created[0]);
  // (Not scrolled into view: Firefox puts the middle of a sheet taller than
  // the window there, and its beginning under the bars.)
  const box = (await sheet(page, 0).boundingBox())!;
  await penStroke(page, path({ x: box.x + 100, y: box.y + 150 }, { x: box.x + 300, y: box.y + 160 }));
  await expect(strokes(sheet(page, 0))).toHaveCount(1);
  await expect(page.getByRole("toolbar", { name: "Notizbuch" }).getByRole("status")).toHaveText("Gespeichert", { timeout: 10_000 });
  await page.reload();
  await expect(strokes(sheet(page, 0))).toHaveCount(1, { timeout: 30_000 });
});

test("notebooks on the phone: sheets fit the width, the overview opens over them", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The phone layout.");
  const { create } = await setup(page);
  const id = await create(`Telefon ${Date.now()}`, "notebook");
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".notebook-sheet")).toHaveCount(1, { timeout: 30_000 });
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  const box = (await sheet(page, 0).boundingBox())!;
  expect(box.width).toBeLessThanOrEqual(width);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  await page.getByRole("toolbar", { name: "Notizbuch" }).getByRole("button", { name: "Blattübersicht" }).click();
  const thumbs = page.getByRole("navigation", { name: "Blattübersicht" });
  await expect(thumbs).toBeVisible();

  // The menus and the colour picker are bottom sheets with a title; a tap beside closes them.
  const isSheet = async (dialog: ReturnType<Page["locator"]>) => {
    await expect(dialog.getByRole("heading").first()).toBeVisible();
    await expect.poll(async () => Math.round((await dialog.boundingBox())!.width)).toBe(width);
  };
  const beside = () => page.touchscreen.tap(width / 2, 30);
  await thumbs.getByRole("button", { name: "Aktionen für Blatt 1" }).click();
  const menu = page.getByRole("dialog", { name: "Blatt 1" });
  await isSheet(menu);
  expect((await menu.getByRole("menuitem", { name: "Duplizieren" }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(menu.getByRole("menuitem", { name: "Löschen", exact: true })).toBeInViewport({ ratio: 1 });
  // The rarer entries take the sheet's place, with a way back.
  await menu.getByRole("menuitem", { name: "Mehr …" }).tap();
  const level = page.getByRole("dialog", { name: "Mehr", exact: true });
  await isSheet(level);
  await expect(level.getByRole("menuitem", { name: "Papier ändern …" })).toBeVisible();
  await level.getByRole("menuitem", { name: "Zurück", exact: true }).tap();
  await expect(menu.getByRole("menuitem", { name: "Mehr …" })).toBeVisible();
  // Escape (a keyboard at the phone, Android's back) goes the same way first.
  await menu.getByRole("menuitem", { name: "Mehr …" }).tap();
  await expect(level).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu.getByRole("menuitem", { name: "Mehr …" })).toBeFocused();
  await beside();
  await expect(menu).toHaveCount(0);
  await page.getByRole("toolbar", { name: "Notizbuch" }).getByRole("button", { name: "Blattübersicht" }).click();
  await expect(thumbs).toBeHidden();
  await page.getByRole("toolbar", { name: "Schreibwerkzeuge" }).getByRole("button", { name: "Eigene Farbe" }).click();
  const picker = page.getByRole("dialog", { name: "Eigene Farbe" });
  await isSheet(picker);
  expect(Math.round((await picker.getByRole("slider", { name: "Farbton" }).boundingBox())!.height)).toBeGreaterThanOrEqual(44);
  await beside();
  await expect(picker).toHaveCount(0);
});

// On phones a panel is a sheet with its title, as wide as the phone, on the
// bottom edge (or above the keyboard).
async function expectSheet(page: Page, dialog: Locator, title: string, bottom = page.viewportSize()!.height) {
  await expect(dialog).toHaveClass(/modal-sheet/);
  await expect(dialog.getByRole("heading", { name: title, exact: true })).toBeVisible();
  await expect(async () => {
    const box = (await dialog.boundingBox())!;
    expect(Math.abs(box.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.width - page.viewportSize()!.width)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.y + box.height - bottom)).toBeLessThanOrEqual(1);
  }).toPass({ timeout: 5000 });
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
}
// What is smaller than 44 px to a finger, the invisible area around it counted.
const smallTargets = (dialog: Locator) =>
  dialog.locator(".ink-panel").evaluate((panel) =>
    [...panel.querySelectorAll<HTMLElement>("button, input, .fp-select")].flatMap((el) => {
      const box = el.getBoundingClientRect();
      const around = getComputedStyle(el, "::after");
      const more = (side: string) => (around.content !== "none" && around.position === "absolute" ? Math.max(0, -parseFloat(side) || 0) : 0);
      const width = box.width + more(around.left) + more(around.right);
      const height = box.height + more(around.top) + more(around.bottom);
      return width < 43.5 || height < 43.5 ? [`${el.getAttribute("aria-label") || el.textContent}: ${width} × ${height}`] : [];
    }),
  );

test("the pen settings open under the gear and inside the window, wherever the toolbar wraps it", async ({ page }, info) => {
  const { create } = await setup(page);
  const id = await create(`Einstellungen ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, id);
  // Without the sidebar the gear wraps to the start of the second row (it
  // used to open 264 px to its left, off the screen); on the phone it sits
  // at the right edge of a scrolled bar.
  if (info.project.name === "desktop") await page.getByRole("button", { name: "Navigation schließen", exact: true }).click();
  const gear = tools.getByRole("button", { name: "Stifteinstellungen" });
  await gear.click();
  // On phones it is the sheet of the tool in hand.
  const phone = info.project.name === "mobile";
  const menu = page.getByRole("dialog", { name: phone ? "Stift" : "Stifteinstellungen", exact: true });
  await expect(menu.getByText("Formen beim Halten begradigen")).toBeVisible();
  await expect(menu.getByRole("switch", { name: "Formen beim Halten begradigen" })).toHaveAttribute("aria-checked", "true");
  if (phone) return expectSheet(page, menu, "Stift");
  const view = page.viewportSize()!;
  const at = (await gear.boundingBox())!;
  const box = (await menu.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  expect(box.y + box.height).toBeLessThanOrEqual(view.height);
  expect(Math.abs(box.y - (at.y + at.height))).toBeLessThan(16);
  expect(box.x).toBeLessThanOrEqual(at.x + at.width);
  expect(box.x + box.width).toBeGreaterThanOrEqual(at.x);
});

test("tool panels: tap the pen again, favourites, eraser kinds and clearing the page", async ({ page }, info) => {
  const { create } = await setup(page);
  const id = await create(`Panels ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, id);
  const pen = tools.getByRole("radio", { name: "Stift", exact: true });
  await expect(pen).toHaveAttribute("aria-checked", "true");
  // Tapping the pen in hand again opens its panel.
  await pen.click();
  const panel = page.getByRole("dialog", { name: "Stift" });
  await expect(panel.getByRole("slider", { name: "Strichstärke" })).toBeVisible();
  await panel.getByRole("radio", { name: "Farbe Rot", exact: true }).click();
  await panel.getByRole("radio", { name: "Breit" }).click();
  await expect(panel.getByText("3,2 pt")).toBeVisible();
  // Kept as a favourite: a chip in the toolbar row too.
  const keep = panel.getByRole("button", { name: "Als Lieblingsstift speichern" });
  await keep.click();
  // That button is off now: the new favourite has the focus.
  await expect(keep).toBeDisabled();
  await expect(panel.getByRole("button", { name: /^Lieblingsstift 4:/ })).toBeFocused();
  // (The panel's head lists the favourites too: the toolbar's own group. On
  // phones the panel is a sheet, and the toolbar behind it is not for
  // screen readers meanwhile.)
  const row = page.locator('.ink-toolbar > [role="group"][aria-label="Lieblingsstifte"]');
  await expect(row.getByRole("button", { name: /Lieblingsstift 4: Stift, Rot, 3,2 pt/, includeHidden: true })).toHaveAttribute("aria-pressed", "true");
  // Removed again in the list; the sheet is called after what it shows.
  await panel.getByRole("button", { name: "Lieblingsstifte bearbeiten" }).click();
  const list = info.project.name === "mobile" ? page.getByRole("dialog", { name: "Lieblingsstifte" }) : panel;
  // By keyboard: the list takes the focus. A row that moves up keeps it, at
  // the top, where "nach vorne" is off, on the button beside; the row that
  // leaves hands it to the next one, and "Fertig" leads back to the pencil.
  await expect(list.locator(".ink-panel-favs button:focus")).toHaveCount(1);
  if (info.project.name === "mobile") expect(await smallTargets(list)).toEqual([]);
  const rows = list.locator(".ink-panel-favs li");
  const count = await rows.count();
  const name = "Stift, Rot, 3,2 pt";
  const up = list.getByRole("button", { name: `${name} nach vorne` });
  await up.focus();
  for (let i = count - 2; i > 0; i--) {
    await page.keyboard.press("Enter");
    await expect(rows.nth(i).getByRole("button", { name: `${name} nach vorne` })).toBeFocused();
  }
  await page.keyboard.press("Enter");
  await expect(rows.first().getByRole("button", { name: `${name} nach hinten` })).toBeFocused();
  await list.getByRole("button", { name: `${name} entfernen` }).focus();
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(count - 1);
  await expect(rows.first().getByRole("button", { name: /entfernen$/ })).toBeFocused();
  await list.getByRole("button", { name: "Fertig" }).focus();
  await page.keyboard.press("Enter");
  await expect(panel.getByRole("button", { name: "Lieblingsstifte bearbeiten" })).toBeFocused();
  await expect(panel.getByRole("slider", { name: "Strichstärke" })).toBeVisible();
  await expect(row.getByRole("button", { name: /Lieblingsstift 4/, includeHidden: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  // A stroke, then the eraser's panel: "Nur Textmarker" leaves pen ink alone, "Seite leeren" takes it.
  const sheetBox = (await page.locator(".notebook-sheet").first().boundingBox())!;
  await page.mouse.move(sheetBox.x + 100, sheetBox.y + 150);
  await page.mouse.down();
  await page.mouse.move(sheetBox.x + 300, sheetBox.y + 160, { steps: 8 });
  await page.mouse.up();
  const lines = strokes(sheet(page, 0));
  await expect(lines).toHaveCount(1);
  const eraser = tools.getByRole("radio", { name: "Radierer", exact: true });
  await eraser.click();
  await eraser.click();
  const eraserPanel = page.getByRole("dialog", { name: "Radierer" });
  await eraserPanel.getByRole("radio", { name: "Nur Textmarker" }).click();
  await page.keyboard.press("Escape");
  await expect(eraserPanel).toHaveCount(0);
  await page.mouse.move(sheetBox.x + 200, sheetBox.y + 120);
  await page.mouse.down();
  await page.mouse.move(sheetBox.x + 200, sheetBox.y + 200, { steps: 8 });
  await page.mouse.up();
  await expect(lines).toHaveCount(1);
  await eraser.click();
  await eraserPanel.getByRole("button", { name: "Seite leeren …" }).click();
  await eraserPanel.getByRole("button", { name: "Seite leeren", exact: true }).click();
  await expect(lines).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(eraserPanel).toHaveCount(0);
  await tools.getByRole("button", { name: "Rückgängig" }).click();
  await expect(lines).toHaveCount(1);
});

test("phones: a tool's panel is a sheet with the tool's name; a tap beside, back and dragging down close it", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const errors = pageErrors(page);
  const { create } = await setup(page);
  const id = await create(`Stiftblatt ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, id);
  const tool = (name: string) => tools.getByRole("radio", { name, exact: true });
  const panel = (name: string) => page.getByRole("dialog", { name, exact: true });
  const width = page.viewportSize()!.width;

  // The pen in hand, tapped again: all of it big enough for a finger.
  await tool("Stift").tap();
  await expectSheet(page, panel("Stift"), "Stift");
  expect(await smallTargets(panel("Stift"))).toEqual([]);
  // The own colour opens inside the sheet, its hue is as easy to hit.
  const own = panel("Stift").getByRole("button", { name: "Eigene Farbe …", exact: true });
  const hue = panel("Stift").getByRole("slider", { name: "Farbton" });
  await own.tap();
  await expect(hue).toBeVisible();
  expect(await smallTargets(panel("Stift"))).toEqual([]);
  await own.tap();
  await expect(hue).toHaveCount(0);
  await page.touchscreen.tap(width / 2, 30);
  await expect(panel("Stift")).toHaveCount(0);

  // The phone's back.
  await tool("Stift").tap();
  await expectSheet(page, panel("Stift"), "Stift");
  await page.goBack();
  await expect(panel("Stift")).toHaveCount(0);
  await expect(tool("Stift")).toBeVisible();

  // Dragged down by its handle.
  await tool("Stift").tap();
  await expectSheet(page, panel("Stift"), "Stift");
  const handle = (await page.locator(".modal-sheet > .sheet-handle").boundingBox())!;
  const x = handle.x + handle.width / 2;
  await touchDrag(page, { x, y: handle.y + 4 }, { x, y: handle.y + 484 });
  await expect(panel("Stift")).toHaveCount(0);

  // A favourite of another tool: the same sheet with that tool's name.
  await tool("Stift").tap();
  await panel("Stift").getByRole("button", { name: /^Lieblingsstift 3: Textmarker/ }).tap();
  await expectSheet(page, panel("Textmarker"), "Textmarker");
  await panel("Textmarker").getByRole("button", { name: "Schließen", exact: true }).tap();
  await expect(panel("Textmarker")).toHaveCount(0);
  await expect(tool("Textmarker")).toHaveAttribute("aria-checked", "true");

  // The other tools; the lasso has the pen settings alone, under the gear.
  for (const name of ["Radierer", "Formen"]) {
    await tool(name).tap();
    await tool(name).tap();
    await expectSheet(page, panel(name), name);
    expect(await smallTargets(panel(name))).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(panel(name)).toHaveCount(0);
  }
  await tool("Lasso").tap();
  await tools.getByRole("button", { name: "Stifteinstellungen" }).tap();
  await expectSheet(page, panel("Stifteinstellungen"), "Stifteinstellungen");
  expect(errors).toEqual([]);
});

test("phones: a colour of one's own is picked in the pen's sheet, above the keyboard too", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  await fakeIosKeyboard(page);
  const { create } = await setup(page);
  const id = await create(`Stiftfarbe ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, id);
  await tools.getByRole("radio", { name: "Stift", exact: true }).tap();
  const panel = page.getByRole("dialog", { name: "Stift", exact: true });
  await expectSheet(page, panel, "Stift");
  const plus = panel.getByRole("button", { name: "Eigene Farbe …" });
  const picker = panel.getByRole("dialog", { name: "Eigene Farbe" });

  await plus.tap();
  await expect(picker).toBeInViewport({ ratio: 1 });
  // Across the colour area downwards: the colour changes, the sheet stays.
  const area = (await picker.getByRole("slider", { name: "Sättigung und Helligkeit" }).boundingBox())!;
  const x = area.x + area.width * 0.7;
  await touchDrag(page, { x, y: area.y + 10 }, { x, y: area.y + 82 });
  await expect(panel.getByText("#1F1F1F")).toHaveCount(0);
  await expectSheet(page, panel, "Stift");

  // The hex value by keyboard: the sheet stands on it.
  const hex = picker.getByRole("textbox");
  await hex.tap();
  await keyboard(page, 300);
  await expectSheet(page, panel, "Stift", page.viewportSize()!.height - 300);
  await hex.fill("#c2255c");
  await hex.press("Enter");
  await expect(panel.getByText("#C2255C")).toBeVisible();

  // Escape and back close the picker before the sheet.
  await hex.press("Escape");
  await expect(picker).toHaveCount(0);
  await keyboard(page, 0);
  await expect(panel.getByRole("radio", { name: "Eigene Farbe #c2255c" })).toHaveAttribute("aria-checked", "true");
  await plus.tap();
  await expect(picker).toBeVisible();
  await page.goBack();
  await expect(picker).toHaveCount(0);
  await expect(panel).toBeVisible();
  await page.goBack();
  await expect(panel).toHaveCount(0);
});

test("phones: the text tool's sheet opens while a text is being typed, which is kept", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  await fakeIosKeyboard(page);
  const { create } = await setup(page);
  const id = await create(`Textblatt ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, id);
  const text = tools.getByRole("radio", { name: "Text", exact: true });
  await text.tap();
  const box = (await sheet(page, 0).boundingBox())!;
  await page.mouse.click(box.x + 60, box.y + 80);
  await page.keyboard.type("Hallo");
  await keyboard(page, 300);
  await text.tap();
  const panel = page.getByRole("dialog", { name: "Text", exact: true });
  await expect(panel.getByRole("slider", { name: "Schriftgröße" })).toBeVisible();
  await expect(sheet(page, 0).locator(".ink-strokes text")).toHaveText("Hallo");
  // The field is gone, and the keyboard with it.
  await keyboard(page, 0);
  await expectSheet(page, panel, "Text");
  expect(await smallTargets(panel)).toEqual([]);
  await panel.getByRole("radio", { name: /Instrument Serif/ }).tap();
  await expect(panel.getByRole("radio", { name: /Instrument Serif/ })).toHaveAttribute("aria-checked", "true");
  await panel.getByRole("button", { name: "Schließen", exact: true }).tap();
  await expect(panel).toHaveCount(0);
  // New text takes it.
  const now = (await sheet(page, 0).boundingBox())!;
  await page.mouse.click(now.x + 60, now.y + 180);
  await page.keyboard.type("Serif");
  await page.keyboard.press("Enter");
  await expect(sheet(page, 0).locator(".ink-strokes text").nth(1)).toHaveAttribute("font-family", /Instrument Serif/);
});

test("screenshots: iPad and desktop, light and dark", async ({ page }, info) => {
  test.skip(!shots || info.project.name !== "desktop", "Only when screenshots are asked for.");
  test.setTimeout(240_000);
  const { create, command } = await setup(page);
  for (const scheme of ["light", "dark"] as const)
    for (const [name, viewport] of [
      ["ipad", { width: 1024, height: 1366 }],
      ["desktop", { width: 1440, height: 900 }],
    ] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(viewport);
      const id = await create(`Physik – Mechanik`, "notebook");
      // Dark paper with a grid in the dark screenshots.
      if (scheme === "dark") await command({ action: "notebook.paper", pageId: id, paper: { color: "dark", template: "grid" } });
      await command({ action: "notebook.sheet.add", pageId: id, paper: { template: "cornell" } });
      await openNotebook(page, id, 2);
      const controls = page.getByRole("toolbar", { name: "Notizbuch" });
      const thumbs = page.getByRole("navigation", { name: "Blattübersicht" });
      if (!(await thumbs.isVisible())) await controls.getByRole("button", { name: "Blattübersicht" }).click();
      await thumbs.getByRole("button", { name: "Blatt 1", exact: true }).click();
      await expect(controls.getByText("Blatt 1 von 2")).toBeVisible();
      const tools = page.getByRole("toolbar", { name: "Schreibwerkzeuge" });
      const box = (await sheet(page, 0).boundingBox())!;
      const s = box.width / 595;
      await tools.getByRole("radio", { name: "Textmarker", exact: true }).click();
      await penStroke(page, path({ x: box.x + 96 * s, y: box.y + 108 * s }, { x: box.x + 300 * s, y: box.y + 108 * s }, 8).map((p) => ({ ...p, y: box.y + 110 * s })));
      await tools.getByRole("radio", { name: "Stift", exact: true }).click();
      await tools.getByRole("radio", { name: "Farbe Blau", exact: true }).click();
      for (let line = 0; line < 4; line++)
        await penStroke(page, path({ x: box.x + 100 * s, y: box.y + (150 + line * 40.5) * s }, { x: box.x + (330 + line * 30) * s, y: box.y + (152 + line * 40.5) * s }, 26));
      await tools.getByRole("radio", { name: "Text", exact: true }).click();
      await page.mouse.click(box.x + 100 * s, box.y + 86 * s);
      await page.keyboard.type("Newton: F = m · a");
      await page.keyboard.press("Enter");
      await expect(controls.getByRole("status")).toHaveText("Gespeichert", { timeout: 10_000 });
      await tools.getByRole("radio", { name: "Stift", exact: true }).click();
      await page.screenshot({ path: `${shots}/notebook-${name}-${scheme}.png` });
    }
  // A drawing block in a document, and the paper dialog.
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1440, height: 900 });
  const doc = await create("Besprechung", "document");
  await page.goto(`/#page=${doc}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.click();
  await page.keyboard.type("Skizze vom Whiteboard:");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/zeichnen");
  await page.keyboard.press("Enter");
  const block = page.locator(".ink-block");
  await expect(block.locator(".ink-layer")).toHaveCount(1, { timeout: 15_000 });
  const area = (await block.locator(".ink-block-surface").boundingBox())!;
  await penStroke(page, path({ x: area.x + 60, y: area.y + 70 }, { x: area.x + 380, y: area.y + 90 }, 30));
  await penStroke(page, path({ x: area.x + 60, y: area.y + 140 }, { x: area.x + 300, y: area.y + 150 }, 30));
  await page.screenshot({ path: `${shots}/notebook-draw-block-desktop-light.png` });
});

test("pictures and stickers: upload, frame (resize, front/back), sticker panel, saved and back after a reload", async ({ page }) => {
  const { create } = await setup(page);
  const id = await create("Bilderheft", "notebook");
  await openNotebook(page, id);
  // A picture from a file: a 2 × 2 PNG.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==", "base64");
  await page.getByRole("button", { name: "Bild oder Sticker einfügen" }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Bild aus Datei …" }).click();
  await (await chooser).setFiles({ name: "punkt.png", mimeType: "image/png", buffer: png });
  const pictures = sheet(page, 0).locator(".ink-strokes [data-image] image");
  await expect(pictures).toHaveCount(1);
  // In its frame: the bar offers crop, order, opacity, duplicate, delete.
  await expect(page.getByRole("button", { name: "Zuschneiden", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Duplizieren" }).click();
  await expect(pictures).toHaveCount(2);
  await page.keyboard.press("Delete");
  await expect(pictures).toHaveCount(1);
  // A built-in sticker.
  await page.getByRole("button", { name: "Bild oder Sticker einfügen" }).click();
  await page.getByRole("menuitem", { name: "Sticker …" }).click();
  await page.getByRole("dialog", { name: "Sticker" }).getByRole("button", { name: "Herz" }).click();
  await expect(sheet(page, 0).locator(".ink-strokes [data-image]")).toHaveCount(2);
  await expect(page.locator(".notebook-status")).toHaveText("Gespeichert", { timeout: 15_000 });
  await page.reload();
  await expect(sheet(page, 0).locator(".ink-strokes [data-image]")).toHaveCount(2, { timeout: 30_000 });
});

test("page overview: bookmark, filter, select and delete with undo, contents, presenting", async ({ page }, info) => {
  test.skip(info.project.name.includes("mobile"), "desktop layout");
  const { command, create } = await setup(page);
  const id = await create("Übersicht", "notebook");
  await command({ action: "notebook.sheet.add", pageId: id, count: 5 });
  await openNotebook(page, id, 6);
  await page.getByRole("button", { name: "Alle Blätter und Inhalt" }).click();
  const overview = page.getByRole("dialog", { name: "Blattübersicht" });
  await expect(overview.locator(".notebook-cell")).toHaveCount(6);
  // Bookmark sheet 2 and filter.
  await overview.locator('.notebook-cell[data-index="1"]').hover();
  await overview.getByRole("button", { name: "Blatt 2 als Lesezeichen" }).click();
  await overview.getByRole("button", { name: "Nur Lesezeichen" }).click();
  await expect(overview.locator(".notebook-cell")).toHaveCount(1);
  await overview.getByRole("button", { name: "Nur Lesezeichen" }).click();
  // Select sheets 3–5 with Shift, delete, undo.
  await overview.getByRole("button", { name: "Auswählen" }).click();
  await overview.locator('.notebook-cell[data-index="2"] .notebook-cell-open').click();
  await overview.locator('.notebook-cell[data-index="4"] .notebook-cell-open').click({ modifiers: ["Shift"] });
  await expect(overview.getByText("3 ausgewählt")).toBeVisible();
  // Paper for the three: the dialog says so and changes only them.
  await overview.getByRole("button", { name: "Papier …" }).click();
  const paperDialog = page.getByRole("dialog", { name: "Papier" });
  await expect(paperDialog.getByText("3 Blätter", { exact: true })).toBeVisible();
  await paperDialog.getByText("Gepunktet", { exact: true }).click();
  await paperDialog.getByRole("button", { name: "Übernehmen" }).click();
  await expect(paperDialog).toHaveCount(0);
  const papers = (await (await page.request.get(`/api/pages/${id}`)).json()).notebook.sheets.map((s: { paper?: unknown }) => s.paper);
  expect(papers.slice(2, 5)).toEqual([{ template: "dotted" }, { template: "dotted" }, { template: "dotted" }]);
  expect(papers[1]).toEqual({});
  await overview.getByRole("button", { name: "Löschen" }).click();
  await expect(overview.locator(".notebook-cell")).toHaveCount(3);
  // The notice's undo, not the ink toolbar's.
  await page.getByRole("status").filter({ hasText: "3 Blätter gelöscht." }).getByRole("button", { name: "Rückgängig" }).click();
  await expect(overview.locator(".notebook-cell")).toHaveCount(6);
  // Keyboard reorder: Alt+→ moves sheet 1 behind sheet 2.
  await overview.getByRole("button", { name: "Fertig" }).click();
  await overview.locator('.notebook-cell[data-index="0"] .notebook-cell-open').focus();
  await page.keyboard.press("Alt+ArrowRight");
  await expect(overview.locator('.notebook-cell[data-index="0"]')).toHaveAttribute("data-sheet", /./);
  // Contents.
  await overview.getByRole("tab", { name: "Inhalt" }).click();
  await overview.getByRole("button", { name: /als Kapitel/ }).click();
  await page.getByLabel("Titel des Kapitels").fill("Einleitung");
  await page.getByRole("button", { name: "Hinzufügen" }).click();
  await expect(overview.getByRole("button", { name: /^Einleitung \d+$/ })).toBeVisible();
  await page.keyboard.press("Escape");
  // Presenting: full screen view, next sheet, Escape ends.
  await page.getByRole("button", { name: "Präsentieren" }).click();
  const show = page.locator(".notebook-presentation");
  await expect(show).toBeVisible();
  // It starts at the sheet in view; Home goes to the first.
  await page.keyboard.press("Home");
  await expect(show.locator(".notebook-presentation-count")).toHaveText("1 / 6");
  await page.keyboard.press("PageDown");
  await expect(show.locator(".notebook-presentation-count")).toHaveText("2 / 6");
  // Space turns the sheet, but presses a button of the bar that has the focus.
  await page.keyboard.press("Space");
  await expect(show.locator(".notebook-presentation-count")).toHaveText("3 / 6");
  // Brought there by the keyboard: a button that only got the focus from a
  // script does not count as that in Firefox (:focus-visible).
  const back = show.getByRole("button", { name: "Vorheriges Blatt" });
  await expect(async () => {
    await page.keyboard.press("Tab");
    await expect(back).toBeFocused({ timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await page.keyboard.press("Enter");
  await expect(show.locator(".notebook-presentation-count")).toHaveText("2 / 6");
  await page.keyboard.press("Escape");
  await expect(show).toHaveCount(0);
});

test("notebook: shapes snap when holding, stay editable, and the ruler straightens strokes", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Pen input runs on the desktop project.");
  const errors = pageErrors(page);
  const { create } = await setup(page);
  const id = await create(`Formen ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, id);
  const box = (await sheet(page, 0).boundingBox())!;
  // A rough rectangle, held at the end: a rectangle shape.
  const ring = [
    { x: box.x + 80, y: box.y + 100 },
    { x: box.x + 300, y: box.y + 104 },
    { x: box.x + 298, y: box.y + 220 },
    { x: box.x + 82, y: box.y + 218 },
    { x: box.x + 81, y: box.y + 102 },
  ];
  await page.mouse.move(ring[0].x, ring[0].y);
  await page.mouse.down();
  for (const p of ring.slice(1)) await page.mouse.move(p.x, p.y, { steps: 8 });
  await page.waitForTimeout(800);
  await page.mouse.up();
  // ("Gespeichert" stands there from the start: what the server has decides.)
  const data = await (await page.request.get(`/api/pages/${id}`)).json();
  const surface = data.notebook.sheets[0].id;
  await expect.poll(async () => (await (await page.request.get(`/api/pages/${id}`)).json()).notebook.sheets[0].ink?.pages?.[surface]?.[0]?.shape?.kind, { timeout: 10_000 }).toBe("rect");
  // The lasso picks it with a tap; the bar fills it.
  await tools.getByRole("radio", { name: "Lasso" }).click();
  await page.mouse.click(box.x + 190, box.y + 102);
  const bar = page.getByRole("toolbar", { name: "Form bearbeiten" });
  await expect(bar).toBeVisible();
  await bar.getByRole("button", { name: "Füllung" }).click();
  await bar.getByRole("button", { name: "Füllung Rot", exact: true }).click();
  await expect.poll(async () => (await (await page.request.get(`/api/pages/${id}`)).json()).notebook.sheets[0].ink.pages[surface][0].shape.fill, { timeout: 10_000 }).toBe("#e03131");
  // The ruler: a wavy stroke along its top edge becomes straight.
  await tools.getByRole("radio", { name: "Stift", exact: true }).click();
  await tools.getByRole("button", { name: "Lineal einblenden" }).click();
  const ruler = (await page.locator(".ink-ruler-body rect").boundingBox())!;
  const y = ruler.y - 6;
  await page.mouse.move(ruler.x + 40, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(ruler.x + 40 + i * 15, y - Math.sin(i) * 6);
  await expect(page.locator(".ink-measure").filter({ hasText: "cm" })).toBeVisible();
  await page.mouse.up();
  await expect.poll(async () => {
    const d = await (await page.request.get(`/api/pages/${id}`)).json();
    const items = d.notebook.sheets[0].ink.pages[surface];
    const ys = items[items.length - 1].points.filter((_: number, i: number) => i % 3 === 1);
    return items.length === 2 && Math.max(...ys) - Math.min(...ys) < 0.5;
  }, { timeout: 10_000 }).toBe(true);
  await tools.getByRole("button", { name: "Lineal ausblenden" }).click();
  // The shape tool's panel (tap the tool again): kind, fill, line style; then drag.
  await tools.getByRole("radio", { name: "Formen" }).click();
  await tools.getByRole("radio", { name: "Formen" }).click();
  const panel = page.getByRole("dialog", { name: "Formen" });
  await panel.getByRole("radio", { name: "Ellipse" }).click();
  await panel.getByRole("switch", { name: "Füllen" }).click();
  await panel.getByRole("radio", { name: "Gestrichelt" }).click();
  await panel.getByRole("button", { name: "Schließen" }).click();
  await page.mouse.move(box.x + 120, box.y + 320);
  await page.mouse.down();
  await page.mouse.move(box.x + 260, box.y + 400, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => {
    const d = await (await page.request.get(`/api/pages/${id}`)).json();
    const items = d.notebook.sheets[0].ink.pages[surface];
    const last = items[items.length - 1];
    return `${last.shape?.kind} ${!!last.shape?.fill} ${last.shape?.dash}`;
  }, { timeout: 10_000 }).toBe("ellipse true dash");
  expect(errors).toEqual([]);
});

test("text: edit an existing box's look while typing and for a lasso selection (mixed), each one undo step, kept after a reload", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Mouse input runs on the desktop project.");
  const { create } = await setup(page);
  const id = await create(`Text ${Date.now()}`, "notebook");
  const tools = await openNotebook(page, id);
  const controls = page.getByRole("toolbar", { name: "Notizbuch" });
  const box = (await sheet(page, 0).boundingBox())!;
  const texts = sheet(page, 0).locator(".ink-strokes text");
  // Two text boxes.
  await tools.getByRole("radio", { name: "Text", exact: true }).click();
  await page.mouse.click(box.x + 100, box.y + 120);
  await page.keyboard.type("Erste Zeile");
  await page.keyboard.press("Enter");
  await page.mouse.click(box.x + 100, box.y + 260);
  await page.keyboard.type("Zweite");
  await page.keyboard.press("Enter");
  await expect(texts).toHaveCount(2);
  // A tap on the first opens it with the style bar; bold and a face apply to the box.
  await page.mouse.click(box.x + 110, box.y + 125);
  const float = page.getByRole("toolbar", { name: "Textstil" });
  await expect(float).toBeVisible();
  await float.getByRole("button", { name: "Fett" }).click();
  await expect(page.locator(".ink-text-input")).toBeFocused();
  await float.getByRole("button", { name: /^Schrift:/ }).click();
  await page.getByRole("radio", { name: /Instrument Serif/ }).click();
  await page.locator(".ink-text-input").focus();
  await page.keyboard.press("Enter");
  await expect(texts.first()).toHaveAttribute("font-weight", "bold");
  await expect(texts.first()).toHaveAttribute("font-family", /Instrument Serif/);
  // Lasso both: the bar shows mixed bold; centring and bold apply to both, one undo step each.
  await tools.getByRole("radio", { name: "Lasso", exact: true }).click();
  await lasso(page, { x: box.x + 60, y: box.y + 80, width: 400, height: 240 });
  const bar = page.getByRole("toolbar", { name: "Auswahl" });
  await expect(bar.getByRole("button", { name: "Fett" })).toHaveAttribute("aria-pressed", "mixed");
  await bar.getByRole("button", { name: "Fett" }).click();
  await expect(texts.nth(1)).toHaveAttribute("font-weight", "bold");
  await bar.getByRole("button", { name: "Ausrichtung und Zeilenabstand" }).click();
  await page.getByRole("radio", { name: "Mitte" }).click();
  await expect(texts.first()).toHaveAttribute("text-anchor", "middle");
  await expect(texts.nth(1)).toHaveAttribute("text-anchor", "middle");
  await tools.getByRole("button", { name: "Rückgängig" }).click();
  await expect(texts.first()).not.toHaveAttribute("text-anchor", "middle");
  await expect(texts.nth(1)).toHaveAttribute("font-weight", "bold");
  await expect(controls.getByRole("status")).toHaveText("Gespeichert", { timeout: 10_000 });
  await page.reload();
  await expect(sheet(page, 0).locator(".ink-strokes text").nth(1)).toHaveAttribute("font-weight", "bold", { timeout: 30_000 });
});
