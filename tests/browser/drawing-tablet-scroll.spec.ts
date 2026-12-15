import type { Editor } from "@tiptap/core";
import { test, expect, type CDPSession, type Locator, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { nextFrame } from "./frame-signals";

// A drawing block on an Android tablet with a stylus (as in the Android
// app's web view, landscape):
// - while drawing, no touch scrolls the page – not a finger or the resting
//   hand on the block with the pen lifted, not on its toolbar or its edge,
//   not a touch that began before drawing did; two fingers on the block do;
// - a block inserted with /draw at the end of a long page shows its top and
//   toolbar, also after the on-screen keyboard went, and stays there.
// (Touch emulation on a landscape tablet; an Android user agent would bring
// the "Flowplan as an app" offer over the page.)
test.use({ viewport: { width: 1280, height: 800 }, isMobile: true, hasTouch: true });

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
type Point = { x: number; y: number };
type Touch = Point & { radiusX?: number; radiusY?: number; id?: number };
const pen = { pointerType: "pen" as const, button: "left" as const, buttons: 1, force: 0.5 };
const line = (from: Point, to: Point, steps = 12) => Array.from({ length: steps + 1 }, (_, i) => ({ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }));
const strokes = (scope: Locator) => scope.locator(".ink-strokes > g[clip-path] > path:not(.ink-draft):not(.ink-lasso)");

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    if (!response.ok()) throw new Error(await response.text());
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  return createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Tablet ${Date.now()}`, kind: "document" })).id;
}
async function openEditor(page: Page, id: string) {
  await page.goto(`/#page=${id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible({ timeout: 30_000 });
  return editor;
}
const insertLines = (page: Page, from: number, count: number) =>
  page.evaluate(
    ({ from, count }) => {
      const root: (Element & { editor?: Editor }) | null = document.querySelector(".ProseMirror");
      if (!root?.editor) throw new Error("Missing ProseMirror editor");
      const editor = root.editor;
      editor.commands.insertContent(Array.from({ length: count }, (_, i) => ({ type: "paragraph", content: [{ type: "text", text: `Zeile ${from + i}` }] })));
    },
    { from, count },
  );
// One or more touches that come down at `start` and move by `dy` in steps.
async function drag(cdp: CDPSession, page: Page, start: Touch[], dy: number, steps = 12) {
  const at = (i: number) => start.map((t, n) => ({ id: n + 1, ...t, y: t.y + (dy * i) / steps }));
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i) });
    await nextFrame(page);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(400);
}
async function penStroke(cdp: CDPSession, points: Point[]) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: points[0].x, y: points[0].y, clickCount: 1, ...pen });
  for (const p of points.slice(1)) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y, ...pen });
  const end = points[points.length - 1];
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: end.x, y: end.y, clickCount: 1, ...pen });
}

