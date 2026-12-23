import { z } from "zod";
import { test, expect } from "@playwright/test";
import { switchOn } from "./workspace-modules";
import { showPagesFilter } from "./sidebar-filter";

// #1082 as the fork shows it: the person's sidebar layout, two tabs below
// Search, Start (its shortcut rows, then favourites, collections, chat and
// the pages) and Meetings; Alt + 1 / 2 and the arrow keys switch them, the
// Start tab keeps its state while hidden, the tab is remembered on the
// device, and Settings → Appearance switches the tabs off.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
let restore: (() => Promise<void>) | null = null;
test.afterEach(async ({ page }) => {
  await restore?.();
  restore = null;
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabs", sidebarTabs: true } });
});

test("sidebar tabs: Start and Meetings, switching, keys, remembered, setting off", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same sidebar slides out on phones (gallery scenes).");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const wid = z.string().parse(boot.workspace.id);
  restore = await switchOn(page.request, wid, ["chat"]);
  await page.goto("/#home");
  await page.evaluate(() => {
    localStorage.removeItem("flowplan.sidebar-tab");
    localStorage.removeItem("flowplan.sidebar-tab-id");
  });
  await page.reload();

  const sidebar = page.locator("aside.sidebar");
  const tablist = sidebar.getByRole("tablist", { name: "Seitenleiste" });
  const tab = (name: RegExp) => tablist.getByRole("tab", { name });
  // The fork: two tabs, Start and Meetings, each with its name; Chat lists in the Start tab.
  await expect(tablist.getByRole("tab")).toHaveCount(2);
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");
  // Each tab is a button of its own, as wide as its name.
  const [first, second] = await Promise.all([tab(/^Start/).boundingBox(), tab(/^Meetings/).boundingBox()]);
  expect(first!.width).toBeGreaterThan(0);
  expect(second!.width).toBeGreaterThan(0);
  await expect(tab(/^Meetings/).locator(".sidebar-tab-label")).toBeVisible();
  // Above the tabs, always: Search. The places are rows of the Start tab,
  // a gap (no line) below them.
  await expect(sidebar.getByRole("navigation", { name: "Navigation", exact: true }).getByRole("button", { name: /^Suchen/ })).toBeVisible();
  const pagesPanel = sidebar.locator("#sidebar-panel-home");
  await expect(pagesPanel).toBeVisible();
  const rows = pagesPanel.getByRole("navigation", { name: "Verknüpfungen" });
  // No Startseite row: the Start tab names it (chosen again, it opens it).
  await expect(rows.getByRole("button", { name: "Startseite" })).toHaveCount(0);
  // The inbox is a button of the top row.
  await expect(sidebar.locator(".sidebar-toolbar").getByRole("button", { name: /^Posteingang/ })).toBeVisible();
  await expect(rows.getByRole("button", { name: /^Meine Aufgaben/ })).toBeVisible();
  await expect(pagesPanel.locator(".sidebar-divider")).toHaveCount(1);
  await expect(pagesPanel.locator("[data-chat-nav]")).toBeVisible({ timeout: 60_000 });

  // The page filter (opened from the space's menu) keeps its text while another tab shows.
  const filter = await showPagesFilter(page);
  await filter.fill("zzz");

  // Arrow keys within the row (roving focus), Home and End.
  await tab(/^Start/).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tab(/^Meetings/)).toHaveAttribute("aria-selected", "true");
  await expect(tab(/^Meetings/)).toBeFocused();
  await expect(tab(/^Meetings/)).toHaveAttribute("tabindex", "0");
  await expect(tab(/^Start/)).toHaveAttribute("tabindex", "-1");
  await expect(pagesPanel).toBeHidden();
  await expect(sidebar.getByRole("group", { name: "Woche" })).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Home");
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");
  await expect(filter).toHaveValue("zzz");
  await filter.fill("");

  // Alt + 2 / 1 from the page.
  await Promise.allSettled([page.locator("main").first().click({ position: { x: 5, y: 5 } })]);
  await page.keyboard.press("Alt+Digit2");
  await expect(tab(/^Meetings/)).toHaveAttribute("aria-selected", "true");

  // Remembered on this device.
  await page.reload();
  await expect(tab(/^Meetings/)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Alt+Digit1");
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");

  // The Start tab chosen again opens the start page; chosen from the
  // Meetings tab it only switches tabs.
  await page.evaluate(() => (location.hash = "tasks"));
  await expect(page.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeVisible({ timeout: 30_000 });
  await tab(/^Meetings/).click();
  await expect(tab(/^Meetings/)).toHaveAttribute("aria-selected", "true");
  await tab(/^Start/).click();
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => location.hash)).toBe("#tasks");
  await tab(/^Start/).click();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("#home");
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");
  // The tab list's Home key only moves the choice: it does not open the start page.
  await page.evaluate(() => (location.hash = "tasks"));
  await expect(page.getByRole("heading", { level: 1, name: "Meine Aufgaben" })).toBeVisible({ timeout: 30_000 });
  await tab(/^Start/).focus();
  await page.keyboard.press("Home");
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => location.hash)).toBe("#tasks");

  // Settings → Appearance: off – one list, the Chat section still in it.
  await page.goto("/#settings/appearance/sidebar-tabs");
  const toggle = page.getByRole("switch", { name: "Seitenleiste mit Tabs" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(sidebar.getByRole("tablist")).toHaveCount(0);
  await expect(sidebar.locator("[data-chat-nav]")).toBeVisible();
  // Without the tab row a Home row opens the start page.
  await expect(sidebar.locator('[data-shortcut="home"]')).toBeVisible();
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).sidebarTabs).toBe(false);
  expect(errors).toEqual([]);
});
