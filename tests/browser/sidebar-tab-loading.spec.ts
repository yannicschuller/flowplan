import { z } from "zod";
import { test, expect } from "@playwright/test";

// Switching the sidebar's tabs (#1082) never shows an empty panel: while a
// tab's code or data loads, rows in its shape show at once and the panel is
// aria-busy; resting the pointer on a tab asks for its data ahead
// (modules/app-shell/ui/sidebar-tab-preload.ts), and the panel takes that answer
// instead of asking a second time (modules/ui/tab-prefetch.ts). The calendar's
// request is held back here so the loading state is certain – nothing
// depends on today's date.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.afterEach(async ({ page }) => {
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabs", sidebarTabs: true } });
});

test("sidebar tabs: a skeleton at once while loading, data asked for ahead on hover", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Hovering needs a mouse; the phone's drawer has its own spec.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabs", sidebarTabs: true } });
  await page.goto("/#home");
  await page.evaluate(() => localStorage.removeItem("flowplan.sidebar-tab"));
  await page.reload();

  // The agenda's events of the Calendar tab are held until released.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  let asked = 0;
  await page.route("**/api/home/data", async (route) => {
    const body = z.looseObject({ widgets: z.array(z.looseObject({ id: z.string() })).optional() }).nullable().parse(route.request().postDataJSON());
    if (!body?.widgets?.some((w) => w.id === "sidebar-agenda")) return route.continue();
    asked++;
    await held;
    await route.continue();
  });

  const sidebar = page.locator("aside.sidebar");
  const tab = sidebar.getByRole("tablist", { name: "Seitenleiste" }).getByRole("tab", { name: /^Meetings/ });
  await expect(tab).toBeVisible();
  // The tabs are rendered on the server: before the workspace has hydrated a
  // pointer resting on one reaches no handler. It counts its renders in the
  // specs' build (modules/app-shell/ui/workspace-app.tsx) from hydration on.
  await expect
    .poll(() => page.evaluate(() => window.__flowplanWorkspaceRenders ?? -1), { timeout: 20_000 })
    .toBeGreaterThan(0);

  // Hovered: its data is asked for before the click.
  await tab.hover();
  await expect.poll(() => asked, { timeout: 10_000 }).toBe(1);

  await tab.click();
  const panel = sidebar.locator("#sidebar-panel-meetings");
  // At once: the panel with a placeholder (its code) or the week strip with
  // placeholder rows (its data) – busy, never empty.
  await expect(panel).toBeVisible({ timeout: 2_000 });
  await expect(panel.locator(".skeleton").first()).toBeVisible({ timeout: 2_000 });
  await expect(panel).toHaveAttribute("aria-busy", "true");

  release();
  await expect(panel.getByRole("group", { name: "Woche" })).toBeVisible({ timeout: 30_000 });
  await expect(panel.locator(".skeleton")).toHaveCount(0, { timeout: 30_000 });
  await expect(panel).not.toHaveAttribute("aria-busy", "true");
  // The panel took the answer asked for ahead: no second request.
  expect(asked).toBe(1);

  // Back and forth: kept, shown at once without loading again.
  await sidebar.getByRole("tab", { name: /^Start/ }).click();
  await tab.click();
  await expect(panel.getByRole("group", { name: "Woche" })).toBeVisible();
  await expect(panel.locator(".skeleton")).toHaveCount(0);
  expect(asked).toBe(1);
});
