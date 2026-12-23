import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import { switchOn } from "./workspace-modules";

// The person's sidebar layout (modules/shared/sidebar-layout.ts) as the
// sidebar draws it: a layout whose only tab is Meetings, with the tab row
// on and off; and the tab chosen on this device, Home too, after a reload.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const tabSchema = z.looseObject({ id: z.string(), kind: z.string() });
const layoutSchema = z.looseObject({ v: z.literal(1), tabs: z.array(tabSchema) });
let restore: (() => Promise<void>) | null = null;

type CommandData = NonNullable<Parameters<Page["request"]["post"]>[1]>["data"];
const command = async (page: Page, data: CommandData) => {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
};
const layoutNow = async (page: Page) => layoutSchema.parse((await command(page, { action: "profile.sidebarLayoutState" })).sidebarLayout);
const saveLayout = async (page: Page, sidebarLayout: z.infer<typeof layoutSchema> | null) =>
  command(page, { action: "profile.sidebarLayout", sidebarLayout, base: await layoutNow(page) });

test.afterEach(async ({ page }) => {
  // Only after setUp (a skipped test signed nobody in).
  if (!restore) return;
  await saveLayout(page, null);
  await command(page, { action: "profile.sidebarTabs", sidebarTabs: true });
  await restore?.();
  restore = null;
});

async function setUp(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, z.string().parse(boot.workspace.id), ["scheduling"]);
  await page.addInitScript(() => {
    try {
      localStorage.removeItem("flowplan.sidebar-tab");
      localStorage.removeItem("flowplan.sidebar-tab-id");
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
}

test("a layout with only Meetings shows its calendar, with the tab row on and off", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  await setUp(page);
  const layout = await layoutNow(page);
  await saveLayout(page, { ...layout, tabs: layout.tabs.filter((tab) => tab.kind === "meetings") });
  const sidebar = page.locator("aside.sidebar");
  for (const tabs of [true, false]) {
    await command(page, { action: "profile.sidebarTabs", sidebarTabs: tabs });
    await page.goto("/#home");
    await expect(sidebar.getByRole("group", { name: "Woche" }), `tabs ${tabs ? "on" : "off"}`).toBeVisible({ timeout: 30_000 });
    await expect(sidebar.getByRole("tab")).toHaveCount(0);
  }
});

test("Home chosen by hand stays chosen after a reload, though Meetings comes first", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  await setUp(page);
  const layout = await layoutNow(page);
  await saveLayout(page, { ...layout, tabs: [...layout.tabs.filter((tab) => tab.kind === "meetings"), ...layout.tabs.filter((tab) => tab.kind !== "meetings")] });
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  const tabs = sidebar.getByRole("tab");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await sidebar.locator('[role="tab"][data-sidebar-tab="home"]').click();
  await expect(sidebar.locator('[role="tab"][data-sidebar-tab="home"]')).toHaveAttribute("aria-selected", "true");
  await page.reload();
  await expect(sidebar.locator('[role="tab"][data-sidebar-tab="home"]')).toHaveAttribute("aria-selected", "true");
  await expect(sidebar.locator('[role="tab"][data-sidebar-tab="meetings"]')).toHaveAttribute("aria-selected", "false");
});
