import { test, expect, type CDPSession, type Locator, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";
import { holdToShowHandles } from "./tree-handles";

// #1100: in the iPhone app, tapping a page in the drawer's page list – the
// list scrolled a little, one page half under the sticky "Seiten filtern"
// field – moved the whole list up and down by 10–20 px before the page
// opened. A tap must not move the list: no scroll before the page opens,
// no row that moves or changes its height under the finger, no edge
// auto-scroll of the long-press drag before a drag, and the focus the tap
// gives the row (the tree's roving tab stop) comes without scrolling.
//
// Chromium never scrolls what a click focuses; WebKit focuses the row
// (not the button tapped inside it) and may scroll it into view. So besides
// the positions per frame this checks that the mouse event after the tap
// did not focus by itself (its default prevented) and the row has the
// focus all the same (modules/ui/ui/touch-feedback.tsx, installTapFocus).

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setUp(page: Page, tabs: boolean) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabs", sidebarTabs: tabs } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  // The demo account is shared by the specs: once one of them starts its
  // checklist "Erste Schritte" again (e.g. home-optimistic.spec.ts), it lies open
  // over the sidebar's lower half – on a 640 px high window over the row
  // clicked, and Playwright scrolls the list to reach it (not the app).
  if (boot.gettingStarted && !boot.gettingStarted.hidden)
    await page.request.post("/api/command", { headers: { origin }, data: { action: "gettingStarted.hide", workspaceId: boot.workspace.id, hidden: true } });
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const tag = `tap${Date.now()}`;
  // A space of its own: the shared demo account's first space holds the
  // pages of every spec; enough pages for the list to scroll.
  const space = await command({ action: "space.create", workspaceId: boot.workspace.id, name: `Tippen ${tag}` });
  const ids: string[] = [];
  for (let i = 0; i < 24; i++)
    ids.push((await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: space.id, title: `Seite ${String(i).padStart(2, "0")} ${tag}` })).id);
  return { tag, ids };
}

// The page list (.sidebar-scroll) scrolled so that `first` lies half under
// the sticky filter field – as in the report – or, where the phone's
// compact drawer folds the field (#1082), half under the list's top edge.
async function scrollUnderFilter(first: Locator) {
  // The long-press menu can still restore focus and move the list while
  // setting up the tap. Start recording only after the row stays clipped.
  await expect.poll(async () => {
    await first.evaluate((row) => {
      const scroller = row.closest<HTMLElement>(".sidebar-scroll")!;
      const filter = scroller.querySelector<HTMLElement>(".tree-filter")?.getBoundingClientRect();
      const edge = filter && filter.height > 0 ? filter.bottom : scroller.getBoundingClientRect().top;
      scroller.scrollBy({ top: row.getBoundingClientRect().top - edge + 12, behavior: "instant" });
    });
    await first.page().waitForTimeout(200);
    return first.evaluate((row) => {
      const scroller = row.closest<HTMLElement>(".sidebar-scroll")!;
      const filter = scroller.querySelector<HTMLElement>(".tree-filter")?.getBoundingClientRect();
      const edge = filter && filter.height > 0 ? filter.bottom : scroller.getBoundingClientRect().top;
      return edge - row.getBoundingClientRect().top;
    });
  }).toBeGreaterThan(4);
}

type Frame = { t: number; open: boolean; scrollTop: number; top: number; height: number; above: number };

// Every frame until `ms`: the list's scrollTop, the tapped row's top and
// height, and the height of everything in the list above it.
function record(row: Locator, ms: number) {
  return row.evaluate((el, ms) => {
    const frames: Frame[] = [];
    const w: Window & { __tapFrames?: Frame[] } = window;
    w.__tapFrames = frames;
    const scroller = el.closest<HTMLElement>(".sidebar-scroll")!;
    const t0 = performance.now();
    const snap = () => {
      const r = el.getBoundingClientRect();
      frames.push({
        t: Math.round(performance.now() - t0),
        open: !!document.querySelector(".app-shell.nav-open"),
        scrollTop: scroller.scrollTop,
        top: Math.round(r.top * 100) / 100,
        height: Math.round(r.height * 100) / 100,
        above: Math.round((r.top - scroller.getBoundingClientRect().top + scroller.scrollTop) * 100) / 100,
      });
      if (performance.now() - t0 < ms) requestAnimationFrame(snap);
    };
    snap();
  }, ms);
}
const recorded = (page: Page) =>
  page.evaluate(() => {
    const w: Window & { __tapFrames?: Frame[] } = window;
    if (!w.__tapFrames) throw new Error("No frames recorded");
    return w.__tapFrames.slice();
  });

// Whether the mouse event that follows the touch still focused by itself.
function watchMouseDown(page: Page) {
  return page.evaluate(() => {
    const seen: { prevented: boolean }[] = [];
    const w: Window & { __mouseDowns?: typeof seen } = window;
    w.__mouseDowns = seen;
    // Registered after the app's listener on window: sees its verdict.
    window.addEventListener("mousedown", (e) => seen.push({ prevented: e.defaultPrevented }));
  });
}

