import { test, expect } from "@playwright/test";

// The "+" in a page's row of the sidebar: pointed at, a small field around the
// icon answers. It had the row's own colour and was higher than the row, so
// all one saw was the row growing at a corner.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("the plus in a page's row answers inside the row", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "needs a mouse");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.goto("/");
  const row = page.locator("aside.sidebar .page-nav:has(> .nav-add)").first();
  await row.hover();
  const add = row.locator("> .nav-add");
  const look = () =>
    add.evaluate((el) => {
      const field = getComputedStyle(el, "::before");
      const button = el.getBoundingClientRect();
      const line = el.parentElement!.getBoundingClientRect();
      const top = button.top + parseFloat(field.top);
      return { own: getComputedStyle(el).backgroundColor, field: field.backgroundColor, above: top - line.top, below: line.bottom - (top + parseFloat(field.height)) };
    });
  const none = "rgba(0, 0, 0, 0)";
  expect((await look()).field).toBe(none);
  await add.hover();
  await expect.poll(async () => (await look()).field).not.toBe(none);
  const seen = await look();
  expect(seen.own).toBe(none);
  expect(seen.above).toBeGreaterThan(0);
  expect(seen.below).toBeGreaterThan(0);
});
