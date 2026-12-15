import { test, expect, type Browser, type CDPSession, type Page } from "@playwright/test";
import { nextFrame } from "./frame-signals";
import { holdToShowHandles } from "./tree-handles";

// Mobile touch fluidity (#777):
// - press feedback under a finger (modules/ui/ui/touch-feedback.tsx): rows dim
//   and never move – the sideways shift of #377 stays gone – compact
//   controls shrink around their own centre; it ends on lifting the finger,
//   on a move and on a scroll;
// - a dragged sheet fades an unfiltered scrim, never the blurred backdrop;
// - the tab bar slides away while typing and takes no taps meanwhile;
// - without the View Transitions API the new view fades in;
// - light haptics in the app: a sheet swiped away, a ticked task.
// Touches are real touch events (Chrome DevTools Protocol), as a finger
// sends them – Chromium makes the pointer events of them.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
type Point = { x: number; y: number };

async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const newPage = (title: string): Promise<{ id: string }> =>
    command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" });
  return { command, newPage };
}

// The app's bridge, with the haptics it was asked for.
const withApp = (page: Page) =>
  page.addInitScript(() => {
    const haptics: string[] = [];
    Object.assign(window, { __haptics: haptics });
    const bridge = {
      platform: "ios",
      version: "1.2.0",
      refresh: () => {},
      haptic: (kind: string) => haptics.push(kind),
    };
    Object.assign(window, { FlowplanApp: bridge });
  });
const haptics = (page: Page) => page.evaluate(() => {
  const w: Window & { __haptics?: string[] } = window;
  if (w.__haptics === undefined) throw new Error("Missing __haptics");
  return w.__haptics.slice();
});

const touch = (cdp: CDPSession, type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel", at?: Point) =>
  cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [{ x: at.x, y: at.y, id: 1 }] : [] });
const centre = async (page: Page, selector: string): Promise<Point> => {
  const box = (await page.locator(selector).first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
// The pressed element's state: its attribute, its look and its box.
const state = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => {
    const style = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const inner = [...el.querySelectorAll("*")].slice(0, 8).map((e) => Math.round(e.getBoundingClientRect().x * 10) / 10);
    return { pressing: el.getAttribute("data-pressing"), opacity: Number(style.opacity), scale: style.scale, transform: style.transform, left: r.left, centre: r.left + r.width / 2, inner };
  });

// Presses `selector` with a finger, checks the feedback, lets go.
async function pressAndCheck(page: Page, selector: string, kind: "row" | "compact") {
  const cdp = await page.context().newCDPSession(page);
  // The demo workspace is shared by the specs: the row may lie further down.
  await page.locator(selector).first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(100);
  const at = await centre(page, selector);
  // The finger lands on it (nothing slides or lies over it).
  await expect
    .poll(() => page.locator(selector).first().evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), at))
    .toBe(true);
  const before = await state(page, selector);
  expect(before.pressing).toBeNull();
  await touch(cdp, "touchStart", at);
  let during = before;
  await expect
    .poll(
      async () => {
        during = await state(page, selector);
        return during.pressing;
      },
      { intervals: [20] },
    )
    .toBe(kind);
  // A compact control: past its transition. A row dims at once, without a
  // transition (#801) – and lets go well before a hold (480 ms), which
  // would open the page's menu and show its handle and "+" (#1082).
  if (kind === "compact") {
    await page.waitForTimeout(250);
    during = await state(page, selector);
  }
  if (kind === "row") {
    // Dimmed, not scaled: nothing in the row moved (#377).
    expect(during.opacity).toBeCloseTo(0.75, 2);
    expect(during.scale).toBe("none");
    expect(during.transform).toBe("none");
    expect(during.left).toBe(before.left);
    expect(during.inner).toEqual(before.inner);
  } else {
    expect(during.scale).toBe("0.98");
    // Shrunk around its centre: the middle stays where it was.
    expect(Math.abs(during.centre - before.centre)).toBeLessThan(0.5);
  }
  await touch(cdp, "touchCancel");
  await expect.poll(() => state(page, selector).then((s) => s.pressing)).toBeNull();
  await cdp.detach();
}

