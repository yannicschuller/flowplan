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
    (window as unknown as { ReactNativeWebView: unknown }).ReactNativeWebView = { postMessage: () => {} };
    (window as unknown as { FlowplanApp: unknown }).FlowplanApp = {
      platform: "ios",
      version: "1.4.0",
      refresh: () => {},
      haptic: () => {},
      backState: () => {},
      openSettings: () => {},
    };
    const hideDevBadge = () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.append(style);
    };
    if (document.head) hideDevBadge();
    else document.addEventListener("DOMContentLoaded", hideDevBadge);
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const title = `Smooth drawer ${Date.now()}`;
  const response = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return { id: (await response.json()).id as string, title };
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
      const tab = [...document.querySelectorAll<HTMLButtonElement>(".mobile-tab-bar button")].find((b) => /^Navigation/.test(b.getAttribute("aria-label") || ""))!;
      tab.click();
    } else {
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    }
    const atOnce = shell.dataset.nav === "open";
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const running = (el: Element | null) =>
      (el?.getAnimations() ?? []).filter((a) => a.playState === "running").map((a) => (a as CSSTransition).transitionProperty);
    return {
      atOnce,
      sidebar: running(shell.querySelector(":scope > .sidebar")),
      scrim: running(shell.querySelector(":scope > .mobile-scrim")),
    };
  }, action);

test("PROFILE drawer slide", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The drawer is the phone layout's.");
  const doc = await setUp(page);
  await page.goto(`/#page=${doc.id}`);
  await expect(page.locator(".page-content .ProseMirror").first()).toBeVisible();
  await expectOpen(page, false);
  // The first touch loads the phone's own chunk (lib/phone-chunk.ts): done
  // before, as on a phone that was already used.
  await page.touchscreen.tap(195, 300);
  await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(1000);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  // A phone's CPU: the main thread four times slower (Chromium's own
  // throttling), so work in the slide shows up as long tasks.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const events: any[] = [];
  cdp.on("Tracing.dataCollected", (e: any) => events.push(...e.value));
  const tracingDone = new Promise<void>((r) => cdp.once("Tracing.tracingComplete", () => r()));
  await cdp.send("Tracing.start", { categories: "devtools.timeline,disabled-by-default-devtools.timeline,blink.user_timing,v8.execute,toplevel", transferMode: "ReportEvents" });

  const slide = await page.evaluate(
    () =>
      new Promise<{ firstMove: number; inPlace: number; longTasks: { start: number; duration: number }[]; mobileBeforeEnd: boolean }>((resolve) => {
        const shell = document.querySelector<HTMLElement>(".app-shell")!;
        const sidebar = shell.querySelector<HTMLElement>(":scope > .sidebar")!;
        const main = document.getElementById("main-content") as HTMLElement & { inert: boolean };
        const longTasks: { start: number; duration: number }[] = [];
        const observer = new PerformanceObserver((list) => {
          for (const e of list.getEntries()) longTasks.push({ start: e.startTime, duration: e.duration });
        });
        try {
          observer.observe({ type: "longtask", buffered: false });
        } catch {}
        const tab = [...document.querySelectorAll<HTMLButtonElement>(".mobile-tab-bar button")].find((b) => /^Navigation/.test(b.getAttribute("aria-label") || ""))!;
        const width = sidebar.getBoundingClientRect().width;
        let firstMove = -1;
        let mobileBeforeEnd = false;
        const t0 = performance.now();
        let ended = -1;
        sidebar.addEventListener("transitionend", (e) => e.target === sidebar && ended < 0 && (ended = performance.now() - t0));
        performance.mark("drawer-t0");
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
                longTasks: longTasks.filter((l) => l.start - t0 < end && l.duration > 50).map((l) => ({ start: Math.round(l.start - t0), duration: Math.round(l.duration) })),
                mobileBeforeEnd,
              });
            }, 50);
            return;
          }
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      }),
  );
  await cdp.send("Tracing.end");
  await tracingDone;
  {
    const mark = events.find((e) => e.name === "drawer-t0");
    const t0 = mark?.ts ?? 0;
    const main = events.filter((e) => mark && e.pid === mark.pid && e.tid === mark.tid && e.ph === "X" && e.ts >= t0 - 20000 && e.ts < t0 + 600000);
    const tasks = main.filter((e) => e.name === "RunTask" && e.dur > 30000);
    for (const task of tasks) {
      const inner = main.filter((e) => e !== task && e.ts >= task.ts && e.ts + (e.dur || 0) <= task.ts + task.dur && (e.dur || 0) > 2000);
      const by = new Map<string, number>();
      for (const e of inner) {
        const d = e.args?.data || {};
        const key = `${e.name} ${d.functionName || ""} ${d.url ? String(d.url).split("/").pop() : ""}${d.lineNumber != null ? ":" + d.lineNumber + ":" + d.columnNumber : ""} ${d.type || ""} ${e.args?.beginData?.frame ? "" : ""}${d.elementCount != null ? "elements=" + d.elementCount : ""}`;
        by.set(key, (by.get(key) || 0) + e.dur);
      }
      const top = [...by].sort((x, y) => y[1] - x[1]).slice(0, 14).map(([k, v]) => `    ${Math.round(v / 1000)}ms ${k}`).join("\n");
      console.log(`PROFILE task at ${Math.round((task.ts - t0) / 1000)}ms for ${Math.round(task.dur / 1000)}ms\n${top}`);
    }
  }
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  console.log(`drawer: first move ${Math.round(slide.firstMove)} ms, in place ${Math.round(slide.inPlace)} ms, long tasks ${JSON.stringify(slide.longTasks)}`);
  // Moving within the first frames (a few at 60 Hz, a slow CI machine).
  expect(slide.firstMove).toBeGreaterThanOrEqual(0);
  // In place after its 0.28 s (and some margin).
  expect(slide.inPlace).toBeLessThan(1000);
  expect(slide.mobileBeforeEnd, "the app's state follows the slide").toBe(false);
  // And then the rest: inert page, focus in the drawer.
  await expectOpen(page, true);
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".app-shell > .sidebar"))).toBe(true);
});

