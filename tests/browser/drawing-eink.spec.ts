import type { Editor } from "@tiptap/core";
import { test, expect, type CDPSession, type Locator, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { nextFrame } from "./frame-signals";

// A drawing block on an Android e-ink tablet (#1022), whose stylus the
// browser may not report as a pen:
// - as a touch – narrow, without pressure or with a constant one, with few
//   and late move events; the hand coming to rest during a stroke;
// - as a mouse (the pen's tip as the left button, its side button as the right);
// - hovering as a pen but touching as a finger, after a stroke reported as a
//   pen had switched pen-only drawing on.
// In drawing mode each stroke draws and the page never scrolls.
test.use({ viewport: { width: 1280, height: 800 }, isMobile: true, hasTouch: true });

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
type Point = { x: number; y: number };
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
  return createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `E-Ink ${Date.now()}`, kind: "document" })).id;
}
// A page with a drawing block and 45 lines below it, scrolled a little; the
// block in drawing mode ("Zeichnen" tapped).
async function drawingBlock(page: Page) {
  const id = await setup(page);
  await page.goto(`/#page=${id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await editor.tap();
  await page.keyboard.type("Notiz:");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/zeichnen");
  await expect(page.getByRole("option", { name: /Zeichnen/ }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  const block = page.locator(".ink-block");
  await expect(block).toHaveClass(/is-active/, { timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(block).not.toHaveClass(/is-active/);
  await page.evaluate(() => {
    const root: (Element & { editor?: Editor }) | null = document.querySelector(".ProseMirror");
    if (!root?.editor) throw new Error("Missing ProseMirror editor");
    const editor = root.editor;
    editor.commands.insertContent(Array.from({ length: 45 }, (_, i) => ({ type: "paragraph", content: [{ type: "text", text: `Zeile ${i}` }] })));
  });
  await expect(editor.locator("p", { hasText: "Zeile 44" })).toHaveCount(1);
  const scroller = page.locator(".main-scroll");
  await scroller.evaluate((el) => (el.scrollTop = 40));
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await block.getByRole("button", { name: "Zeichnen" }).tap();
  await expect(block).toHaveClass(/is-active/);
  const box = (await block.locator(".ink-block-surface").boundingBox())!;
  const at = (fx: number, fy: number) => ({ x: box.x + box.width * fx, y: box.y + box.height * fy });
  const cdp = await page.context().newCDPSession(page);
  const scrollTop = () => scroller.evaluate((el) => el.scrollTop);
  return { block, box, at, cdp, scrollTop };
}
type StylusTouch = { radius?: number; force?: number; frames?: number };
// The stylus as a touch: narrow, a few move events `frames` frames apart.
async function touchStroke(cdp: CDPSession, page: Page, points: Point[], { radius = 0.5, force, frames = 4 }: StylusTouch = {}, extra?: (i: number) => (Point & { id: number; radiusX: number; radiusY: number })[]) {
  const point = (p: Point, i: number) => [{ id: 1, x: p.x, y: p.y, radiusX: radius, radiusY: radius, ...(force !== undefined && { force }) }, ...(extra?.(i) ?? [])];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(points[0], 0) });
  for (const [i, p] of points.slice(1).entries()) {
    await nextFrame(page, frames);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(p, i + 1) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(300);
}
async function mouseStroke(cdp: CDPSession, points: Point[], pointerType: "mouse" | "pen" = "mouse", button: "left" | "right" = "left") {
  const kind = { pointerType, button, buttons: button === "left" ? 1 : 2, ...(pointerType === "pen" && { force: 0.5 }) };
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: points[0].x, y: points[0].y, clickCount: 1, ...kind });
  for (const p of points.slice(1)) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y, ...kind });
  const end = points[points.length - 1];
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: end.x, y: end.y, clickCount: 1, ...kind });
}
const hover = (cdp: CDPSession, p: Point) => cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y, pointerType: "pen", button: "none", buttons: 0 });

test("e-ink stylus reported as a touch: every stroke draws, the page holds still (#1022)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The tablet is set up by this file; one run is enough.");
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { block, at, cdp, scrollTop } = await drawingBlock(page);
  const before = await scrollTop();
  expect(before).toBe(40);

  // Narrow, no pressure, few and late move events; up, down and across.
  await touchStroke(cdp, page, line(at(0.1, 0.8), at(0.15, 0.2), 6), { force: 0 });
  await touchStroke(cdp, page, line(at(0.2, 0.2), at(0.25, 0.8), 6), { frames: 8 });
  // A constant pressure of 0.5.
  await touchStroke(cdp, page, line(at(0.3, 0.5), at(0.45, 0.5), 8), { force: 0.5 });
  await expect(strokes(block)).toHaveCount(3);
  expect(await scrollTop()).toBe(before);

  // The hand comes to rest while the stylus writes – as small as a
  // fingertip, then as wide as a palm: the stroke goes on to its end, and
  // the page does not scroll.
  for (const [n, radius] of [8, 30].entries()) {
    const from = at(0.5, 0.25 + n * 0.4),
      to = at(0.8, 0.3 + n * 0.4);
    const hand = at(0.9, 0.6);
    await touchStroke(cdp, page, line(from, to, 10), {}, (i) => (i >= 4 ? [{ id: 2, x: hand.x, y: hand.y - (i - 4) * 12, radiusX: radius, radiusY: radius }] : []));
    await expect(strokes(block)).toHaveCount(4 + n);
    const drawn = (await strokes(block).nth(3 + n).boundingBox())!;
    expect(drawn.x + drawn.width, "the stroke went on after the hand came").toBeGreaterThan(at(0.78, 0).x);
    expect(await scrollTop()).toBe(before);
  }
  // No pen seen: pen-only drawing stays undecided.
  expect(await page.evaluate(() => localStorage.getItem("flowplan-pen-only"))).toBeNull();
  // Two fingers that come down together still scroll the page, and draw nothing.
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ id: 1, ...at(0.4, 0.3) }, { id: 2, ...at(0.55, 0.3) }] });
  for (let i = 1; i <= 12; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ id: 1, ...at(0.4, 0.3), y: at(0, 0.3).y + i * 16 }, { id: 2, ...at(0.55, 0.3), y: at(0, 0.3).y + i * 16 }] });
    await nextFrame(page);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect.poll(scrollTop).toBeLessThan(before);
  await expect(strokes(block)).toHaveCount(5);
  expect(errors).toEqual([]);
});

test("e-ink stylus reported as a mouse: it draws, the side button does not, the page holds still (#1022)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The tablet is set up by this file; one run is enough.");
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { block, at, cdp, scrollTop } = await drawingBlock(page);
  const before = await scrollTop();
  await mouseStroke(cdp, line(at(0.1, 0.8), at(0.2, 0.2), 6));
  await mouseStroke(cdp, line(at(0.3, 0.2), at(0.4, 0.8), 6));
  await expect(strokes(block)).toHaveCount(2);
  // The side button held (reported as the right button): no ink.
  await mouseStroke(cdp, line(at(0.5, 0.5), at(0.7, 0.5), 6), "mouse", "right");
  await page.waitForTimeout(300);
  await expect(strokes(block)).toHaveCount(2);
  expect(await scrollTop()).toBe(before);
  await expect(block).toHaveClass(/is-active/);
  expect(await page.evaluate(() => localStorage.getItem("flowplan-pen-only"))).toBeNull();
  expect(errors).toEqual([]);
});

test("e-ink stylus hovering as a pen, touching as a finger: it draws, also once pen-only drawing was on (#1022)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The tablet is set up by this file; one run is enough.");
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { block, at, cdp, scrollTop } = await drawingBlock(page);
  const before = await scrollTop();
  const { PALM_MS } = await import("../../modules/notebooks/stylus");

  // One stroke reported as a pen: pen-only drawing switches on.
  await mouseStroke(cdp, line(at(0.05, 0.2), at(0.2, 0.25)), "pen");
  await expect(strokes(block)).toHaveCount(1);
  expect(await page.evaluate(() => localStorage.getItem("flowplan-pen-only"))).toBe("1");
  await page.waitForTimeout(PALM_MS + 200);

  // The pen hovers, then touches down there as a finger and writes.
  const stroke = async (from: Point, to: Point) => {
    for (const p of line({ x: from.x - 30, y: from.y - 20 }, from, 4)) await hover(cdp, p);
    await touchStroke(cdp, page, line(from, to, 8));
    // Lifted, it hovers away.
    await hover(cdp, { x: to.x + 10, y: to.y - 10 });
  };
  await stroke(at(0.3, 0.3), at(0.5, 0.35));
  await expect(strokes(block)).toHaveCount(2);
  expect(await scrollTop()).toBe(before);

  // A finger away from the pen, with the pen gone: pen-only drawing still
  // holds it (no ink, no scroll).
  await page.waitForTimeout(PALM_MS + 200);
  await touchStroke(cdp, page, line(at(0.7, 0.8), at(0.9, 0.3), 8), { radius: 8 });
  await expect(strokes(block)).toHaveCount(2);
  expect(await scrollTop()).toBe(before);

  // The pen as a finger again: pen-only drawing, which the pen switched
  // on, goes off – this device's pen also comes as a touch.
  await stroke(at(0.3, 0.6), at(0.5, 0.65));
  await expect(strokes(block)).toHaveCount(3);
  expect(await page.evaluate(() => localStorage.getItem("flowplan-pen-only"))).toBe("0");
  await expect(block.locator(".ink-layer")).toHaveAttribute("data-fingers", "hold");
  expect(await scrollTop()).toBe(before);
  await expect(block).toHaveClass(/is-active/);
  expect(errors).toEqual([]);
});
