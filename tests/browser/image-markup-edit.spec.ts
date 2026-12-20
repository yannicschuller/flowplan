import { z } from "zod";
import { test, expect, type CDPSession, type Locator, type Page } from "@playwright/test";

// Markings stay editable after saving (#856 follow-up,
// modules/documents/ui/image-annotator.tsx, modules/documents/image-markup-edit.ts): a text and a
// rectangle are placed and saved; opened again, the select tool moves both,
// the corner handle makes the text larger, undo and redo take each step
// back and forth, and the text keeps its colour and line width through
// moving, resizing, saving and editing it again (double-click). The keyboard
// moves, deletes and lets go; on a phone a finger picks, moves (with
// pen-only drawing through the handle) and double-taps, and the handles are
// at least 44 px to hit.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.MARKUP_SCREENSHOTS || "";
type Point = { x: number; y: number };
// The photo: 1200 × 900 pixels.
const W = 1200,
  H = 900;
const GREEN = "#2f9e44";

async function photoPage(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Foto ${Date.now()}`, kind: "document" },
  });
  const pageId = (await created.json()).id;
  await page.goto("about:blank");
  const b64 = await page.evaluate(
    ([w, h]) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "#dbe9f6";
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = "#8aa5c2";
      for (let x = 0; x < w; x += 150) ctx.fillRect(x, 0, 2, h);
      return c.toDataURL("image/png").split(",")[1];
    },
    [W, H],
  );
  const upload = await page.request.post("/api/upload", {
    headers: { origin },
    multipart: { pageId, file: { name: "foto.png", mimeType: "image/png", buffer: Buffer.from(b64, "base64") } },
  });
  expect(upload.ok(), await upload.text()).toBe(true);
  const src = z.string().parse((await upload.json()).url);
  const { htmlState } = await import("../../modules/document-model/document-server");
  const generation = (await (await page.request.get(`/api/pages/${pageId}`)).json()).generation;
  const sync = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "document.sync", pageId, generation, update: Buffer.from(htmlState(`<p>Foto</p><img src="${src}" alt="foto.png"><p>Ende.</p>`)).toString("base64") },
  });
  expect(sync.ok()).toBe(true);
  return pageId;
}

// Opens the markup editor from the image bar (a tap on touch screens).
async function openMarkup(page: Page, mobile: boolean) {
  const image = page.getByLabel("Dokumentinhalt", { exact: true }).locator("img").first();
  await expect(image).toBeVisible({ timeout: 30_000 });
  const bar = page.getByRole("toolbar", { name: "Bild", exact: true });
  if (mobile) {
    if (!(await bar.isVisible())) {
      await page.waitForTimeout(600);
      await image.tap();
    }
  } else await image.hover();
  await expect(bar).toBeVisible();
  await bar.getByRole("button", { name: "Bild markieren" }).click();
  const dialog = page.getByRole("dialog", { name: "Bild markieren" });
  const canvas = dialog.getByLabel("Bild zum Markieren").and(dialog.locator("canvas[width]"));
  await expect(canvas).toBeVisible();
  // Measured only once the canvas has its size and the dialog has scaled
  // in (globals.css: modal-in starts at --motion-scale, 98 %). Measured in
  // the first frame, the box was 2 % small and pulled towards the dialog's
  // centre: 696 px read as 682.08, so 120 screen pixels were expected as
  // 211.1 image pixels instead of 206.9 (#1249), and a text placed at
  // x 200 landed at 208 (0.02 × 348 px to the centre ÷ fit 0.58 = 12 px
  // too far right of the 196 the shrunken box gave).
  await expect(canvas).toHaveAttribute("style", /width/);
  await canvas.evaluate((el) => Promise.allSettled((el.closest(".modal")?.getAnimations() ?? []).map((a) => a.finished)).then(() => undefined));
  await expect(dialog).toHaveCSS("scale", "none"); // modal-in scales the canvas and its screen coordinates.
  const box = (await canvas.boundingBox())!;
  const fit = box.width / W;
  const screen = (p: Point) => ({ x: box.x + p.x * fit, y: box.y + p.y * fit });
  return { image, dialog, canvas, box, fit, screen };
}

const markings = async (image: Locator) => z.array(z.looseObject({ type: z.string(), color: z.string(), width: z.number(), at: z.tuple([z.number(), z.number()]).optional(), text: z.string().optional(), size: z.number().optional(), from: z.tuple([z.number(), z.number()]).optional(), to: z.tuple([z.number(), z.number()]).optional() })).parse(JSON.parse((await image.getAttribute("data-annotations")) || "[]"));
const near = (got: number, want: number, tolerance: number, what: string) => expect(Math.abs(got - want), `${what}: ${got} ≈ ${want}`).toBeLessThan(tolerance);

async function save(dialog: Locator) {
  await dialog.getByRole("button", { name: "Speichern" }).click();
  await expect(dialog).toHaveCount(0);
}

async function mouseDrag(page: Page, from: Point, to: Point) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

async function tap(cdp: CDPSession, p: Point) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
async function finger(cdp: CDPSession, from: Point, to: Point) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x, y: from.y }] });
  for (let i = 1; i <= 10; i++)
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + ((to.x - from.x) * i) / 10, y: from.y + ((to.y - from.y) * i) / 10 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
const centre = async (locator: Locator) => {
  const b = (await locator.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

test("move, resize and edit text and a rectangle after saving, with undo (#856)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The mouse and the keyboard; touch below.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const pageId = await photoPage(page);
  await page.goto(`/#page=${pageId}`);

  // 1. A green text in the widest line, and a rectangle.
  let m = await openMarkup(page, false);
  await m.dialog.getByRole("radio", { name: `Farbe ${GREEN}` }).click();
  await m.dialog.getByRole("radio", { name: "Strichstärke 4" }).click();
  await m.dialog.getByRole("radio", { name: "Text", exact: true }).click();
  const at = m.screen({ x: 200, y: 200 });
  await page.mouse.click(at.x, at.y);
  const field = m.dialog.getByLabel("Text auf dem Bild");
  await expect(field).toBeFocused();
  // The field shows the text in its colour.
  await expect(field).toHaveCSS("color", "rgb(47, 158, 68)");
  await field.fill("Hallo");
  await field.press("Enter");
  // Placed, the text stays selected: its frame and handles.
  await expect(m.dialog.locator(".annotator-frame")).toBeVisible();
  await expect(m.dialog.getByRole("button", { name: "Textgröße ändern (Pfeiltasten)" })).toBeVisible();
  await m.dialog.getByRole("radio", { name: "Rechteck" }).click();
  await expect(m.dialog.locator(".annotator-frame")).toHaveCount(0);
  await mouseDrag(page, m.screen({ x: 600, y: 400 }), m.screen({ x: 900, y: 700 }));
  await save(m.dialog);
  let saved = await markings(m.image);
  expect(saved.map((s) => s.type)).toEqual(["text", "rect"]);
  expect(saved[0]).toMatchObject({ color: GREEN, width: 4, text: "Hallo" });
  expect(saved[0].size).toBeUndefined();
  near(saved[0].at![0], 200, 2 / m.fit, "text x");
  near(saved[0].at![1], 200, 2 / m.fit, "text y");
  const rectFrom = saved[1].from!;

  // 2. Opened again: the select tool moves both.
  m = await openMarkup(page, false);
  await m.dialog.getByRole("radio", { name: "Auswählen" }).click();
  const textMark = m.dialog.getByRole("button", { name: /^Text „Hallo“ \(Markierung 1 von 2\)$/ });
  const rectMark = m.dialog.getByRole("button", { name: "Rechteck (Markierung 2 von 2)" });
  await expect(textMark).toHaveCount(1);
  const textStart = (await textMark.boundingBox())!;
  const rectStart = (await rectMark.boundingBox())!;
  // Grab the text in its middle and drag it 120 → and 60 ↓ (screen pixels).
  const grab = { x: textStart.x + textStart.width / 2, y: textStart.y + textStart.height / 2 };
  await mouseDrag(page, grab, { x: grab.x + 120, y: grab.y + 60 });
  await expect(textMark).toHaveAttribute("aria-pressed", "true");
  await expect(m.dialog.locator(".annotator-frame")).toBeVisible();
  // The rectangle by its left edge: 80 ←, 40 ↓.
  const edge = m.screen({ x: 600, y: 550 });
  await mouseDrag(page, edge, { x: edge.x - 80, y: edge.y + 40 });
  await expect(rectMark).toHaveAttribute("aria-pressed", "true");
  const rectMoved = (await rectMark.boundingBox())!;
  near(rectMoved.x - rectStart.x, -80, 2, "rectangle moved on screen");
  // 3. The text's corner handle: larger.
  await page.mouse.click(grab.x + 120, grab.y + 60);
  await expect(textMark).toHaveAttribute("aria-pressed", "true");
  const textMoved = (await textMark.boundingBox())!;
  near(textMoved.x - textStart.x, 120, 2, "text moved on screen");
  const corner = await centre(m.dialog.getByRole("button", { name: "Textgröße ändern (Pfeiltasten)" }));
  await mouseDrag(page, corner, { x: corner.x + textMoved.width / 2, y: corner.y + textMoved.height / 2 });
  const textLarger = (await textMark.boundingBox())!;
  expect(textLarger.width).toBeGreaterThan(textMoved.width * 1.3);
  near(textLarger.x, textMoved.x, 2, "the top left stays");
  if (shots) {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(300);
    await m.dialog.screenshot({ path: `${shots}/markup-selected-text-desktop-dark.png` });
    await page.mouse.click(edge.x - 80, edge.y + 40);
    await page.waitForTimeout(200);
    await m.dialog.screenshot({ path: `${shots}/markup-selected-rect-desktop-dark.png` });
    await page.emulateMedia({ colorScheme: "light" });
  }

  // 4. Undo: one step per resize and per move; redo brings them back.
  await page.keyboard.press("Control+z");
  near((await textMark.boundingBox())!.width, textMoved.width, 1, "resize undone");
  near((await textMark.boundingBox())!.x, textMoved.x, 1, "text still moved");
  await page.keyboard.press("Control+z");
  near((await rectMark.boundingBox())!.x, rectStart.x, 1, "rectangle move undone");
  await page.keyboard.press("Control+z");
  near((await textMark.boundingBox())!.x, textStart.x, 1, "text move undone");
  await page.keyboard.press("Control+Shift+z");
  await page.keyboard.press("Control+Shift+z");
  await page.keyboard.press("Control+Shift+z");
  near((await textMark.boundingBox())!.width, textLarger.width, 1, "resize redone");
  near((await rectMark.boundingBox())!.x, rectMoved.x, 1, "rectangle move redone");
  await save(m.dialog);

  // Saved in image pixels, the formatting kept.
  saved = await markings(m.image);
  expect(saved.map((s) => s.type)).toEqual(["text", "rect"]);
  expect(saved[0]).toMatchObject({ type: "text", color: GREEN, width: 4, text: "Hallo" });
  const size = saved[0].size!;
  expect(size).toBeGreaterThan(76 * 1.3); // 14 × unit 1.8 × (1 + 4/2) ≈ 76 before
  near(saved[0].at![0], 200 + 120 / m.fit, 2 / m.fit, "text x");
  near(saved[0].at![1], 200 + 60 / m.fit, 2 / m.fit, "text y");
  expect(saved[1]).toMatchObject({ type: "rect", color: GREEN, width: 4 });
  near(saved[1].from![0], rectFrom[0] - 80 / m.fit, 2 / m.fit, "rectangle x");
  near(saved[1].from![1], rectFrom[1] + 40 / m.fit, 2 / m.fit, "rectangle y");

  // 5. A double-click edits the text: in its colour and size; only the words change.
  m = await openMarkup(page, false);
  await m.dialog.getByRole("radio", { name: "Auswählen" }).click();
  // The toolbar's colour and width are others now – they must not reach the text.
  await m.dialog.getByRole("radio", { name: "Farbe #e03131" }).click();
  await m.dialog.getByRole("radio", { name: "Strichstärke 1" }).click();
  const word = await centre(m.dialog.getByRole("button", { name: /^Text „Hallo“/ }));
  await page.mouse.dblclick(word.x, word.y);
  const again = m.dialog.getByLabel("Text auf dem Bild");
  await expect(again).toBeFocused();
  await expect(again).toHaveValue("Hallo");
  await expect(again).toHaveCSS("color", "rgb(47, 158, 68)");
  near(parseFloat(await again.evaluate((el) => getComputedStyle(el).fontSize)), size * m.fit, 1, "field font size");
  await again.press("End");
  await again.pressSequentially(" Welt");
  await again.press("Enter");
  await save(m.dialog);
  const edited = await markings(m.image);
  expect(edited[0]).toEqual({ ...saved[0], text: "Hallo Welt" });
  expect(edited[1]).toEqual(saved[1]);

  // 6. The keyboard: Tab from marking to marking, Shift + arrow moves 10
  // screen pixels, Esc lets go (the dialog stays), Delete removes, undo.
  m = await openMarkup(page, false);
  const textKey = m.dialog.getByRole("button", { name: /^Text „Hallo Welt“/ });
  const rectKey = m.dialog.getByRole("button", { name: "Rechteck (Markierung 2 von 2)" });
  await textKey.focus();
  await expect(textKey).toHaveAttribute("aria-pressed", "true");
  for (let i = 0; i < 5 && !(await rectKey.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(rectKey).toBeFocused();
  await expect(rectKey).toHaveAttribute("aria-pressed", "true");
  await expect(textKey).toHaveAttribute("aria-pressed", "false");
  const before = (await rectKey.boundingBox())!;
  await page.keyboard.press("Shift+ArrowRight");
  await page.keyboard.press("ArrowDown");
  near((await rectKey.boundingBox())!.x - before.x, 10, 1, "Shift + →");
  near((await rectKey.boundingBox())!.y - before.y, 1, 1, "↓");
  await page.keyboard.press("Escape");
  await expect(m.dialog).toBeVisible();
  await expect(rectKey).toHaveAttribute("aria-pressed", "false");
  await expect(m.dialog.locator(".annotator-frame")).toHaveCount(0);
  await textKey.focus();
  await page.keyboard.press("Delete");
  await expect(m.dialog.locator(".annotator-mark")).toHaveCount(1);
  await page.keyboard.press("Control+z");
  await expect(m.dialog.locator(".annotator-mark")).toHaveCount(2);
  await save(m.dialog);
  const keyed = await markings(m.image);
  expect(keyed[0]).toEqual(edited[0]);
  near(keyed[1].from![0], edited[1].from![0] + 10 / m.fit, 1 / m.fit, "rectangle x by keys");
  // Arrow keys in a row are one undo step: opened again, nothing else changed.
  expect({ ...keyed[1], from: null, to: null }).toEqual({ ...edited[1], from: null, to: null });
  expect(errors).toEqual([]);
});

test("touch: a finger picks, moves and double-taps; pen-only moves through the handle; 44 px handles on a phone (#856)", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Touch on the phone layout.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const pageId = await photoPage(page);
  await page.goto(`/#page=${pageId}`);
  await page.evaluate(() => localStorage.setItem("flowplan-pen-only", "0"));
  const cdp = await page.context().newCDPSession(page);

  // A text and a rectangle, with a finger (without pen-only it draws).
  let m = await openMarkup(page, true);
  await m.dialog.getByRole("radio", { name: `Farbe ${GREEN}` }).click();
  await m.dialog.getByRole("radio", { name: "Text", exact: true }).click();
  await tap(cdp, m.screen({ x: 150, y: 150 }));
  const field = m.dialog.getByLabel("Text auf dem Bild");
  // The tap leaves the focus in the field (the keyboard opens).
  await expect(field).toBeFocused();
  await field.fill("Hi");
  await field.press("Enter");
  await m.dialog.getByRole("radio", { name: "Rechteck" }).click();
  await finger(cdp, m.screen({ x: 500, y: 400 }), m.screen({ x: 900, y: 750 }));
  await save(m.dialog);
  const first = await markings(m.image);
  expect(first.map((s) => s.type)).toEqual(["text", "rect"]);

  // Opened again: a tap on the rectangle's edge selects it; a drag moves it.
  m = await openMarkup(page, true);
  await m.dialog.getByRole("radio", { name: "Auswählen" }).click();
  const rectMark = m.dialog.getByRole("button", { name: "Rechteck (Markierung 2 von 2)" });
  const edge = m.screen({ x: 500, y: 575 });
  await tap(cdp, edge);
  await expect(rectMark).toHaveAttribute("aria-pressed", "true");
  // Each handle can be hit 44 × 44 px (its area reaches 22 px from its middle).
  for (const name of ["Markierung verschieben (Pfeiltasten)", "Größe ändern (Pfeiltasten)", "Markierung löschen"]) {
    const handle = m.dialog.getByRole("button", { name });
    const c = await centre(handle);
    const hits = await handle.evaluate(
      (el, c) =>
        [
          [-21, 0],
          [21, 0],
          [0, -21],
          [0, 21],
        ].every(([dx, dy]) => {
          const hit = document.elementFromPoint(c.x + dx, c.y + dy);
          return !!hit && (hit === el || el.contains(hit));
        }),
      c,
    );
    expect(hits, `${name}: 44 px to hit`).toBe(true);
  }
  if (shots) await page.screenshot({ path: `${shots}/markup-selected-rect-phone.png` });
  const rectStart = (await rectMark.boundingBox())!;
  await finger(cdp, edge, { x: edge.x + 40, y: edge.y + 30 });
  near((await rectMark.boundingBox())!.x - rectStart.x, 40, 3, "finger moves the rectangle");

  // A double-tap edits the text, in its colour.
  const textMark = m.dialog.getByRole("button", { name: /^Text „Hi“/ });
  const word = await centre(textMark);
  await tap(cdp, word);
  await expect(textMark).toHaveAttribute("aria-pressed", "true");
  if (shots) await page.screenshot({ path: `${shots}/markup-selected-text-phone.png` });
  // Two quick taps (the screenshot above may take longer than a double-tap).
  await tap(cdp, word);
  await tap(cdp, word);
  const again = m.dialog.getByLabel("Text auf dem Bild");
  await expect(again).toHaveValue("Hi");
  await expect(again).toBeFocused();
  await expect(again).toHaveCSS("color", "rgb(47, 158, 68)");
  await again.press("Enter");
  await save(m.dialog);
  const moved = await markings(m.image);
  near(moved[1].from![0], first[1].from![0] + 40 / m.fit, 3 / m.fit, "rectangle x");
  expect(moved[0]).toEqual(first[0]);

  // Pen-only drawing: a finger on the rectangle does not move it (it pans),
  // a tap still selects it, and the move handle takes the finger.
  await page.evaluate(() => localStorage.setItem("flowplan-pen-only", "1"));
  m = await openMarkup(page, true);
  await m.dialog.getByRole("radio", { name: "Auswählen" }).click();
  const rect2 = m.dialog.getByRole("button", { name: "Rechteck (Markierung 2 von 2)" });
  const edge2 = m.screen({ x: moved[1].from![0], y: 575 });
  const start2 = (await rect2.boundingBox())!;
  await finger(cdp, edge2, { x: edge2.x + 40, y: edge2.y });
  near((await rect2.boundingBox())!.x, start2.x, 1, "pen-only: a finger does not move it");
  await tap(cdp, edge2);
  await expect(rect2).toHaveAttribute("aria-pressed", "true");
  const handle = await centre(m.dialog.getByRole("button", { name: "Markierung verschieben (Pfeiltasten)" }));
  await finger(cdp, handle, { x: handle.x - 30, y: handle.y + 20 });
  near((await rect2.boundingBox())!.x - start2.x, -30, 3, "the handle moves it");
  // A finger's tap with the text tool places a text (pen-only too); Esc drops it.
  await m.dialog.getByRole("radio", { name: "Text", exact: true }).click();
  await tap(cdp, m.screen({ x: 1000, y: 100 }));
  await expect(m.dialog.getByLabel("Text auf dem Bild")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(m.dialog.getByLabel("Text auf dem Bild")).toHaveCount(0);
  await expect(m.dialog).toBeVisible();
  await save(m.dialog);
  const last = await markings(m.image);
  near(last[1].from![0], moved[1].from![0] - 30 / m.fit, 3 / m.fit, "rectangle x (pen-only)");
  expect(errors).toEqual([]);
});
