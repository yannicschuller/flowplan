import { test, expect, type Page } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// The desktop app's own title bar on Windows and Linux (#1374,
// app/desktop-chrome.css): under data-desktop-titlebar="overlay" – which
// the app sets on <html>, faked here – the top bar is the window's drag
// area with its buttons and fields clickable, it leaves room at its right
// for the system's window buttons (Chromium's env(titlebar-area-*), only
// in the app; a browser falls back to 0) and the update button, and names
// its colours for the window buttons. In a browser, in full screen or
// without the attribute nothing of it applies.

type Probe = {
  region: string;
  buttonRegion: string;
  sidebarRegion: string;
  padding: number;
  controls: string;
  color: string;
  symbol: string;
};

const probe = (page: Page) =>
  page.evaluate((): Probe => {
    const region = (el: Element | null) => {
      if (!el) return "missing";
      const style = getComputedStyle(el);
      return style.getPropertyValue("-webkit-app-region") || style.getPropertyValue("app-region") || "";
    };
    const topbar = document.querySelector(".topbar")!;
    const root = getComputedStyle(document.documentElement);
    return {
      region: region(topbar),
      buttonRegion: region(Array.from(topbar.querySelectorAll("button")).find((b) => b.getClientRects().length > 0) || null),
      sidebarRegion: region(document.querySelector("aside.sidebar .sidebar-toolbar")),
      padding: parseFloat(getComputedStyle(topbar).paddingRight),
      controls: root.getPropertyValue("--desktop-titlebar-controls").trim(),
      color: root.getPropertyValue("--desktop-titlebar-color").trim(),
      symbol: root.getPropertyValue("--desktop-titlebar-symbol-color").trim(),
    };
  });

const setFrame = (page: Page, frame: { titlebar?: string | null; fullScreen?: boolean; insetRight?: number; theme?: "light" | "dark" }) =>
  page.evaluate((f) => {
    const root = document.documentElement;
    if (f.titlebar) root.setAttribute("data-desktop-titlebar", f.titlebar);
    else root.removeAttribute("data-desktop-titlebar");
    if (f.fullScreen) root.setAttribute("data-desktop-fullscreen", "");
    else root.removeAttribute("data-desktop-fullscreen");
    // The app sets it through the CSSOM, as here (no style attribute).
    root.style.setProperty("--desktop-titlebar-inset-right", `${f.insetRight || 0}px`);
    if (f.theme) root.setAttribute("data-theme", f.theme);
  }, frame);

test("the desktop app's overlay title bar: drag area, room for the window buttons, their colours (#1374)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The app's window frame is a wide-screen layout.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.goto("/#home");
  await expect(page.locator(".topbar button:visible").first()).toBeVisible({ timeout: 60_000 });

  // A browser: nothing of the app's frame.
  await setFrame(page, { titlebar: null });
  const browser = await probe(page);
  expect(browser.region).not.toBe("drag");
  expect(browser.controls).toBe("");
  expect(browser.color).toBe("");
  expect(browser.padding).toBe(14);

  // The app with the overlay: the top bar and the sidebar's head drag the
  // window, the buttons in them do not.
  await setFrame(page, { titlebar: "overlay", theme: "light" });
  const light = await probe(page);
  expect(light.region).toBe("drag");
  expect(light.sidebarRegion).toBe("drag");
  expect(light.buttonRegion).toBe("no-drag");
  // The window buttons' room comes from env(titlebar-area-*), which only
  // the app's window has: a browser substitutes the fallbacks (0 px room).
  expect(light.controls.replace(/\s+/g, " ")).toBe("max(0px, calc(100vw - 0px - 100vw))");
  expect(light.padding).toBe(14);
  // The buttons' colours: the look's own background and text.
  expect(light.color.toLowerCase()).toBe("#fff");
  expect(light.symbol.toLowerCase()).toBe("#252522");
  await setFrame(page, { titlebar: "overlay", theme: "dark" });
  const dark = await probe(page);
  expect(dark.color.toLowerCase()).toBe("#202020");
  expect(dark.symbol.toLowerCase()).toBe("#f0efed");

  // The update button's room adds to the window buttons'.
  await setFrame(page, { titlebar: "overlay", insetRight: 48, theme: "light" });
  expect((await probe(page)).padding).toBe(48);

  // Full screen: no window buttons, no drag area.
  await setFrame(page, { titlebar: "overlay", fullScreen: true });
  const full = await probe(page);
  expect(full.region).not.toBe("drag");
  expect(full.color).toBe("");

  // The rule itself, as the stylesheet has it: the room from env().
  const rule = await page.evaluate(() => {
    // K-Note: the legacy sheets sit in @layer legacy, so the rule is looked for in nested rules too.
    const rules = (list: CSSRuleList): CSSRule[] =>
      Array.from(list).flatMap((r) => (r instanceof CSSGroupingRule ? rules(r.cssRules) : [r]));
    for (const sheet of Array.from(document.styleSheets))
      for (const r of rules(sheet.cssRules))
        if (r instanceof CSSStyleRule && r.selectorText.includes('data-desktop-titlebar="overlay"') && r.selectorText.trim().endsWith(".topbar"))
          return r.style.getPropertyValue("padding-right");
    return "";
  });
  expect(rule).toContain("--desktop-titlebar-controls");
  expect(rule).toContain("--desktop-titlebar-inset-right");
});

// macOS (#1543): the app sets its frame on <html> before the page's scripts
// run. A page React has to build anew (the server's page and the first render
// differ, here a changed element) loses every attribute React did not set, and
// the traffic lights lay over the logo.
test("the traffic lights' room stays when React builds the page anew (#1543)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The app's window frame is a wide-screen layout.");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    const apply = () => {
      const root = document.documentElement;
      if (!root) return false;
      root.setAttribute("data-desktop-titlebar", "inset");
      root.style.setProperty("--desktop-titlebar-inset-left", "88px");
      return true;
    };
    if (apply()) return;
    const early = new MutationObserver(() => apply() && early.disconnect());
    early.observe(document, { childList: true });
  });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const head = page.locator("aside.sidebar .sidebar-toolbar");
  const room = () => head.evaluate((el) => getComputedStyle(el).paddingLeft);

  await page.goto("/#home");
  await expect(page.locator(".topbar button:visible").first()).toBeVisible({ timeout: 60_000 });
  expect(await room()).toBe("88px");

  await page.route(
    (url) => url.pathname === "/",
    async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/(<body[^>]*>[\s\S]*?)<(?:main|div) (class="[^"]*")/, "$1<article $2");
      await route.fulfill({ response, body });
    },
  );
  const rebuilt = page.waitForEvent("pageerror", (error) => /#418|[Hh]ydrat/.test(error.message));
  await page.reload();
  await rebuilt;
  await expect(page.locator(".topbar button:visible").first()).toBeVisible({ timeout: 60_000 });
  expect(await room()).toBe("88px");
  expect(await page.evaluate(() => document.documentElement.getAttribute("data-desktop-titlebar"))).toBe("inset");
});
