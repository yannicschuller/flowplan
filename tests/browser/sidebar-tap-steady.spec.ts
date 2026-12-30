import { test, expect, type CDPSession, type Locator, type Page } from "@playwright/test";

// #801: in the iPhone app, tapping a page or a favourite in the sidebar
// moved it a little down and back – and other rows of the sidebar with it.
// Two things of 0.12.4 met in WebKit: the press feedback dimmed a row with
// an opacity transition (an animated opacity gets a compositing layer of
// its own there, snapped to device pixels), and every page row carried its
// drop lines at rest (positioned, transformed boxes in the 2 px gap between
// two rows), which bridged the rows for WebKit's overlap test so the rows
// below the tapped one went into layers too. Now a row's dim does not
// animate and a drop line only exists while it marks its row.
//
// Chromium shows neither shift, so this checks the conditions per frame,
// with real touch events (DevTools protocol): only the tapped row has
// data-pressing, no row moves vertically or gets a transform, the dim does
// not animate, and no row has a drop line box.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const IOS_APP_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 FlowplanMobile/1.1.13";

async function setUp(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
    // The app's web view (flowplan-app, src/bridge-script.ts).
    const w = window as unknown as Record<string, unknown>;
    w.ReactNativeWebView = { postMessage: () => {} };
    w.FlowplanApp = { platform: "ios", version: "1.1.13", refresh: () => {}, haptic: () => {}, backState: () => {}, openSettings: () => {} };
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const stamp = Date.now();
  const titles: string[] = [];
  const ids: string[] = [];
  for (let i = 0; i < 4; i++) {
    const title = `Tippen ${i} ${stamp}`;
    const created = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" });
    titles.push(title);
    ids.push(created.id);
  }
  await command({ action: "favorite", pageId: ids[0], value: true });
  return { titles, ids };
}

const tabBar = (page: Page) => page.getByRole("navigation", { name: "Schnellnavigation" });

async function openDrawer(page: Page) {
  await tabBar(page).getByRole("button", { name: /^Navigation öffnen/ }).tap();
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(1);
  // The slide has ended: the drawer stands at the left edge.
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

type Frame = {
  t: number;
  drawerX: number;
  rows: { key: string; y: number; x: number; transform: string; scale: string; translate: string; pressing: string[]; lines: string[] }[];
};

// Every frame: the box of each sidebar row of this test (its pages and the
// favourite – the shared demo workspace holds the rows of other specs too,
// and reading all of them every frame took most of the test's minute), its
// transforms, which of its elements are pressed, and whether it has drop
// line boxes.
function record(page: Page, titles: string[]) {
  return page.evaluate((titles) => {
    const frames: Frame[] = [];
    (window as unknown as { __frames: Frame[] }).__frames = frames;
    const t0 = performance.now();
    const snap = () => {
      const drawer = document.querySelector(".app-shell > .sidebar")!;
      const ours = [...document.querySelectorAll<HTMLElement>(".sidebar .page-nav, .sidebar .favorite-nav")].filter((el) =>
        titles.some((title) => (el.textContent ?? "").includes(title)),
      );
      const rows = ours.map((el, i) => {
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        const pressing = [el, ...el.querySelectorAll("*")]
          .filter((e) => e.hasAttribute("data-pressing") || e.hasAttribute("data-pressed-out") || e.hasAttribute("data-drag-pressing"))
          .map((e) => `${e.className}|${e.getAttribute("data-pressing") ?? e.getAttribute("data-pressed-out") ?? "drag"}`);
        const lines = (["::before", "::after"] as const).filter((p) => {
          const s = getComputedStyle(el, p);
          return el.matches(".page-nav[data-page-id]") && s.content !== "none" && s.display !== "none";
        });
        return {
          key: `${i}:${(el.textContent ?? "").trim().slice(0, 24)}`,
          y: Math.round(r.y * 100) / 100,
          x: Math.round(r.x * 100) / 100,
          transform: style.transform,
          scale: style.scale,
          translate: style.translate,
          pressing,
          lines: [...lines],
        };
      });
      frames.push({ t: Math.round(performance.now() - t0), drawerX: drawer.getBoundingClientRect().x, rows });
      if (performance.now() - t0 < 1200) requestAnimationFrame(snap);
    };
    requestAnimationFrame(snap);
  }, titles);
}
const frames = (page: Page) => page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames.slice());

const touch = (cdp: CDPSession, type: "touchStart" | "touchEnd", at?: { x: number; y: number }) =>
  cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [{ x: at.x, y: at.y, id: 1 }] : [] });

