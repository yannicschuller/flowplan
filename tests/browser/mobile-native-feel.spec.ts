import { test, expect, type Page } from "@playwright/test";
import { nextFrame } from "./frame-signals";

declare global {
  interface Window {
    __directions: string[];
  }
}

// The native feel on phones (#1354, mobile track part 1): one sheet for
// dialogs and menus (grab handle, SheetHeader, swipe down), pull to refresh
// in lists, and the short slide of a page change that reduced motion turns
// off. Touches are real touch events (Chrome DevTools Protocol). The
// keyboard over a comment's reply: tests/browser/comment-popover.spec.ts.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.TEST_SHOTS || "test-results/mobile-native-feel";

test.beforeEach(() => {
  test.skip(test.info().project.name !== "mobile", "Sheets, pull to refresh and the slide are a phone's.");
});

// A /api/command body: the action and its fields.
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
interface CommandData {
  action: string;
  [field: string]: Json;
}

async function signIn(page: Page, cards = false) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (cards)
    // The cards, not the table the other specs see (playwright.config.ts).
    await page.addInitScript(() => {
      try {
        localStorage.removeItem("flowplan-phone-table");
      } catch {}
    });
  return errors;
}

type Point = { x: number; y: number };
// A finger from `from` to `to`, one step a frame; `release: false` keeps it
// on the screen (then `lift` lets go – a touch ends in the session it started in).
async function touchDrag(page: Page, from: Point, to: Point, { steps = 12, release = true } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const lift = async () => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  };
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...from, id: 1 }] });
  for (let i = 1; i <= steps; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps, id: 1 }] });
    await nextFrame(page);
  }
  if (release) await lift();
  return lift;
}
const middleTop = async (page: Page, selector: string) => {
  const box = (await page.locator(selector).first().boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const settled = (page: Page, selector: string) =>
  expect.poll(() => page.locator(selector).first().evaluate((el) => el.getAnimations().filter((a) => a.playState === "running").length)).toBe(0);

test("a dialog is the sheet: the grab handle above the shared heading, swiped down it closes", async ({ page }) => {
  const errors = await signIn(page);
  await page.goto("/#new");
  const sheet = page.getByRole("dialog", { name: "Neue Seite" });
  await expect(sheet).toHaveClass(/modal-sheet/);
  await settled(page, ".modal-sheet");
  // The SheetHeader of the building blocks: handle, heading, close button.
  await expect(sheet.locator(":scope > .sheet-handle + .modal-heading")).toHaveCount(1);
  await expect(sheet.locator(".modal-heading").getByRole("button", { name: "Schließen" })).toBeVisible();
  const box = (await sheet.boundingBox())!;
  expect(Math.round(box.y + box.height)).toBe(844);
  expect(Math.round(box.width)).toBe(390);
  await page.screenshot({ path: `${shots}/dialog-sheet.png` });
  const handle = await middleTop(page, ".modal-sheet > .sheet-handle");
  await touchDrag(page, handle, { x: handle.x, y: handle.y + 300 });
  await expect(sheet).toBeHidden();
  expect(errors).toEqual([]);
});

test("a dropdown menu is the sheet on a phone: same handle and heading, a tap beside it or a swipe closes it", async ({ page }) => {
  const errors = await signIn(page, true);
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: CommandData) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const { id } = await command({ action: "page.create", spaceId: boot.spaces[0].id, title: `Menüs ${Date.now()}`, kind: "database" });
  await command({ action: "row.create", pageId: id, cells: { title: "Angebot schreiben" } });
  await page.goto(`/#page=${id}`);
  await page.locator(".phone-card-more").first().click();
  const menu = page.getByRole("menu").last();
  await expect(menu).toHaveClass(/menu-sheet/);
  await settled(page, ".menu-sheet");
  await expect(menu.locator(":scope > .sheet-handle + .modal-heading h2")).toHaveText("Aktionen für „Angebot schreiben“");
  const box = (await menu.boundingBox())!;
  expect(Math.round(box.y + box.height)).toBe(844);
  expect(Math.round(box.width)).toBe(390);
  // Rows a finger hits.
  for (const item of await menu.getByRole("menuitem").all()) expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: `${shots}/menu-sheet.png` });
  // The close button of the heading.
  await menu.getByRole("button", { name: "Schließen" }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  // Swiped down by its handle.
  await page.locator(".phone-card-more").first().click();
  await settled(page, ".menu-sheet");
  const handle = await middleTop(page, ".menu-sheet > .sheet-handle");
  await touchDrag(page, handle, { x: handle.x, y: handle.y + 300 });
  await expect(page.getByRole("menu")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("pull to refresh: pulled far enough at the top of the inbox, it loads again; a short pull does nothing", async ({ page }) => {
  const errors = await signIn(page);
  await page.goto("/#inbox");
  await expect(page.locator(".inbox > header")).toBeVisible();
  let loads = 0;
  page.on("request", (r) => {
    if (r.url().includes("/api/bootstrap")) loads++;
  });
  const start = await middleTop(page, ".inbox > header");
  // A short pull springs back without loading.
  await touchDrag(page, start, { x: start.x, y: start.y + 60 });
  await page.waitForTimeout(400);
  expect(loads).toBe(0);
  // Far enough: armed while held, loads on letting go, spins meanwhile.
  const lift = await touchDrag(page, start, { x: start.x, y: start.y + 320 }, { release: false });
  await expect(page.locator(".pull-refresh[data-armed]")).toHaveCount(1);
  await page.screenshot({ path: `${shots}/pull-armed.png` });
  await lift();
  await expect.poll(() => loads).toBeGreaterThan(0);
  await expect(page.locator(".pull-refresh[data-refreshing]")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("pull to refresh in My tasks loads the tasks again", async ({ page }) => {
  const errors = await signIn(page);
  await page.goto("/#tasks");
  await expect(page.getByRole("heading", { name: "Meine Aufgaben" })).toBeVisible();
  await page.waitForTimeout(1500);
  let loads = 0;
  page.on("request", (r) => {
    if (r.url().includes("/api/tasks?")) loads++;
  });
  const start = await middleTop(page, ".my-tasks .utility-title");
  await touchDrag(page, start, { x: start.x, y: start.y + 320 });
  await expect.poll(() => loads).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

// What data-view-direction on <html> said while pages changed.
async function recordDirections(page: Page) {
  await page.addInitScript(() => {
    const seen: string[] = [];
    window.__directions = seen;
    // The init script runs before <html> exists: the whole document.
    new MutationObserver(() => {
      const value = document.documentElement?.dataset.viewDirection;
      if (value && seen[seen.length - 1] !== value) seen.push(value);
    }).observe(document, { attributes: true, subtree: true, attributeFilter: ["data-view-direction"] });
  });
}
const directions = (page: Page) => page.evaluate(() => window.__directions);

test("a page change slides on a phone: forward from the right, back from the left", async ({ page }) => {
  const errors = await signIn(page);
  await recordDirections(page);
  await page.goto("/#home");
  await expect(page.locator(".mobile-tab-bar")).toBeVisible({ timeout: 30_000 });
  // The drawer holds view transitions while it is open (modules/app-shell/view-transition.ts).
  const shade = page.locator(".nav-shade");
  if (await shade.isVisible()) await shade.click({ position: { x: 300, y: 600 } });
  await page.waitForTimeout(800);
  await page.evaluate(() => (location.hash = "#tasks"));
  await expect(page.getByRole("heading", { name: "Meine Aufgaben" })).toBeVisible();
  await page.waitForTimeout(500);
  await page.goBack();
  await expect.poll(() => directions(page)).toEqual(["forward", "back"]);
  expect(errors).toEqual([]);
});

test("reduced motion: a page change does not slide", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const errors = await signIn(page);
  await recordDirections(page);
  await page.goto("/#home");
  await expect(page.locator(".mobile-tab-bar")).toBeVisible({ timeout: 30_000 });
  // The drawer holds view transitions while it is open (modules/app-shell/view-transition.ts).
  const shade = page.locator(".nav-shade");
  if (await shade.isVisible()) await shade.click({ position: { x: 300, y: 600 } });
  await page.waitForTimeout(800);
  await page.evaluate(() => (location.hash = "#tasks"));
  await expect(page.getByRole("heading", { name: "Meine Aufgaben" })).toBeVisible();
  await page.waitForTimeout(500);
  await page.goBack();
  await page.waitForTimeout(500);
  expect(await directions(page)).toEqual([]);
  expect(errors).toEqual([]);
});
