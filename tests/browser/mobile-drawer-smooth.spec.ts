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