const touch = (cdp: CDPSession, type: "touchStart" | "touchEnd", at?: { x: number; y: number }) =>
  cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [{ x: at.x, y: at.y, id: 1 }] : [] });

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

// The frames while the drawer still showed the list: nothing moved.
function steady(frames: Frame[]) {
  const shown = frames.filter((f) => f.open);
  expect(shown.length).toBeGreaterThan(3);
  const [first] = shown;
  const moved = shown.filter((f) => f.scrollTop !== first.scrollTop || f.top !== first.top || f.height !== first.height || f.above !== first.above);
  expect(moved.map((f) => `${f.t} ms: scrollTop ${first.scrollTop}→${f.scrollTop}, top ${first.top}→${f.top}, height ${first.height}→${f.height}`)).toEqual([]);
}

for (const tabs of [true, false])
  test(`phone: a tap on a page near the top of the scrolled list does not move it (#1100, tabs ${tabs ? "on" : "off"})`, async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "The drawer and touch are the phone's; the desktop case is below.");
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const { tag, ids } = await setUp(page, tabs);
    try {
      await page.goto("/#home");
      await openDrawer(page);
      const row = (i: number) => page.locator(`.sidebar .page-nav[data-page-id="${ids[i]}"]`);
      // The handle of the page tapped below shows once it was held (the
      // compact drawer, #1082).
      await row(1).scrollIntoViewIfNeeded();
      await holdToShowHandles(page, row(1));
      await row(0).scrollIntoViewIfNeeded();
      await scrollUnderFilter(row(0));
      // The page right below the half-hidden one: in the drag's top edge zone.
      const target = row(1);
      const title = target.locator(".page-nav-title");
      const box = (await title.boundingBox())!;
      const at = { x: box.x + 40, y: box.y + box.height / 2 };
      const cdp = await page.context().newCDPSession(page);

      // 1. The drag handle, held shorter than a long press and longer than
      //    the press feedback's delay: nothing scrolls, nothing lifts.
      const handle = target.locator(".nav-drag");
      const hb = (await handle.boundingBox())!;
      await record(target, 700);
      await touch(cdp, "touchStart", { x: hb.x + hb.width / 2, y: hb.y + hb.height / 2 });
      await page.waitForTimeout(200);
      await touch(cdp, "touchEnd");
      await page.waitForTimeout(600);
      steady(await recorded(page));

      // 2. Held past the long press without moving: the page lifts, the
      //    list stays (no edge auto-scroll before the finger goes anywhere).
      await record(target, 1000);
      await touch(cdp, "touchStart", { x: hb.x + hb.width / 2, y: hb.y + hb.height / 2 });
      await page.waitForTimeout(700);
      await touch(cdp, "touchEnd");
      await page.waitForTimeout(400);
      steady(await recorded(page));
      await expect(page.locator(".app-shell.nav-open")).toHaveCount(1);
      // Still in its place.
      await expect(page.locator(`.sidebar .page-nav[data-page-id]`).filter({ hasText: tag }).first()).toHaveAttribute("data-page-id", ids[0]);

      // 3. The tap on the title: the list stays put until the page opens.
      await watchMouseDown(page);
      await record(target, 1500);
      await touch(cdp, "touchStart", at);
      await page.waitForTimeout(90);
      await touch(cdp, "touchEnd");
      await expect(page.locator(".app-shell.nav-open")).toHaveCount(0);
      await page.waitForTimeout(300);
      steady(await recorded(page));
      // The page opened; the row took the focus without the browser's own
      // focus of the mouse event (which WebKit scrolls into view).
      await expect(target).toHaveClass(/\bselected\b/);
      const mouseDowns = await page.evaluate(() => {
        const w: Window & { __mouseDowns?: { prevented: boolean }[] } = window;
        return w.__mouseDowns;
      });
      expect(mouseDowns).toEqual([{ prevented: true }]);
      await cdp.detach();
      expect(errors).toEqual([]);
    } finally {
      await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabs", sidebarTabs: true } });
    }
  });

test("desktop: a click on a page near the top of the scrolled list does not move it (#1100)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The phone's taps are above.");
  await page.setViewportSize({ width: 1280, height: 640 });
  const { ids } = await setUp(page, true);
  await page.goto("/#home");
  // Hydrated first: the fork renders the sidebar on the server, and its
  // first layout pass puts a list scrolled before then back to the top.
  await expect(page.locator("aside.sidebar:not([inert])")).toBeVisible();
  const row = (i: number) => page.locator(`.sidebar .page-nav[data-page-id="${ids[i]}"]`);
  await row(0).scrollIntoViewIfNeeded();
  await scrollUnderFilter(row(0));
  const target = row(1);
  const before = await target.evaluate((el) => ({ top: el.getBoundingClientRect().top, scrollTop: el.closest(".sidebar-scroll")!.scrollTop }));
  await target.locator(".page-nav-title").click();
  await expect(target).toHaveClass(/\bselected\b/);
  const after = await target.evaluate((el) => ({ top: el.getBoundingClientRect().top, scrollTop: el.closest(".sidebar-scroll")!.scrollTop }));
  expect(after).toEqual(before);
});
