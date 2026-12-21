import { createdResult } from "../helpers/created-result";
import { test, expect, type Page } from "@playwright/test";

// The navigation drawer on phones moves with the tap (#1314): in the iOS
// app it stuttered – a tap first rendered the whole app, the open document
// with its editor included, and only then the drawer began to slide, over a
// page that went dark in one frame. Now the drawer and the dimmed page
// start with the tap, the page fades, the rest follows (the page beside it
// inert, the focus in the drawer, "back" closing it), and the open document
// is not rendered again for it.

const IOS_APP_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 FlowplanMobile/1.4.0";

test.use({ userAgent: IOS_APP_UA, reducedMotion: "no-preference" });

async function setUp(page: Page) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
    // The app's web view (flowplan-app, src/bridge-script.ts).
    Object.assign(window, { ReactNativeWebView: { postMessage: () => {} } });
    Object.assign(window, { FlowplanApp: {
      platform: "ios",
      version: "1.4.0",
      refresh: () => {},
      haptic: () => {},
      backState: () => {},
      openSettings: () => {},
    } });
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const title = `Smooth drawer ${Date.now()}`;
  const response = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return { id: createdResult(await response.json()).id, title };
}

const tabBar = (page: Page) => page.getByRole("navigation", { name: "Schnellnavigation" });
const menuTab = (page: Page) => tabBar(page).getByRole("button", { name: /^Navigation (öffnen|schließen)$/ });
const drawer = (page: Page) => page.locator(".app-shell > .sidebar");
const scrim = (page: Page) => page.locator(".app-shell > .mobile-scrim");

async function expectOpen(page: Page, open: boolean) {
  await expect(menuTab(page)).toHaveAttribute("aria-expanded", String(open));
  await expect
    .poll(async () => {
      const box = await drawer(page).boundingBox();
      return box ? Math.round(box.x + (open ? 0 : box.width)) : null;
    })
    .toBe(0);
  if (open) {
    await expect(scrim(page)).toBeVisible();
    await expect(page.locator("#main-content")).toHaveJSProperty("inert", true);
  } else {
    await expect(scrim(page)).toBeHidden();
    await expect(page.locator("#main-content")).toHaveJSProperty("inert", false);
  }
}

// Taps "Navigation" (or presses Escape) from script and reports what is
// true right after it – before the app renders anything – and which
// transitions run two frames later.
const actAndWatch = (page: Page, action: "tap" | "escape") =>
  page.evaluate(async (action) => {
    const shell = document.querySelector<HTMLElement>(".app-shell")!;
    if (action === "tap") {
      const tab = [...document.querySelectorAll<HTMLButtonElement>(".mobile-tab-bar button")].find((b) => b.getAttribute("aria-label")?.startsWith("Navigation"))!;
      tab.click();
    } else {
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    }
    const atOnce = shell.dataset.nav === "open";
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const running = (el: Element | null) =>
      (el?.getAnimations() ?? []).filter((a): a is CSSTransition => a instanceof CSSTransition && a.playState === "running").map((a) => a.transitionProperty);
    return {
      atOnce,
      sidebar: running(shell.querySelector(":scope > .sidebar")),
      scrim: running(shell.querySelector(":scope > .mobile-scrim")),
    };
  }, action);

test("Navigation: the drawer slides and the page fades with the tap; Escape and back close it", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The drawer is the phone layout's.");
  const doc = await setUp(page);
  await page.goto(`/#page=${doc.id}`);
  await expect(page.locator(".page-content .ProseMirror").first()).toBeVisible();
  await expectOpen(page, false);

  // Opening: the shell shows it open in the tap's own task; drawer and
  // scrim are on their way two frames later.
  const opened = await actAndWatch(page, "tap");
  expect(opened.atOnce).toBe(true);
  expect(opened.sidebar).toContain("transform");
  expect(opened.scrim).toContain("opacity");
  await expectOpen(page, true);
  // The focus moves into the drawer.
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".app-shell > .sidebar"))).toBe(true);

  // Escape closes it, sliding it out and fading the page back.
  const closed = await actAndWatch(page, "escape");
  expect(closed.atOnce).toBe(false);
  expect(closed.sidebar).toContain("transform");
  expect(closed.scrim).toContain("opacity");
  await expectOpen(page, false);
  // The focus goes back to the page.
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".app-shell > .sidebar"))).toBe(false);

  // The app's back (its swipe or Android's back button) closes it too.
  await menuTab(page).tap();
  await expectOpen(page, true);
  await expect.poll(() => page.evaluate(() => {
    const host: Window & { FlowplanNavigation?: { canGoBack: () => boolean } } = window;
    return host.FlowplanNavigation?.canGoBack();
  })).toBe(true);
  expect(await page.evaluate(() => {
    const host: Window & { FlowplanNavigation?: { back: () => boolean } } = window;
    return host.FlowplanNavigation?.back();
  })).toBe(true);
  await expectOpen(page, false);
  // The page stayed where it was.
  await expect(page).toHaveURL(new RegExp(`#page=${doc.id}`));

});

