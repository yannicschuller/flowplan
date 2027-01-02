import { test, expect, type Browser, type Page } from "@playwright/test";
import { menuLevel, openPageMenu } from "./page-top-bar";

// What sits at the bottom edge of a phone and what keeps it from scrolling
// sideways (app/globals.css, app/mobile-ux.css, app/new-page-dialog.css):
// the toast, the offline copy's save pill and the focus mode's bar above
// the tab bar or the home indicator (#684, #688), the comments panel's end
// (#689), fields of at least 16 px so iOS does not zoom (#690) and the
// "Neue Seite" dialog between 601 and 767 px (#693). Chromium has no safe
// areas, so the test sets them like an iPhone has them (safe-areas.spec.ts).
const SAFE_BOTTOM = 34;
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const insets = (page: Page, css: string) =>
  page.addInitScript((text) => {
    const add = () => {
      const style = document.createElement("style");
      style.textContent = text;
      document.head.appendChild(style);
    };
    if (document.head) add();
    else document.addEventListener("DOMContentLoaded", add);
  }, css);

async function openDocument(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Rand ${Date.now()}`, kind: "document" },
  });
  expect(created.ok(), await created.text()).toBe(true);
  await page.goto(`/#page=${(await created.json()).id}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 30_000 });
}

// A toast and the save pill as the app renders them (components/toast.tsx
// into its live region, components/app-offline-offer.tsx into .main): only
// their place is measured.
async function showNotes(page: Page) {
  await page.evaluate(() => {
    document.querySelectorAll(".test-note").forEach((el) => el.remove());
    const toast = document.createElement("div");
    toast.className = "toast test-note";
    toast.textContent = "Gespeichert";
    document.querySelector(".toast-live")!.appendChild(toast);
    const pill = document.createElement("div");
    pill.className = "offline-refresh-status test-note";
    pill.textContent = "Wird gespeichert … 3 von 9";
    document.querySelector(".main")!.appendChild(pill);
  });
  // The toast rises in (animation).
  await page.waitForTimeout(400);
}
const edges = (page: Page, selector: string) =>
  page.evaluate((s) => {
    const r = document.querySelector(s)!.getBoundingClientRect();
    return { top: r.top, bottom: innerHeight - r.bottom, height: r.height };
  }, selector);

test("toast, save pill and focus bar keep above the tab bar and the home indicator", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The tab bar and the home indicator are a phone matter.");
  await insets(page, `:root{--safe-bottom:${SAFE_BOTTOM}px!important}`);
  await openDocument(page);
  await showNotes(page);
  // With the tab bar (56 px above the home indicator): both above it.
  const bar = await edges(page, ".mobile-tab-bar");
  expect(bar.bottom).toBe(0);
  expect(bar.height).toBe(56 + SAFE_BOTTOM);
  expect((await edges(page, ".toast.test-note")).bottom).toBeGreaterThanOrEqual(bar.height + 12 - 1);
  expect((await edges(page, ".offline-refresh-status")).bottom).toBeGreaterThanOrEqual(bar.height + 12 - 1);

  // Focus mode: no tab bar; the bar above the home indicator, the toast
  // above the bar, the pill above the home indicator.
  await page.keyboard.press("ControlOrMeta+Alt+z");
  const focusBar = page.getByRole("region", { name: "Fokusmodus" });
  await expect(focusBar).toBeVisible();
  await expect(page.locator(".mobile-tab-bar")).toBeHidden();
  await showNotes(page);
  const focus = await edges(page, ".focus-bar");
  expect(focus.bottom).toBeGreaterThanOrEqual(SAFE_BOTTOM + 18 - 1);
  // The count on one line.
  expect((await edges(page, ".focus-count")).height).toBeLessThan(30);
  const toast = await edges(page, ".toast.test-note");
  expect(toast.bottom).toBeGreaterThanOrEqual(focus.bottom + focus.height + 4);
  expect((await edges(page, ".offline-refresh-status")).bottom).toBeGreaterThanOrEqual(SAFE_BOTTOM + 12 - 1);
  await focusBar.getByRole("button", { name: "Fokusmodus beenden" }).click();
  await expect(focusBar).toHaveCount(0);
});

// The message lay on the last entries of a menu or dialog, which stands at
// the same edge (#2081).
// As the toast finds it (components/toast.tsx).
const SHEET = ".modal-sheet, .menu-sheet";
test("a toast covers no entry of an open sheet: it stands above it, over a tall one at the top of the screen", async ({ page, context }, info) => {
  test.skip(info.project.name !== "mobile", "Sheets are a phone matter.");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openDocument(page);
  const toast = page.locator(".toast", { hasText: "Link kopiert" });
  const copyLink = async () => {
    await openPageMenu(page);
    await menuLevel(page);
    await page.getByRole("menuitem", { name: "Link kopieren", exact: true }).click();
    await expect(toast).toBeVisible();
    await expect(page.getByRole("menu")).toHaveCount(0);
  };
  // Without a sheet: at the bottom, above the tab bar.
  await copyLink();
  await expect.poll(async () => (await edges(page, ".toast")).bottom).toBeLessThan(100);
  await openPageMenu(page);
  await expect(page.locator(SHEET)).toBeVisible();
  await expect
    .poll(async () => {
      const [message, sheet] = [await edges(page, ".toast"), await edges(page, SHEET)];
      return Math.round(message.bottom - sheet.height);
    })
    .toBe(8);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect.poll(async () => (await edges(page, ".toast")).bottom).toBeLessThan(100);
  await toast.getByRole("button", { name: "Meldung schließen" }).click();
  await expect(toast).toHaveCount(0);

  // A sheet that fills the screen: the keyboard is open.
  await page.setViewportSize({ width: 390, height: 400 });
  await copyLink();
  await openPageMenu(page);
  await expect(page.locator(SHEET)).toBeVisible();
  await expect.poll(async () => Math.round((await edges(page, ".toast")).top)).toBe(8);
  const last = page.getByRole("menuitem").last();
  await last.scrollIntoViewIfNeeded();
  expect(await last.evaluate((entry) => {
    const box = entry.getBoundingClientRect();
    return entry.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
  })).toBe(true);
});