test("while drawing on a tablet, no touch scrolls the page; two fingers on the block do", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The tablet is set up by this file; one run is enough.");
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const editor = await openEditor(page, await setup(page));
  await editor.tap();
  await page.keyboard.type("Rechnung:");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/zeichnen");
  await expect(page.getByRole("option", { name: /Zeichnen/ }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  const block = page.locator(".ink-block");
  await expect(block).toHaveClass(/is-active/, { timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(block).not.toHaveClass(/is-active/);
  await insertLines(page, 0, 45);
  await expect(editor.locator("p", { hasText: "Zeile 44" })).toHaveCount(1);
  const scroller = page.locator(".main-scroll");
  await scroller.evaluate((el) => (el.scrollTop = 40));
  const scrollTop = () => scroller.evaluate((el) => el.scrollTop);
  await page.evaluate(() => {
    const active: (Element & { blur?(): void }) | null = document.activeElement;
    if (active === null) return;
    if (active.blur === undefined) throw new TypeError("Active element cannot blur");
    return active.blur();
  });
  await block.getByRole("button", { name: "Zeichnen" }).tap();
  await expect(block).toHaveClass(/is-active/);
  await expect(page.locator(".ink-shield")).toHaveCount(1);
  const cdp = await page.context().newCDPSession(page);
  const surface = (await block.locator(".ink-block-surface").boundingBox())!;
  const at = (fx: number, fy: number) => ({ x: surface.x + surface.width * fx, y: surface.y + surface.height * fy });
  const { PALM_MS } = await import("../../modules/notebooks/stylus");

  // The pen draws (pen-only drawing from now on), then lifts for longer
  // than the palm window, as between two lines.
  await penStroke(cdp, line(at(0.08, 0.2), at(0.4, 0.3)));
  await expect(strokes(block)).toHaveCount(1);
  await page.waitForTimeout(PALM_MS + 200);
  const before = await scrollTop();
  expect(before).toBe(40);

  // Each case on its own (soft): the page where it was, the block still
  // drawing – and both put back for the next case.
  const still = async (label: string) => {
    expect.soft(await scrollTop(), `${label}: the page did not scroll`).toBe(before);
    const drawing = /is-active/.test((await block.getAttribute("class")) || "");
    expect.soft(drawing, `${label}: the block is still drawing`).toBe(true);
    await scroller.evaluate((el, top) => (el.scrollTop = top), before);
    if (!drawing) {
      await block.getByRole("button", { name: "Zeichnen" }).tap();
      await expect(block).toHaveClass(/is-active/);
    }
  };

  // 1. The hand comes down on the block with the pen away – reported as
  // small as a fingertip – and slides up and down: the page stays.
  await drag(cdp, page, [{ ...at(0.7, 0.85), radiusX: 6, radiusY: 6 }], -160);
  await still("small hand sliding up");
  await drag(cdp, page, [{ ...at(0.7, 0.3), radiusX: 6, radiusY: 6 }], 160);
  await still("small hand sliding down");
  // A palm-sized one too.
  await drag(cdp, page, [{ ...at(0.6, 0.8), radiusX: 30, radiusY: 34 }], -160);
  await still("palm-sized hand");

  // 2. On the block's toolbar (beside its buttons) and on the strip just
  // outside the block that the shield leaves open (its focus ring).
  const bar = (await block.locator(".ink-toolbar").boundingBox())!;
  const status = (await block.locator(".ink-status").boundingBox())!;
  await drag(cdp, page, [{ x: status.x + status.width / 2, y: bar.y + bar.height / 2, radiusX: 20, radiusY: 20 }], 160);
  await still("toolbar");
  await drag(cdp, page, [{ x: surface.x - 4, y: surface.y + surface.height * 0.6, radiusX: 6, radiusY: 6 }], -160);
  await still("left edge");
  await drag(cdp, page, [{ x: surface.x + surface.width * 0.5, y: surface.y + surface.height + 4, radiusX: 6, radiusY: 6 }], -160);
  await still("bottom edge");
  // Nothing of this drew.
  await expect(strokes(block)).toHaveCount(1);
  await expect(block).toHaveClass(/is-active/);

  // 3. Two fingers on the block scroll the page (and draw nothing).
  await drag(cdp, page, [at(0.4, 0.3), at(0.55, 0.3)], 200);
  await expect.poll(scrollTop).toBeLessThan(before);
  await expect(strokes(block)).toHaveCount(1);
  await scroller.evaluate((el, top) => (el.scrollTop = top), before);

  // 4. A touch that began (and scrolled) before drawing did: once the pen
  // starts drawing, it moves the page no further.
  await block.getByRole("button", { name: "Fertig" }).tap();
  await expect(block).not.toHaveClass(/is-active/);
  await scroller.evaluate((el, top) => (el.scrollTop = top), before + 60);
  const text = (await editor.locator("p", { hasText: "Zeile 10" }).boundingBox())!;
  const hand = { id: 1, x: text.x + 300, y: text.y, radiusX: 6, radiusY: 6 };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [hand] });
  for (let i = 1; i <= 6; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...hand, y: hand.y + i * 8 }] });
    await nextFrame(page);
  }
  const start = (await block.getByRole("button", { name: "Zeichnen" }).boundingBox())!;
  await penStroke(cdp, [{ x: start.x + start.width / 2, y: start.y + start.height / 2 }]);
  await expect(block).toHaveClass(/is-active/);
  await page.waitForTimeout(300);
  const drawing = await scrollTop();
  for (let i = 1; i <= 12; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...hand, y: hand.y + 48 + i * 12 }] });
    await nextFrame(page);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(600);
  expect(await scrollTop()).toBe(drawing);
  await expect(block).toHaveClass(/is-active/);
  expect(errors).toEqual([]);
});

test("a drawing block inserted at the end of a long page shows its top on a tablet, also once the keyboard went", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The tablet is set up by this file; one run is enough.");
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const editor = await openEditor(page, await setup(page));
  await editor.tap();
  await page.keyboard.type("Anfang");
  await insertLines(page, 0, 60);
  await expect(editor.locator("p", { hasText: "Zeile 59" })).toHaveCount(1);
  // The caret at the very end; the on-screen keyboard (the Android app
  // shrinks its web view for it) takes the lower part of the screen.
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.setViewportSize({ width: 1280, height: 430 });
  await page.keyboard.type("/zeichnen");
  await expect(page.getByRole("option", { name: /Zeichnen/ }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  const block = page.locator(".ink-block");
  await expect(block).toHaveClass(/is-active/, { timeout: 30_000 });
  const tools = page.getByRole("toolbar", { name: "Zeichenwerkzeuge" });
  await expect(tools).toBeVisible();
  const scroller = page.locator(".main-scroll");
  // The top of the block with its toolbar is on screen.
  const topSeen = async () => {
    const pane = (await scroller.boundingBox())!;
    const bar = (await tools.boundingBox())!;
    const surface = (await block.locator(".ink-block-surface").boundingBox())!;
    const height = (await page.viewportSize())!.height;
    return bar.y >= pane.y && surface.y > bar.y && surface.y + 40 <= Math.min(pane.y + pane.height, height);
  };
  await expect.poll(topSeen).toBe(true);
  // The keyboard goes a moment later (keyboardDidHide): the web view grows.
  await page.waitForTimeout(400);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(topSeen).toBe(true);
  // And stays: nothing scrolls the page down to the line below the block.
  await page.waitForTimeout(2500);
  expect(await topSeen()).toBe(true);
  await expect(block).toHaveClass(/is-active/);
  expect(errors).toEqual([]);
});