test("Navigation: opening and closing the drawer does not render the open document again", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The drawer is the phone layout's.");
  const doc = await setUp(page);
  await page.goto(`/#page=${doc.id}`);
  await expect(page.locator(".page-content .ProseMirror").first()).toBeVisible();
  await expectOpen(page, false);
  // Let the page settle (its first reloads, presence); nothing in it has
  // the focus, which the drawer would take (a focused editor renders).
  await page.waitForTimeout(1500);
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });

  // React's own record of a component: the first hook of a function
  // component is a new object each time it renders. Found from the
  // editor's DOM by the props of the editor (pageId, generation, onHtml)
  // and of its block controls (editor, onCopyLink).
  const snapshot = () =>
    page.evaluate(() => {
      type Fiber = { tag: number; return: Fiber | null; alternate: Fiber | null; stateNode: unknown; memoizedProps: object | null; memoizedState: unknown };
      // ProseMirror creates its own element; the nearest ancestor that
      // React rendered carries the fiber.
      const fiberKey = (n: Element) => Object.keys(n).find((k): k is `__reactFiber$${string}` => k.startsWith("__reactFiber$"));
      let el: Element | null = document.querySelector(".page-content .ProseMirror");
      while (el && !fiberKey(el)) el = el.parentElement;
      if (!el) throw new Error("no React element around the editor");
      const start: Fiber | undefined = Object.getOwnPropertyDescriptor(el, fiberKey(el)!)?.value;
      if (!start) throw new Error("missing editor fiber");
      // The fiber of the committed tree (a DOM node may point at either twin).
      let root: Fiber = start;
      while (root.return) root = root.return;
      const state = root.stateNode;
      if (!(state instanceof Object) || !("current" in state)) throw new Error("missing current React root");
      const committed = state.current === root;
      let fiber: Fiber | null = committed ? start : start.alternate ?? start;
      type Snapshot = { editor?: unknown; controls?: unknown };
      const found: Snapshot = {};
      for (; fiber; fiber = fiber.return) {
        const props = fiber.memoizedProps;
        if (!props) continue;
        if (!found.controls && "onCopyLink" in props && "editor" in props) found.controls = fiber.memoizedState;
        if (!found.editor && "generation" in props && "onHtml" in props && "pageId" in props) found.editor = fiber.memoizedState;
      }
      const w: Window & { __renders?: Snapshot[] } = window;
      (w.__renders ??= []).push(found);
      const list = w.__renders;
      const [before, after] = list.slice(-2);
      return { found: Object.keys(found).sort(), same: list.length > 1 ? { editor: before.editor === after.editor, controls: before.controls === after.controls } : null };
    });

  // A reload of the page in the background can render the editor at any
  // time, so one of three rounds has to come through untouched.
  let clean = false;
  for (let round = 0; round < 3 && !clean; round++) {
    const first = await snapshot();
    expect(first.found).toEqual(["controls", "editor"]);
    await menuTab(page).tap();
    await expectOpen(page, true);
    await menuTab(page).tap();
    await expectOpen(page, false);
    const second = await snapshot();
    clean = !!second.same?.editor && !!second.same?.controls;
  }
  expect(clean).toBe(true);
});

// A task that stalls the slide (over 50 ms, with the CPU slowed down four
// times). CI runs this spec on its own (.github/workflows/browser.yml, job
// e2ee): next to a shard's other browsers on the same machine, its frames
// stretch and the numbers say nothing about the slide.
const LONG_TASK_MS = 50;

