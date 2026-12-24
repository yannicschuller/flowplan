import { test, expect } from "@playwright/test";
import { holdToShowHandles } from "./tree-handles";

// An iPad (#1354): the tools that wait for the mouse on a computer stay on
// screen where a touch screen is – except a page's handle and "+", which
// took the room of its title and come with a long press (#1607), as on a
// phone. With a trackpad
// attached (hover: hover) the hover-only tools were out of a finger's
// reach. Chromium cannot report hover and a touch screen at once, so the
// trackpad case is checked through the queries themselves.
test.use({ viewport: { width: 1024, height: 1366 }, isMobile: true, hasTouch: true });

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("iPad: a page's title has the row, a long press shows its handle and +; a space's tools show without hovering", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "One run covers the tablet (its viewport is set here).");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `iPad ${Date.now()}`, kind: "document" },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { id } = await created.json();
  await page.goto(`/#page=${id}`);

  // The tablet layout: the sidebar docked beside the page, no tab bar.
  await expect(page.locator(".mobile-tab-bar")).toBeHidden();
  const row = page.locator(`.sidebar .page-nav[data-page-id="${id}"]`);
  await expect(row).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => matchMedia("(any-pointer: coarse)").matches)).toBe(true);

  // The title has the row to itself until the page is held (#1607).
  await expect(row.locator(".nav-add")).toBeHidden();
  const width = async () => (await row.locator(".page-nav-title").boundingBox())!.width;
  const free = await width();
  await holdToShowHandles(page, row);
  expect(free).toBeGreaterThan((await width()) + 30);
  // Nothing pointed at, nothing focused: a space's + and … show.
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  const tools = page.locator(".sidebar .nav-section[data-space-id] > .nav-section-title > .nav-section-tools").first();
  await expect.poll(() => tools.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");

  // The rules that hide tools until hovered leave out every device with a
  // touch screen – an iPad with a trackpad among them.
  const result = await page.evaluate(() => {
    const queries: string[] = [];
    for (const sheet of document.styleSheets) {
      let rules: CSSRuleList;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      const pending = Array.from(rules);
      for (const rule of pending) {
        if (rule instanceof CSSGroupingRule) pending.push(...rule.cssRules);
        if (rule instanceof CSSMediaRule && /hover:\s*hover/.test(rule.conditionText) && /any-pointer:\s*coarse/.test(rule.conditionText)) queries.push(rule.conditionText);
      }
    }
    return { queries, valid: queries.every((q) => matchMedia(q).media !== "not all"), matching: queries.filter((q) => matchMedia(q).matches) };
  });
  // The built style sheets keep the condition, the browser understands it,
  // and on this touch screen none of the hiding rules apply.
  expect(result.queries.length).toBeGreaterThan(0);
  expect(result.valid).toBe(true);
  expect(result.matching).toEqual([]);
});
