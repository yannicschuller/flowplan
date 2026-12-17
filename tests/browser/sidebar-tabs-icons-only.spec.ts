import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";

// Up to three sidebar tabs show their names (shortened when narrow); from
// four on every tab shows only its icon, the name staying its accessible
// name and tooltip (modules/app-shell/ui/sidebar-tabs.tsx).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const layoutSchema = z.looseObject({ tabs: z.array(z.looseObject({ kind: z.string() })) });
type CommandData = NonNullable<Parameters<Page["request"]["post"]>[1]>["data"];
const command = async (page: Page, data: CommandData) => {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
};
const layoutNow = async (page: Page) => layoutSchema.parse((await command(page, { action: "profile.sidebarLayoutState" })).sidebarLayout);
const withCustomTabs = async (page: Page, names: string[]) => {
  const base = await layoutNow(page);
  const tabs = [...base.tabs.filter((tab) => tab.kind !== "custom"), ...names.map((name, i) => ({ id: `ricons${i}${Date.now().toString(36)}`, kind: "custom", name, shortcuts: [], sections: [] }))];
  await command(page, { action: "profile.sidebarLayout", sidebarLayout: { ...base, tabs }, base });
};

let signedIn = false;
test.afterEach(async ({ page }) => {
  if (!signedIn) return;
  signedIn = false;
  await command(page, { action: "profile.sidebarLayout", sidebarLayout: null, base: await layoutNow(page) });
});

test("from four sidebar tabs on, each tab shows only its icon and keeps its name", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  signedIn = true;
  await command(page, { action: "profile.onboarded" });
  const list = page.locator("aside.sidebar .sidebar-tab-list").first();

  await withCustomTabs(page, ["Projekte"]);
  await page.goto("/#home");
  await expect(list.getByRole("tab")).toHaveCount(3);
  await expect(list).not.toHaveAttribute("data-icons-only");
  await expect(list.getByRole("tab", { name: /^Start/ }).locator(".sidebar-tab-label")).toBeVisible();

  await withCustomTabs(page, ["Projekte", "Lesenotizen"]);
  await page.reload();
  await expect(list.getByRole("tab")).toHaveCount(4);
  await expect(list).toHaveAttribute("data-icons-only", "");
  const tab = list.getByRole("tab", { name: /^Lesenotizen/ });
  await expect(tab).toHaveAttribute("title", /^Lesenotizen/);
  // The chosen tab too: only the icon shows.
  const chosen = list.getByRole("tab", { name: /^Start/ });
  await expect(chosen).toHaveAttribute("aria-selected", "true");
  const label = await chosen.locator(".sidebar-tab-label").boundingBox();
  expect(label!.width).toBeLessThanOrEqual(1);
});