async function openDrawer(page: Page) {
  await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen", exact: true }).click();
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(1);
  // Wait for the slide to end: no animation runs and the drawer is in place.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const sidebar = document.querySelector(".app-shell > .sidebar");
        if (!sidebar || sidebar.getAnimations().some((a) => a.playState === "running")) return false;
        return Math.round(sidebar.getBoundingClientRect().left) === 0;
      }),
    )
    .toBe(true);
}

test.describe("touch press feedback", () => {
  test.beforeEach(({}, info) => {
    test.skip(info.project.name !== "mobile", "Touch screens only.");
  });

  test("a wide row dims without moving, a compact button shrinks around its centre; both end on lifting", async ({ page }) => {
    const { newPage } = await signIn(page);
    const title = `Fluss Drücken ${Date.now()}`;
    await newPage(title);
    await page.goto("/");
    // A compact control: the icon button that opens the navigation (held
    // and cancelled, so it does not open it).
    await expect(page.locator(".topbar .mobile-menu")).toBeVisible();
    await pressAndCheck(page, ".topbar .mobile-menu", "compact");
    await openDrawer(page);
    const row = `.page-nav:has-text("${title}") .page-nav-title`;
    await expect(page.locator(row)).toBeVisible();
    await pressAndCheck(page, row, "row");
    // A compact control: the page's "+" beside it in the drawer (shown once
    // the page was held, the compact drawer, #1082).
    await holdToShowHandles(page, page.locator(`.page-nav:has-text("${title}")`));
    const add = `.page-nav:has-text("${title}") .nav-add`;
    await pressAndCheck(page, add, "compact");

    // Lifting the finger ends it (a tap: the page opens).
    const cdp = await page.context().newCDPSession(page);
    const seen: string[] = [];
    await page.exposeFunction("__pressSeen", (v: string) => seen.push(v));
    await page.locator(row).evaluate((el) => {
      new MutationObserver(() => {
        const w: Window & { __pressSeen?: (v: string) => void } = window;
        if (w.__pressSeen === undefined) throw new Error("Missing __pressSeen");
        return w.__pressSeen(el.getAttribute("data-pressing") ?? "-");
      }).observe(el, {
        attributes: true,
        attributeFilter: ["data-pressing"],
      });
    });
    await page.locator(row).first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    const at = await centre(page, row);
    // Quicker than the delay: shown briefly all the same.
    await touch(cdp, "touchStart", at);
    await touch(cdp, "touchEnd");
    await expect.poll(() => seen).toEqual(["row", "-"]);
    await cdp.detach();
  });

  // The flash comes after the lift: a tool's options placed against the
  // button and the next tap aim at its box, which must not shrink then
  // (the whiteboard's options stayed open in CI, #777).
  test("a quick tap flashes a compact control dimmed; its box does not move", async ({ page }) => {
    await signIn(page);
    await page.goto("/");
    const button = ".topbar .mobile-menu";
    await expect(page.locator(button)).toBeVisible();
    await page.waitForTimeout(100);
    const at = await centre(page, button);
    await page.locator(button).evaluate((el) => {
      const w = Object.assign(window, { __seen: new Array<string>(), __boxes: new Array<string>() });
      new MutationObserver(() => w.__seen.push(el.getAttribute("data-pressing") ?? "-")).observe(el, { attributes: true, attributeFilter: ["data-pressing"] });
      const start = performance.now();
      const sample = () => {
        const r = el.getBoundingClientRect();
        w.__boxes.push(`${r.left},${r.top},${r.width},${r.height}`);
        if (performance.now() - start < 600) requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    const cdp = await page.context().newCDPSession(page);
    await touch(cdp, "touchStart", at);
    await touch(cdp, "touchEnd");
    await cdp.detach();
    const seen = () => page.evaluate(() => {
      const w: Window & { __seen?: string[] } = window;
      if (w.__seen === undefined) throw new Error("Missing __seen");
      return w.__seen.slice();
    });
    await expect.poll(seen).toEqual(["row", "-"]);
    await page.waitForTimeout(700);
    const boxes = await page.evaluate(() => {
      const w: Window & { __boxes?: string[] } = window;
      if (w.__boxes === undefined) throw new Error("Missing __boxes");
      return w.__boxes;
    });
    expect(boxes.length).toBeGreaterThan(5);
    expect(new Set(boxes).size).toBe(1);
  });

  test("with reduced motion a compact control dims instead of shrinking", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await signIn(page);
    await page.goto("/");
    const button = ".topbar .mobile-menu";
    await expect(page.locator(button)).toBeVisible();
    const cdp = await page.context().newCDPSession(page);
    await touch(cdp, "touchStart", await centre(page, button));
    await expect.poll(() => state(page, button).then((s) => s.pressing)).toBe("compact");
    const during = await state(page, button);
    expect(during.scale).toBe("none");
    expect(during.opacity).toBeCloseTo(0.75, 2);
    await touch(cdp, "touchCancel");
    await cdp.detach();
  });

  test("a scroll or a move beyond the slop ends the press", async ({ page }) => {
    const { newPage } = await signIn(page);
    const title = `Fluss Scrollen ${Date.now()}`;
    await newPage(title);
    await page.goto("/");
    await openDrawer(page);
    const row = `.page-nav:has-text("${title}") .page-nav-title`;
    const cdp = await page.context().newCDPSession(page);
    await page.locator(row).first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    const at = await centre(page, row);

    // A scroll of the pane under the finger.
    await touch(cdp, "touchStart", at);
    await expect.poll(() => state(page, row).then((s) => s.pressing)).toBe("row");
    await page.locator(row).evaluate((el) => el.closest(".sidebar")?.dispatchEvent(new Event("scroll")));
    await expect.poll(() => state(page, row).then((s) => s.pressing)).toBeNull();
    await touch(cdp, "touchCancel");

    // A finger that moves on (a scroll starting) – also before the delay.
    await touch(cdp, "touchStart", at);
    await touch(cdp, "touchMove", { x: at.x, y: at.y + 30 });
    await page.waitForTimeout(150);
    expect((await state(page, row)).pressing).toBeNull();
    await touch(cdp, "touchCancel");
    await cdp.detach();
  });

  test("on an iPad-sized touch screen the sidebar rows dim and do not shift (#377)", async ({ browser }: { browser: Browser }) => {
    const context = await browser.newContext({
      baseURL: origin,
      viewport: { width: 1024, height: 1366 },
      isMobile: true,
      hasTouch: true,
      locale: "de-DE",
      storageState: { cookies: [], origins: [{ origin: new URL(origin).origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
    });
    const page = await context.newPage();
    const { newPage } = await signIn(page);
    const title = `Fluss iPad ${Date.now()}`;
    await newPage(title);
    await page.goto("/");
    const row = `.page-nav:has-text("${title}") .page-nav-title`;
    await expect(page.locator(row)).toBeVisible();
    // Not wider than 60 % of the window, but a row.
    expect((await page.locator(row).boundingBox())!.width).toBeLessThan(1024 * 0.6);
    await pressAndCheck(page, row, "row");
    await context.close();
  });
});

test("a mouse press sets no touch feedback", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Mouse.");
  const { newPage } = await signIn(page);
  const title = `Fluss Maus ${Date.now()}`;
  await newPage(title);
  await page.goto("/");
  const row = page.locator(".page-nav", { hasText: title }).locator(".page-nav-title");
  await row.hover();
  await page.mouse.down();
  await page.waitForTimeout(200);
  expect(await row.getAttribute("data-pressing")).toBeNull();
  await page.mouse.up();
});

test("a dragged sheet fades an unfiltered scrim, not the blurred backdrop; swiped away it ticks in the app", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Sheets are a phone matter.");
  await withApp(page);
  await signIn(page);
  await page.goto("/#new");
  const sheet = page.getByRole("dialog", { name: "Neue Seite" });
  await expect(sheet).toHaveClass(/modal-sheet/);
  await expect.poll(() => sheet.evaluate((el) => el.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);
  const overlay = page.locator(".modal-overlay");
  await expect.poll(() => overlay.evaluate((el: HTMLElement) => getComputedStyle(el).opacity)).toBe("1");
  expect(await overlay.evaluate((el: HTMLElement) => getComputedStyle(el).backdropFilter)).toContain("blur");
  // Every opacity the blurred layer had during the drag.
  await overlay.evaluate((el: HTMLElement) => {
    const w = Object.assign(window, { __overlay: new Array<string>() });
    new MutationObserver(() => w.__overlay.push(`${el.style.opacity}|${getComputedStyle(el).opacity}`)).observe(el, { attributes: true });
  });
  const handle = await centre(page, ".modal-sheet > .sheet-handle");
  const cdp = await page.context().newCDPSession(page);
  await touch(cdp, "touchStart", handle);
  for (let i = 1; i <= 8; i++) {
    await touch(cdp, "touchMove", { x: handle.x, y: handle.y + i * 10 });
    await nextFrame(page);
  }
  const during = await overlay.evaluate((el: HTMLElement) => ({
    scrim: el.hasAttribute("data-sheet-scrim"),
    opacity: getComputedStyle(el).opacity,
    blur: getComputedStyle(el).backdropFilter,
    tint: Number(getComputedStyle(el, "::before").opacity),
  }));
  expect(during.scrim).toBe(true);
  expect(during.opacity).toBe("1");
  expect(during.blur).toContain("blur");
  expect(during.tint).toBeLessThan(1);
  expect(during.tint).toBeGreaterThan(0);
  const opacities = await page.evaluate(() => {
    const w: Window & { __overlay?: string[] } = window;
    if (w.__overlay === undefined) throw new Error("Missing __overlay");
    return w.__overlay;
  });
  expect(opacities.length).toBeGreaterThan(0);
  expect(opacities.every((o) => o === "|1"), opacities.join(", ")).toBe(true);
  // Back up: everything as before.
  await touch(cdp, "touchEnd");
  await expect.poll(() => overlay.evaluate((el: HTMLElement) => el.hasAttribute("data-sheet-scrim"))).toBe(false);
  expect(await haptics(page)).toEqual([]);
  // Swiped away: the sheet closes with a light tick.
  await touch(cdp, "touchStart", handle);
  for (let i = 1; i <= 6; i++) {
    await touch(cdp, "touchMove", { x: handle.x, y: handle.y + i * 50 });
    await nextFrame(page);
  }
  await touch(cdp, "touchEnd");
  await cdp.detach();
  await expect(sheet).toBeHidden();
  await expect.poll(() => haptics(page)).toEqual(["light"]);
});

test("the tab bar slides away while typing, takes no taps meanwhile, and comes back", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The tab bar is a phone's.");
  const { newPage } = await signIn(page);
  const doc = await newPage(`Fluss Tastatur ${Date.now()}`);
  await page.goto(`/#page=${doc.id}`);
  const bar = page.locator(".mobile-tab-bar");
  await expect(bar).toBeVisible();
  expect(await bar.evaluate((el: HTMLElement) => ({ hidden: el.hidden, transform: getComputedStyle(el).transform }))).toEqual({ hidden: false, transform: "none" });
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.tap();
  // Sliding, not gone in one frame: never the hidden attribute.
  await expect(bar).toHaveAttribute("data-hidden", "");
  const hidden = await bar.evaluate((el: HTMLElement) => ({
    hidden: el.hidden,
    inert: el.inert,
    ariaHidden: el.getAttribute("aria-hidden"),
    transform: getComputedStyle(el).transform,
    transition: getComputedStyle(el).transitionProperty,
    display: getComputedStyle(el).display,
  }));
  expect(hidden.hidden).toBe(false);
  expect(hidden.inert).toBe(true);
  expect(hidden.ariaHidden).toBe("true");
  expect(hidden.display).toBe("flex");
  expect(hidden.transition).toContain("transform");
  // Slides down by its own height.
  const height = await bar.evaluate((el: HTMLElement) => el.offsetHeight);
  expect(height).toBeGreaterThan(40);
  await expect.poll(() => bar.evaluate((el: HTMLElement) => getComputedStyle(el).transform)).toBe(`matrix(1, 0, 0, 1, 0, ${height})`);
  // Out of view once slid, and nothing in it takes a tap.
  await expect(bar).toBeHidden();
  const hit = await page.evaluate(() => {
    const el = document.elementFromPoint(innerWidth / 2, innerHeight - 20);
    return !!el?.closest(".mobile-tab-bar");
  });
  expect(hit).toBe(false);
  // The keyboard goes: it slides back.
  await page.evaluate(() => {
    const active: (Element & { blur?(): void }) | null = document.activeElement;
    if (active === null) return;
    if (active.blur === undefined) throw new TypeError("Active element cannot blur");
    return active.blur();
  });
  await expect(bar).not.toHaveAttribute("data-hidden", "");
  await expect(bar).toBeVisible();
  await expect.poll(() => bar.evaluate((el: HTMLElement) => getComputedStyle(el).transform)).toBe("none");
  expect(await bar.evaluate((el: HTMLElement) => el.inert)).toBe(false);
});

test("without the View Transitions API the new view fades in", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Opened from the tree beside the page (on phones the drawer holds transitions).");
  // A browser without the API (iOS before 18).
  await page.addInitScript(() => {
    delete (Document.prototype as { startViewTransition?: unknown }).startViewTransition;
  });
  const { newPage } = await signIn(page);
  const stamp = Date.now();
  const first = await newPage(`Fluss Eins ${stamp}`);
  await newPage(`Fluss Zwei ${stamp}`);
  await page.goto(`/#page=${first.id}`);
  await expect(page.locator(".split-primary textarea.page-title")).toHaveValue(`Fluss Eins ${stamp}`);
  expect(await page.evaluate(() => typeof document.startViewTransition)).toBe("undefined");
  await page.waitForTimeout(500);
  // What <html> said whenever data-view-fade appeared, with the pane's animation.
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { __fade: seen });
    new MutationObserver(() => {
      const kind = document.documentElement.dataset.viewFade;
      if (!kind) return;
      const main = document.querySelector(".split-primary > .main-scroll");
      seen.push(`${kind}:${main ? getComputedStyle(main).animationName : ""}`);
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-view-fade"] });
  });
  await page.locator(".page-nav-title", { hasText: `Fluss Zwei ${stamp}` }).first().click();
  await expect(page.locator(".split-primary textarea.page-title")).toHaveValue(`Fluss Zwei ${stamp}`);
  await expect.poll(() => page.evaluate(() => {
    const w: Window & { __fade?: string[] } = window;
    return w.__fade;
  })).toEqual(["page:fade-in"]);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.viewFade ?? null)).toBeNull();
});

test("ticking a task ticks in the app; unticking does not", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The app's haptics.");
  await withApp(page);
  const { command, newPage } = await signIn(page);
  const doc = await newPage(`Fluss Haken ${Date.now()}`);
  const read = async () => (await page.request.get(`/api/pages/${doc.id}`)).json();
  const { htmlState } = await import("../../modules/document-model/document-server");
  await command({
    action: "document.sync",
    pageId: doc.id,
    generation: (await read()).generation,
    update: Buffer.from(htmlState('<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Aufgabe</p></li></ul>')).toString("base64"),
  });
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const item = editor.locator("li[data-checked]", { hasText: "Aufgabe" });
  await expect(item).toBeVisible({ timeout: 30_000 });
  await item.locator("label").first().tap();
  await expect(item).toHaveAttribute("data-checked", "true");
  await expect.poll(() => haptics(page)).toEqual(["light"]);
  await item.locator("label").first().tap();
  await expect(item).toHaveAttribute("data-checked", "false");
  await page.waitForTimeout(200);
  expect(await haptics(page)).toEqual(["light"]);
});
