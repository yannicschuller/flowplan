import { z } from "zod";
import { test, expect } from "@playwright/test";
import { switchOn } from "./workspace-modules";

// #1082 as the fork shows it: two tabs below the navigation, Start (the
// pages, with chat listed in it) and Kalender; Alt + 1 / 2 and the arrow
// keys switch them, the Start tab keeps its state while hidden, the tab is
// remembered on the device, and Settings → Appearance switches the tabs off.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
let restore: (() => Promise<void>) | null = null;
test.afterEach(async ({ page }) => {
  await restore?.();
  restore = null;
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabs", sidebarTabs: true } });
});

test("sidebar tabs: Start and Kalender, switching, keys, remembered, setting off", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same sidebar slides out on phones (gallery scenes).");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const wid = z.string().parse(boot.workspace.id);
  restore = await switchOn(page.request, wid, ["chat"]);
  await page.goto("/#home");
  await page.evaluate(() => localStorage.removeItem("flowplan.sidebar-tab"));
  await page.reload();

  const sidebar = page.locator("aside.sidebar");
  const tablist = sidebar.getByRole("tablist", { name: "Seitenleiste" });
  const tab = (name: RegExp) => tablist.getByRole("tab", { name });
  // The fork: two tabs, Start (the pages) and Kalender, each with its name
  // and the same width; Chat lists in the Start tab.
  await expect(tablist.getByRole("tab")).toHaveCount(2);
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");
  const [first, second] = await Promise.all([tab(/^Start/).boundingBox(), tab(/^Kalender/).boundingBox()]);
  expect(Math.abs(first!.width - second!.width)).toBeLessThanOrEqual(1);
  await expect(tab(/^Kalender/).locator(".sidebar-tab-label")).toBeVisible();
  // Above the tabs, always: the navigation.
  await expect(sidebar.getByRole("navigation", { name: "Navigation", exact: true })).toBeVisible();
  const pagesPanel = sidebar.locator("#sidebar-panel-pages");
  await expect(pagesPanel).toBeVisible();
  await expect(pagesPanel.locator("[data-chat-nav]")).toBeVisible({ timeout: 60_000 });

  // The page filter is always shown and keeps its text while another tab shows.
  const filter = pagesPanel.getByRole("searchbox", { name: "Seiten filtern" });
  await expect(filter).toBeVisible();
  await filter.fill("zzz");

  // Arrow keys within the row (roving focus), Home and End.
  await tab(/^Start/).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tab(/^Kalender/)).toHaveAttribute("aria-selected", "true");
  await expect(tab(/^Kalender/)).toBeFocused();
  await expect(tab(/^Kalender/)).toHaveAttribute("tabindex", "0");
  await expect(tab(/^Start/)).toHaveAttribute("tabindex", "-1");
  await expect(pagesPanel).toBeHidden();
  await expect(sidebar.locator(".sidebar-month-grid")).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Home");
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");
  await expect(filter).toHaveValue("zzz");
  await filter.fill("");

  // Alt + 2 / 1 from the page.
  await Promise.allSettled([page.locator("main").first().click({ position: { x: 5, y: 5 } })]);
  await page.keyboard.press("Alt+Digit2");
  await expect(tab(/^Kalender/)).toHaveAttribute("aria-selected", "true");

  // Remembered on this device.
  await page.reload();
  await expect(tab(/^Kalender/)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Alt+Digit1");
  await expect(tab(/^Start/)).toHaveAttribute("aria-selected", "true");

  // Settings → Appearance: off – one list, the Chat section still in it.
  await page.goto("/#settings/appearance/sidebar-tabs");
  const toggle = page.getByRole("switch", { name: "Seitenleiste mit Tabs" });
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(sidebar.getByRole("tablist")).toHaveCount(0);
  await expect(sidebar.locator("[data-chat-nav]")).toBeVisible();
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).sidebarTabs).toBe(false);
  expect(errors).toEqual([]);
});
