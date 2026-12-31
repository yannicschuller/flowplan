import { test, expect, type CDPSession, type Locator, type Page } from "@playwright/test";

// #1155: in the iPhone app, a swipe that scrolled the drawer's page tree
// left the row where the finger came down light grey – after each scroll
// another one, while nothing was selected or opened. iOS keeps :hover on
// what a finger touched, and the row's hover background (.page-nav:hover)
// was drawn on touch screens too. Hover backgrounds are for a mouse only
// now (@media (hover: hover)); under a finger a row answers through the
// press feedback (data-pressing, components/touch-feedback.tsx), which a
// scroll ends.
//
// Chromium's synthetic touches do not set :hover, so besides the scroll
// itself the hover a real touch leaves behind is forced through the
// DevTools protocol on the row and its ancestors.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setUp(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  // The shared demo account's checklist "Erste Schritte" may lie open over
  // the sidebar's lower half.
  if (boot.gettingStarted && !boot.gettingStarted.hidden)
    await page.request.post("/api/command", { headers: { origin }, data: { action: "gettingStarted.hide", workspaceId: boot.workspace.id, hidden: true } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const tag = `grau${Date.now()}`;
  // A space of its own with enough pages for the list to scroll.
  const space = await command({ action: "space.create", workspaceId: boot.workspace.id, name: `Wischen ${tag}` });
  const ids: string[] = [];
  for (let i = 0; i < 24; i++)
    ids.push((await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: space.id, title: `Seite ${String(i).padStart(2, "0")} ${tag}` })).id);
  return { tag, ids };
}

async function openDrawer(page: Page) {
  await page.getByRole("navigation", { name: "Schnellnavigation" }).getByRole("button", { name: /^Navigation öffnen/ }).tap();
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(1);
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

// A one-finger swipe up the list from `at`, as the touch screen sends it.
async function swipeUp(cdp: CDPSession, page: Page, at: { x: number; y: number }, distance: number) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...at, id: 1 }] });
  // Longer than the press feedback's delay: the press was shown, the
  // scroll has to end it.
  await page.waitForTimeout(120);
  for (let i = 1; i <= 12; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: at.x, y: at.y - (distance * i) / 12, id: 1 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(400);
}

// :hover on the row and its ancestors, as iOS leaves it after a touch.
async function forceHover(cdp: CDPSession, target: Locator, on: boolean) {
  const handle = await target.elementHandle();
  if (!handle) throw new Error("no element");
  const depth = await handle.evaluate((el) => {
    let n = 0;
    for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
      e.setAttribute("data-hover-chain", String(n));
      n++;
    }
    return n;
  });
  const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
  for (let i = 0; i < depth; i++) {
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: `[data-hover-chain="${i}"]` });
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: on ? ["hover"] : [] });
  }
  await handle.evaluate(() => document.querySelectorAll("[data-hover-chain]").forEach((e) => e.removeAttribute("data-hover-chain")));
}

const TRANSPARENT = "rgba(0, 0, 0, 0)";

// The rows of the space that show a background or a press (none is
// selected: the home page is open).
const marked = (page: Page, tag: string) =>
  page.locator(".sidebar .page-nav[data-page-id]").evaluateAll(
    (rows, tag) =>
      rows
        .filter((row) => row.textContent?.includes(tag))
        .filter((row) => getComputedStyle(row).backgroundColor !== "rgba(0, 0, 0, 0)" || row.hasAttribute("data-pressing"))
        .map((row) => `${row.textContent?.trim()}: ${getComputedStyle(row).backgroundColor} ${row.getAttribute("data-pressing") ?? ""}`),
    tag,
  );

test("phone: a swipe that scrolls the page tree leaves no row grey (#1155)", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Touch and the drawer are the phone's.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { tag, ids } = await setUp(page);
  await page.goto("/#home");
  // A touch screen has no hover: the mouse's hover styles must not apply.
  expect(await page.evaluate(() => matchMedia("(hover: hover)").matches)).toBe(false);
  await openDrawer(page);
  // Nothing fades while it is measured.
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation: none !important; }" });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const row = (i: number) => page.locator(`.sidebar .page-nav[data-page-id="${ids[i]}"]`);

  for (const i of [4, 10]) {
    const start = row(i);
    await start.scrollIntoViewIfNeeded();
    const box = (await start.locator(".page-nav-title").boundingBox())!;
    const scroller = page.locator(".sidebar-scroll");
    const before = await scroller.evaluate((el) => el.scrollTop);
    await swipeUp(cdp, page, { x: box.x + Math.min(40, box.width / 2), y: box.y + box.height / 2 }, 160);
    // The list scrolled and the drawer stayed open, nothing opened.
    expect(await scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(before + 40);
    await expect(page.locator(".app-shell.nav-open")).toHaveCount(1);
    await expect(page.locator(".sidebar .page-nav.selected")).toHaveCount(0);
    expect(await marked(page, tag)).toEqual([]);

    // The hover iOS keeps on the row where the finger came down.
    await forceHover(cdp, start, true);
    expect(await start.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(TRANSPARENT);
    expect(await marked(page, tag)).toEqual([]);
    await forceHover(cdp, start, false);
  }

  // A long press still works: the page's menu opens.
  const held = row(12);
  await held.scrollIntoViewIfNeeded();
  const hb = (await held.locator(".page-nav-title").boundingBox())!;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: hb.x + 40, y: hb.y + hb.height / 2, id: 1 }] });
  await page.waitForTimeout(700);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect(page.getByRole("menu", { name: /^Aktionen für/ })).toBeVisible();
  expect(errors).toEqual([]);
});

// Tapping "Settings" leaves the finger's place on a row of the page that
// just opened: it looked chosen. Every highlight for the mouse stands in a
// (hover: hover) block now (tests/hover-touch.test.ts), here the settings' list.
test("phone: the row under the finger after opening the settings is not grey", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Touch is the phone's.");
  await setUp(page);
  await page.goto("/#settings");
  const row = page.locator(".sv-side-list a:not([aria-current])").first();
  await expect(row).toBeVisible();
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; animation: none !important; }" });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const look = () => row.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).color]);
  const before = await look();
  expect(before[0]).toBe(TRANSPARENT);
  await forceHover(cdp, row, true);
  expect(await look()).toEqual(before);
});
