import { test, expect, type Page } from "@playwright/test";

// The phone shell's gestures and bottom bar:
// - #682: only a touch screen has an on-screen keyboard. A desktop window
//   at phone width made lower is no keyboard: the tab bar stays.
// - #687: a second swipe right after the first follows the finger – the
//   first one's clean-up no longer wipes it mid-drag.
// - #701: the dimmed page fades by the stylesheet, so "reduce motion" ends
//   the fade at once.

const IPHONE_APP_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 FlowplanMobile/1.4.0";

test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--overscroll-history-navigation=0", "--disable-features=OverscrollHistoryNavigation"],
  },
});

const origin = () => process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setUp(page: Page, inApp: boolean) {
  await page.request.post("/api/auth/demo", { headers: { origin: origin() } });
  await page.request.post("/api/command", { headers: { origin: origin() }, data: { action: "profile.onboarded" } });
  await page.addInitScript((inApp) => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
    const w = window as unknown as Record<string, unknown>;
    const edge: string[] = [];
    w.__edge = edge;
    if (inApp) {
      w.ReactNativeWebView = { postMessage: () => {} };
      w.FlowplanApp = {
        platform: "ios",
        version: "1.4.0",
        refresh: () => {},
        haptic: () => {},
        backState: () => {},
        openSettings: () => {},
        edgeSwipe: (mode: string) => edge.push(mode),
      };
    }
  }, inApp);
}

const tabBar = (page: Page) => page.getByRole("navigation", { name: "Schnellnavigation" });
const sidebar = (page: Page) => page.locator(".app-shell > .sidebar");
const shell = (page: Page) => page.locator(".app-shell");
const sidebarX = async (page: Page) => Math.round((await sidebar(page).boundingBox())?.x ?? NaN);

// A one-finger touch, as CDP touch events.
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", x = 0, y = 0) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  // From x0 to x1 at y, in `steps` moves 16 ms apart.
  const drag = async (x0: number, x1: number, y = 420, steps = 8) => {
    await send("touchStart", x0, y);
    for (let i = 1; i <= steps; i++) {
      await send("touchMove", x0 + ((x1 - x0) * i) / steps, y);
      await page.waitForTimeout(16);
    }
  };
  return { send, drag, detach: () => cdp.detach() };
}

async function workspaceReady(page: Page) {
  await page.goto("/#home");
  await expect(tabBar(page)).toBeVisible();
  // The swipe handler is listening once it told the app (lib/edge-swipe-pref.ts).
  await expect.poll(() => page.evaluate(() => (window as unknown as { __edge: string[] }).__edge.length)).toBeGreaterThan(0);
}

test.describe("tab bar (#682)", () => {
  test("a desktop window at phone width made lower keeps its tab bar", async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "A fine pointer: the desktop project.");
    await setUp(page, false);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/#home");
    await expect(tabBar(page)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 520 });
    await page.waitForTimeout(400);
    await expect(shell(page)).not.toHaveClass(/\bkeyboard-open\b/);
    await expect(tabBar(page)).toBeVisible();
    // Not even with a text field focused (a hardware keyboard).
    await page.evaluate(() => {
      const field = document.createElement("input");
      field.type = "text";
      document.querySelector(".main")!.prepend(field);
      field.focus();
    });
    await page.waitForTimeout(400);
    await expect(shell(page)).not.toHaveClass(/\bkeyboard-open\b/);
    await expect(tabBar(page)).toBeVisible();
  });
});

test.describe("drawer swipe", () => {
  test.use({ userAgent: IPHONE_APP_UA, viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("a second swipe right after the first follows the finger (#687)", async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "Touch emulation runs in the mobile project.");
    await setUp(page, true);
    await workspaceReady(page);
    // With the sidebar's tabs (#1082) a swipe to the left in the list shows
    // the next tab while there is one (components/sidebar-tab-swipe.ts);
    // past the last tab it is the drawer's. The drawer shows its last tab.
    const list = sidebar(page).locator(".sidebar-scroll");
    if ((await list.getAttribute("data-tab-swipe-next")) !== null) {
      await tabBar(page).getByRole("button", { name: /^Navigation öffnen/ }).tap();
      await expect(shell(page)).toHaveClass(/\bnav-open\b/);
      const last = sidebar(page).getByRole("tablist", { name: "Seitenleiste" }).getByRole("tab").last();
      await last.tap();
      await expect(last).toHaveAttribute("aria-selected", "true");
      await expect(list).not.toHaveAttribute("data-tab-swipe-next", "");
      await tabBar(page).getByRole("button", { name: "Navigation schließen" }).tap();
      await expect(shell(page)).not.toHaveClass(/\bnav-open\b/);
      await expect.poll(() => page.evaluate(() => Math.round(document.querySelector(".app-shell > .sidebar")!.getBoundingClientRect().right))).toBeLessThanOrEqual(0);
    }
    const touch = await finger(page);
    // Open with a quick swipe: released while moving, it settles open.
    await touch.drag(3, 300);
    await touch.send("touchEnd");
    // At once (well inside the first release's 220 ms) a swipe to the left
    // on the open drawer, held half way.
    await touch.drag(250, 100, 420, 6);
    await expect.poll(() => sidebarX(page)).toBe(-150);
    // Held there past the first release's clean-up: still under the finger.
    await page.waitForTimeout(400);
    expect(await sidebarX(page)).toBe(-150);
    // Back to the right and let go: it settles open.
    await touch.drag(100, 380, 420, 6);
    await page.waitForTimeout(150);
    await touch.send("touchEnd");
    await expect(shell(page)).toHaveClass(/\bnav-open\b/);
    await expect.poll(() => sidebarX(page)).toBe(0);
    // Settled, the stylesheet has the drawer again: no inline place left.
    await expect.poll(() => sidebar(page).getAttribute("style")).toBeNull();
    await touch.detach();
  });

  for (const reduce of [false, true]) {
    test(`the dimmed page fades by the stylesheet${reduce ? ", at once with reduce motion" : ""} (#701)`, async ({ page }, info) => {
      test.skip(info.project.name !== "mobile", "Touch emulation runs in the mobile project.");
      await page.emulateMedia({ reducedMotion: reduce ? "reduce" : "no-preference" });
      await setUp(page, true);
      await workspaceReady(page);
      const touch = await finger(page);
      await touch.drag(3, 300);
      await page.waitForTimeout(150);
      await touch.send("touchEnd");
      // Right after the release, while it settles.
      const scrim = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>(".app-shell > .mobile-scrim")!;
        return {
          settling: el.classList.contains("drawer-settling"),
          inline: el.style.transition,
          duration: parseFloat(getComputedStyle(el).transitionDuration),
        };
      });
      expect(scrim.settling).toBe(true);
      expect(scrim.inline).toBe("");
      if (reduce) expect(scrim.duration).toBeLessThan(0.02);
      else expect(scrim.duration).toBeCloseTo(0.18, 2);
      await expect(shell(page)).toHaveClass(/\bnav-open\b/);
      // Settled: class and inline opacity are gone, the scrim stays shown.
      await expect.poll(() => page.locator(".mobile-scrim").getAttribute("class")).not.toContain("drawer-settling");
      await expect(page.locator(".mobile-scrim")).toBeVisible();
      await touch.detach();
    });
  }
});
