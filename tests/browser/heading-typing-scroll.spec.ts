import type { Editor } from "@tiptap/core";
import { test, expect, type Page } from "@playwright/test";

type KeyboardViewport = { height: number | null };

// #789: typing a new heading on an iPhone (the app's WKWebView), the page
// jumped somewhere else with every letter and the heading went out of view;
// in a paragraph it stayed still. The heading's link symbol (#88) sits after
// its text as a widget, hidden on touch screens (display: none): the caret
// at the end of the heading asked ProseMirror for its place, ProseMirror
// measured that hidden widget – a rectangle at 0, 0 – and the caret was
// "scrolled into view" up there on every keystroke.
//
// The keyboard as in keyboard-caret.spec.ts: iOS keeps the layout and only
// shrinks the visual viewport; Chromium gets a stand-in visualViewport.
const KEYBOARD = 336;
async function fakeIosKeyboard(page: Page) {
  await page.addInitScript(() => {
    const real = window.visualViewport;
    if (!real) return;
    const target = new EventTarget();
    const state: KeyboardViewport = { height: null };
    const fake = new Proxy(target, {
      get(obj, key) {
        if (key === "height") return state.height ?? real.height;
        if (key === "offsetTop") return 0;
        if (key === "pageTop") return window.scrollY;
        if (key in obj) {
          const value = Reflect.get(obj, key, obj);
          return typeof value === "function" ? value.bind(obj) : value;
        }
        const value = Reflect.get(real, key, real);
        return typeof value === "function" ? value.bind(real) : value;
      },
    });
    real.addEventListener("resize", () => target.dispatchEvent(new Event("resize")));
    Object.defineProperty(window, "visualViewport", { configurable: true, get: () => fake });
    const w: Window & { __keyboard?: (height: number) => void } = window;
    w.__keyboard = (height) => {
      state.height = height ? document.documentElement.clientHeight - height : null;
      target.dispatchEvent(new Event("resize"));
      target.dispatchEvent(new Event("scroll"));
    };
  });
}

async function openLongDocument(page: Page, lines: number) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  // A title of its own: no "related pages" under the text.
  const title = Array.from({ length: 3 }, () => Math.random().toString(36).slice(2, 7)).join(" ");
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" },
  });
  const pageId = (await created.json()).id;
  await page.goto(`/#page=${pageId}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toBeVisible();
  const welcome = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
  await page.waitForTimeout(300);
  if (await welcome.isVisible()) {
    await page.keyboard.press("Escape");
    await expect(welcome).toBeHidden();
  }
  await page.evaluate((n) => {
    const dom: (Element & { editor?: Editor }) | null = document.querySelector(".page-layout .ProseMirror");
    if (!dom?.editor) throw new Error("Missing ProseMirror editor");
    dom.editor.commands.insertContent(Array.from({ length: n }, (_, i) => `<p>Absatz ${i + 1} mit etwas Text</p>`).join(""));
  }, lines);
  await expect(editor.locator("p")).toHaveCount(lines);
  await page.waitForTimeout(1500);
  await page.reload();
  await expect(editor.locator("p").last()).toHaveText(`Absatz ${lines} mit etwas Text`, { timeout: 20_000 });
  return editor;
}

// Where the pane and the window stand, and the block the caret is in
// against the part of the screen the person sees (above the keyboard and
// the toolbar docked on it).
const measure = (page: Page) =>
  page.evaluate(() => {
    const pane = document.querySelector(".main-scroll");
    if (!pane) throw new Error("Missing scroll pane");
    const node = window.getSelection()?.focusNode;
    const block = node ? (node instanceof Element ? node : node.parentElement!).closest("p, h1, h2, h3") : null;
    const line = block?.getBoundingClientRect();
    const vv = window.visualViewport!;
    const toolbar = document.querySelector(".page-layout .editor-toolbar")?.getBoundingClientRect();
    const fixed = toolbar && getComputedStyle(document.querySelector(".page-layout .editor-toolbar")!).position === "fixed";
    const paneBox = pane.getBoundingClientRect();
    return {
      paneTop: pane.scrollTop,
      windowTop: window.scrollY,
      tag: block?.tagName ?? "",
      text: block?.textContent ?? "",
      top: line?.top ?? NaN,
      bottom: line?.bottom ?? NaN,
      visibleTop: Math.max(vv.offsetTop, paneBox.top),
      visibleBottom: Math.min(vv.offsetTop + vv.height, paneBox.bottom, fixed ? toolbar!.top : Infinity),
    };
  });

for (const variant of [
  { block: "h1", markdown: "# " },
  { block: "h2", markdown: "## " },
  { block: "h3", markdown: "### " },
  { block: "p", markdown: "" },
]) {
  test(`#789: typing a new ${variant.block} in the middle of a long document keeps the page still`, async ({ page }, info) => {
    test.setTimeout(120_000);
    const mobile = info.project.name === "mobile";
    if (mobile) await fakeIosKeyboard(page);
    const lines = 60;
    const editor = await openLongDocument(page, lines);
    const middle = editor.locator("p").nth(Math.floor(lines / 2));
    await middle.scrollIntoViewIfNeeded();
    if (mobile) await middle.tap();
    else await middle.click();
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".ProseMirror"))).toBe(true);
    if (mobile) {
      await page.evaluate((h) => {
        const w: Window & { __keyboard?: (h: number) => void } = window;
        if (w.__keyboard === undefined) throw new Error("Missing __keyboard");
        return w.__keyboard(h);
      }, KEYBOARD);
      await expect(page.locator(".app-shell")).toHaveClass(/keyboard-open/);
    }
    // On macOS End scrolls the pane to the bottom without moving the caret.
    await page.keyboard.press(process.platform === "darwin" ? "Meta+ArrowRight" : "End");
    await page.keyboard.press("Enter");
    if (variant.markdown) await page.keyboard.type(variant.markdown);
    await page.waitForTimeout(400);
    const start = await measure(page);
    expect(start.tag.toLowerCase()).toBe(variant.block);
    // Something to scroll in both directions: the jump would show either way.
    expect(start.paneTop).toBeGreaterThan(200);
    const settle = () => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const word = "Neue Überschrift";
    // The first letter may bring the new block into view: "## " made the
    // paragraph a taller heading, whose line can reach a few px under the
    // docked toolbar. From then on the page stays where it is.
    let before = start;
    for (const [i, letter] of [...word].entries()) {
      await page.keyboard.type(letter);
      // Two frames: keepCaretAboveKeyboard and ProseMirror scroll in the
      // keystroke's own update; the keyboard follower a frame or two later.
      await settle();
      const now = await measure(page);
      const where = `after "${now.text}"`;
      if (i === 0) expect(Math.abs(now.paneTop - start.paneTop), `pane scroll ${where}`).toBeLessThanOrEqual(40);
      else expect(Math.abs(now.paneTop - before.paneTop), `pane scroll ${where}`).toBeLessThanOrEqual(3);
      expect(Math.abs(now.windowTop - before.windowTop), `window scroll ${where}`).toBeLessThanOrEqual(3);
      expect(now.top, `block top in view ${where}`).toBeGreaterThanOrEqual(now.visibleTop - 1);
      expect(now.bottom, `block bottom in view ${where}`).toBeLessThanOrEqual(now.visibleBottom + 1);
      before = now;
    }
    expect(before.text).toBe(word);
    expect(before.tag.toLowerCase()).toBe(variant.block);
  });
}