test("the comments panel pads the home indicator once", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The tab bar and the home indicator are a phone matter.");
  await insets(page, `:root{--safe-bottom:${SAFE_BOTTOM}px!important}`);
  await openDocument(page);
  // The panel as the page layout renders it (components/workspace-app.tsx).
  const panel = async () =>
    page.evaluate(() => {
      document.querySelector(".test-panel")?.remove();
      const aside = document.createElement("aside");
      aside.className = "comments-panel test-panel";
      document.querySelector(".page-layout")!.appendChild(aside);
      const style = getComputedStyle(aside);
      return { bottom: innerHeight - aside.getBoundingClientRect().bottom, padding: parseFloat(style.paddingBottom) };
    });
  // Above the tab bar, which keeps the home indicator's room: its own 20 px.
  expect(await panel()).toEqual({ bottom: 56 + SAFE_BOTTOM, padding: 20 });
  // Without the bar (focus mode) it reaches the edge and pads for it.
  await page.keyboard.press("ControlOrMeta+Alt+z");
  await expect(page.getByRole("region", { name: "Fokusmodus" })).toBeVisible();
  expect(await panel()).toEqual({ bottom: 0, padding: 20 + SAFE_BOTTOM });
});

// Fields as they stand in the app: the record search of "Meine Aufgaben"
// (components/my-records.tsx), a saved view's name, and a record's property
// in a dialog.
async function fieldSizes(page: Page) {
  return page.evaluate(() => {
    const host = document.createElement("div");
    host.innerHTML =
      '<span class="record-search"><input type="search"></span>' +
      '<form class="record-view-name"><input></form>' +
      '<div class="modal"><div class="row-property"><span>Name</span><input></div></div>';
    document.body.appendChild(host);
    const sizes = [...host.querySelectorAll("input")].map((input) => getComputedStyle(input).fontSize);
    host.remove();
    return sizes;
  });
}
const context = (browser: Browser, width: number, height: number, touch: boolean) =>
  browser.newContext({
    viewport: { width, height },
    isMobile: touch,
    hasTouch: touch,
    locale: "de-DE",
    extraHTTPHeaders: { "Accept-Language": "de-DE,de;q=0.9" },
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
  });

test("fields are 16 px on phones and touch screens, so iOS does not zoom into them", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile", "The test sets its own viewports.");
  for (const [width, height, touch, expected] of [
    [390, 844, true, "16px"],
    [810, 1080, true, "16px"],
    [1280, 800, false, "13px"],
  ] as const) {
    const ctx = await context(browser, width, height, touch);
    const page = await ctx.newPage();
    await page.request.post("/api/auth/demo", { headers: { origin } });
    await page.goto("/#home");
    await expect(page.locator(".home-grid")).toBeVisible();
    const sizes = await fieldSizes(page);
    // With a mouse the desktop sizes stay (the property's field as before).
    expect(touch ? sizes : sizes.slice(0, 2), `${width} px${touch ? ", touch" : ""}`).toEqual(touch ? [expected, expected, expected] : [expected, expected]);
    await ctx.close();
  }
});

test("the new-page dialog does not scroll sideways between 601 and 767 px", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile", "The test sets its own viewport.");
  const ctx = await context(browser, 650, 900, true);
  const page = await ctx.newPage();
  await openDocument(page);
  await page.locator(".mobile-tab-bar").getByRole("button", { name: "Neue Seite" }).tap();
  const dialog = page.getByRole("dialog", { name: "Neue Seite", exact: true });
  await expect(dialog.getByLabel("Name", { exact: true })).toBeVisible();
  await page.waitForTimeout(450);
  const box = await dialog.evaluate((d) => {
    const footer = d.querySelector(".np-footer")!.getBoundingClientRect();
    const own = d.getBoundingClientRect();
    const style = getComputedStyle(d);
    return {
      overflow: d.scrollWidth - d.clientWidth,
      // The footer reaches from border to border, not past them.
      left: footer.left - own.left - parseFloat(style.borderLeftWidth),
      right: own.right - parseFloat(style.borderRightWidth) - footer.right,
      pad: parseFloat(style.paddingLeft),
    };
  });
  expect(box.pad).toBe(20);
  expect(box.overflow).toBeLessThanOrEqual(0);
  expect(Math.abs(box.left)).toBeLessThanOrEqual(1);
  // (A vertical scrollbar may take room on the right.)
  expect(box.right).toBeGreaterThanOrEqual(-1);
  await ctx.close();
});