// One opening, measured in the page (see the test below).
const measureSlide = (page: Page) =>
  page.evaluate(
    (longTaskMs) =>
      new Promise<{ firstMove: number; inPlace: number; longTasks: { start: number; duration: number }[]; mobileBeforeEnd: boolean }>((resolve) => {
        const shell = document.querySelector<HTMLElement>(".app-shell")!;
        const sidebar = shell.querySelector<HTMLElement>(":scope > .sidebar")!;
        const main = document.querySelector<HTMLElement>("#main-content")!;
        const longTasks: { start: number; duration: number }[] = [];
        const observer = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) longTasks.push({ start: e.startTime, duration: e.duration });
        });
        try {
          observer.observe({ type: "longtask", buffered: false });
        } catch {}
        const tab = [...document.querySelectorAll<HTMLButtonElement>(".mobile-tab-bar button")].find((b) => (b.getAttribute("aria-label") || "").startsWith("Navigation"))!;
        const width = sidebar.getBoundingClientRect().width;
        let firstMove = -1;
        let mobileBeforeEnd = false;
        const t0 = performance.now();
        let ended = -1;
        sidebar.addEventListener("transitionend", (e) => e.target === sidebar && ended < 0 && (ended = performance.now() - t0));
        tab.click();
        const sample = () => {
          const x = sidebar.getBoundingClientRect().x;
          const now = performance.now() - t0;
          if (firstMove < 0 && x > -width + 1) firstMove = now;
          if (ended < 0 && main.inert) mobileBeforeEnd = true;
          if ((ended >= 0 && x > -1) || now > 3000) {
            const end = ended >= 0 ? ended : now;
            // Give the observer the last entries.
            setTimeout(() => {
              observer.disconnect();
              resolve({
                firstMove,
                inPlace: end,
                longTasks: longTasks.filter((l) => l.start - t0 < end && l.duration > longTaskMs).map((l) => ({ start: Math.round(l.start - t0), duration: Math.round(l.duration) })),
                mobileBeforeEnd,
              });
            }, 50);
            return;
          }
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      }),
    LONG_TASK_MS,
  );

// The page kept a request open past the wait: measured anyway, noted in the report.
function noteNetworkBusy(error: Error) {
  test.info().annotations.push({ type: "network", description: `The network did not go idle before measuring: ${error.message}` });
}

// The slide itself is all the browser does while the drawer opens: the
// app's state for the open drawer (the page inert, the focus, "back") and
// its render come once it has slid in (modules/app-shell/drawer-settle.ts). Measured in
// the page: when the drawer first moves after the tap, when it is in place,
// and the long tasks (over LONG_TASK_MS) of the main thread in between – none,
// with the CPU slowed down to a phone's.
test("Navigation: the drawer moves at once and the slide is free of long tasks", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The drawer is the phone layout's.");
  const doc = await setUp(page);
  await page.goto(`/#page=${doc.id}`);
  await expect(page.locator(".page-content .ProseMirror").first()).toBeVisible();
  await expectOpen(page, false);
  // The first touch loads the phone's own chunk (modules/ui/phone-chunk.ts): done
  // before, as on a phone that was already used. On the document's text: in
  // K-Note's page layout a fixed point (195, 300) lands on "add property",
  // whose sheet then took the Escape that closes the drawer below.
  await page.locator(".page-content .ProseMirror").first().tap();
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(noteNetworkBusy);
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  });
  // A phone's CPU: the main thread four times slower (Chromium's own
  // throttling), so work in the slide shows up as long tasks.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

  // The best of up to three openings: the suite runs several browsers on
  // the same CI machine at once, and their work can land in one slide's
  // frames (alone, the slide moves after about 50 ms with no long task).
  type Slide = Awaited<ReturnType<typeof measureSlide>>;
  const good = (s: Slide) => s.firstMove >= 0 && s.firstMove < 120 && s.longTasks.length === 0;
  let slide = await measureSlide(page);
  for (let attempt = 1; attempt < 3 && !good(slide); attempt++) {
    console.log(`drawer (attempt ${attempt}): first move ${Math.round(slide.firstMove)} ms, long tasks ${JSON.stringify(slide.longTasks)}`);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await expectOpen(page, true);
    await page.keyboard.press("Escape");
    await expectOpen(page, false);
    await page.evaluate(() => {
      const active = document.activeElement;
      if (active instanceof HTMLElement) active.blur();
    });
    // The closing slide has ended before the next opening is measured.
    await expect.poll(() => page.evaluate(() => document.querySelector(".app-shell > .sidebar")?.getAnimations().length ?? 0)).toBe(0);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    slide = await measureSlide(page);
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  console.log(`drawer: first move ${Math.round(slide.firstMove)} ms, in place ${Math.round(slide.inPlace)} ms, long tasks ${JSON.stringify(slide.longTasks)}`);
  // Moving within the first frames (a few at 60 Hz, a slow CI machine).
  expect(slide.firstMove).toBeGreaterThanOrEqual(0);
  expect(slide.firstMove).toBeLessThan(120);
  // In place after its 0.28 s (and some margin).
  expect(slide.inPlace).toBeLessThan(1000);
  expect(slide.mobileBeforeEnd, "the app's state follows the slide").toBe(false);
  expect(slide.longTasks).toEqual([]);
  // And then the rest: inert page, focus in the drawer.
  await expectOpen(page, true);
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".app-shell > .sidebar"))).toBe(true);
});