// Holds a finger on `target` (long enough for the press to show), checks
// it is dimmed without a transition, lets go, and checks every frame.
async function tapAndCheck(page: Page, target: Locator, pressedClass: string, titles: string[]) {
  await expect(target).toBeVisible();
  // The demo workspace is shared by the specs: the row may lie further down.
  await target.scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const box = (await target.boundingBox())!;
  const at = { x: box.x + Math.min(80, box.width / 2), y: box.y + box.height / 2 };
  await record(page, titles);
  await page.waitForTimeout(50);
  const cdp = await page.context().newCDPSession(page);
  // The finger rests just past the press delay (PRESS_DELAY_MS, 60 ms) and
  // well below a long press (LONG_PRESS_MS, 300 ms): held longer, the row
  // lifts for dragging, the tap opens nothing and the drawer stays open.
  // So nothing is waited for while the finger is down: the page itself looks
  // at the row when its press shows (a read from here took a busy runner
  // longer than a long press), and the finger lifts after a fixed time.
  // The dim is there at once: nothing animates (no layer of its own in WebKit).
  await target.evaluate((el) => {
    type Dim = { pressing: string | null; opacity: string; running: string[] };
    (window as unknown as { __dim: Promise<Dim | null> }).__dim = new Promise((resolve) => {
      const seen = new MutationObserver(() => {
        if (!el.hasAttribute("data-pressing")) return;
        seen.disconnect();
        resolve({
          pressing: el.getAttribute("data-pressing"),
          opacity: getComputedStyle(el).opacity,
          running: el.getAnimations().map((a) => (a as CSSTransition).transitionProperty ?? a.constructor.name),
        });
      });
      seen.observe(el, { attributes: true, attributeFilter: ["data-pressing"] });
      setTimeout(() => resolve(null), 5000);
    });
  });
  const down = touch(cdp, "touchStart", at);
  await new Promise((done) => setTimeout(done, 140));
  await Promise.all([down, touch(cdp, "touchEnd")]);
  const dim = await page.evaluate(() => (window as unknown as { __dim: Promise<{ pressing: string | null; opacity: string; running: string[] } | null> }).__dim);
  if (!dim) throw new Error("The press did not show");
  expect(dim.pressing).toBe("row");
  expect(dim.opacity).toBe("0.75");
  expect(dim.running).toEqual([]);
  await cdp.detach();
  // The way back does not animate either.
  await expect.poll(() => target.evaluate((el) => (el.isConnected ? getComputedStyle(el).opacity : "1"))).toBe("1");
  await page.waitForTimeout(1300);

  const all = await frames(page);
  expect(all.length).toBeGreaterThan(10);
  const [first] = all;
  // The test's own rows (four pages, the favourite) are all there.
  expect(first.rows.length).toBeGreaterThanOrEqual(titles.length);
  // Collected over every frame and row, checked once: an expect() per value
  // and frame made the test take most of its minute on a busy runner.
  const violations: string[] = [];
  for (const frame of all) {
    // The drawer slides away after the tap: rows may move sideways with
    // it, all by the same amount – never up or down, and never on their own.
    const dx = frame.drawerX - first.drawerX;
    const keys = frame.rows.map((r) => r.key).join(" / ");
    if (keys !== first.rows.map((r) => r.key).join(" / ")) violations.push(`${frame.t} ms: rows ${keys}`);
    frame.rows.forEach((row, i) => {
      const was = first.rows[i];
      if (!was) return;
      const where = `${row.key} at ${frame.t} ms`;
      if (row.y !== was.y) violations.push(`${where}: y ${was.y} -> ${row.y}`);
      if (!(Math.abs(row.x - was.x - dx) < 0.05)) violations.push(`${where}: x ${was.x} -> ${row.x}, drawer moved ${dx}`);
      if (row.transform !== "none" || row.scale !== "none" || row.translate !== "none")
        violations.push(`${where}: transform ${row.transform}, scale ${row.scale}, translate ${row.translate}`);
      if (row.lines.length) violations.push(`${where}: drop line ${row.lines.join(", ")}`);
    });
    // Only the tapped row reacts.
    const pressed = frame.rows.filter((r) => r.pressing.length);
    if (pressed.length > 1) violations.push(`${frame.t} ms: pressed ${pressed.map((r) => r.key).join(", ")}`);
    for (const row of pressed)
      if (!row.pressing.every((p) => p.startsWith(pressedClass))) violations.push(`${frame.t} ms: ${row.key} pressed as ${row.pressing}`);
  }
  expect(violations).toEqual([]);
  // And it did react.
  expect(all.some((f) => f.rows.some((r) => r.pressing.length))).toBe(true);
}

test.use({ userAgent: IOS_APP_UA });

test("a tap on a sidebar page or favourite: only that row dims, no row moves (#801)", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The drawer and the press feedback are the phone's.");
  const { titles, ids } = await setUp(page);
  await page.goto("/#home");

  // A page of the tree.
  await openDrawer(page);
  const row = page.locator(`.sidebar .page-nav[data-page-id="${ids[2]}"] .page-nav-title`);
  await tapAndCheck(page, row, "page-nav-title", titles);
  // The tap opened the page and closed the drawer.
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(0);
  await expect(page.locator(`.sidebar .page-nav[data-page-id="${ids[2]}"]`)).toHaveClass(/\bselected\b/);

  // A favourite (Favoriten starts folded on phones).
  await openDrawer(page);
  const favourites = page.locator(".sidebar .favorites-section").getByRole("button", { name: "Favoriten", exact: true });
  if ((await favourites.getAttribute("aria-expanded")) !== "true") await favourites.tap();
  const favourite = page.locator(".sidebar #favorites-list .favorite-nav", { hasText: titles[0] });
  await expect(favourite).toBeVisible();
  await page.waitForTimeout(300);
  await tapAndCheck(page, favourite, "favorite-nav", titles);
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(0);
});
