import { test, expect, type Page } from "@playwright/test";

// The chips below "Add a task …" in the person's clock (#1117, modules/ui/clock.ts):
// "Hello today 13:00 !20m" showed "01:00 PM" and "🔔 12:40 PM" in English
// – the chips formatted in the bare "en" (Intl reads it as US English)
// rather than the page's "en-GB", and "Automatic" in a browser took the
// language's clock even where the browser names a region with 24 hours.
// Now: the browser's region (en-DK: 24 hours), 12 hours without a leading
// zero, and the chips follow a change of the clock without a reload.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const MERIDIEM = /AM|PM/i;

test.afterEach(async ({ page }) => {
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.clock", clock: "auto" } });
});

async function openMyTasks(page: Page, lang: string) {
  await page.context().addCookies([{ name: "flowplan-lang", value: lang, url: origin }]);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.clock", clock: "auto" } });
  await page.goto("/#tasks");
  const field = page.getByRole("combobox", { name: "Add a task" });
  await expect(field).toBeVisible({ timeout: 30_000 });
  return field;
}

test.describe("a browser set to English (Denmark)", () => {
  test.use({ locale: "en-DK", extraHTTPHeaders: { "Accept-Language": "en-DK,en;q=0.9" } });

  test("automatic follows the browser's region, and the chips follow a change of the clock", async ({ page }, info) => {
    test.skip(info.project.name === "mobile", "the desktop is enough");
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    // An app's bridge that says nothing yet (hours24 null) and changes with
    // the event "flowplan:clock" – the way to change the clock while the
    // field keeps its text.
    await page.addInitScript(() => {
      let hours24: boolean | null = null;
      addEventListener(
        "flowplan:clock",
        (event) => {
          const detail = (event as CustomEvent).detail;
          hours24 = detail === true || detail === false ? detail : null;
        },
        true,
      );
      Object.defineProperty(window, "FlowplanApp", {
        value: Object.freeze({ platform: "android", version: "1.3.0", get hours24() { return hours24; } }),
        configurable: true,
      });
    });
    const field = await openMyTasks(page, "en");
    await field.fill("Hello tomorrow 13:00 !20m");
    const date = page.locator(".my-tasks-date-chip");
    const reminder = page.locator(".my-tasks-reminder-chip");
    await expect(date).toContainText("13:00");
    await expect(reminder).toContainText("12:40");
    await expect(date).not.toContainText(MERIDIEM);
    await expect(reminder).not.toContainText(MERIDIEM);

    // The device switches to 12 hours: the chips follow, without a reload
    // and without a leading zero.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("flowplan:clock", { detail: false })));
    await expect(date).toContainText(/(^|\D)1:00\spm/i);
    await expect(reminder).toContainText(/(^|\D)12:40\spm/i);
    await expect(date).not.toContainText(/01:00/);
    await expect(field).toHaveValue("Hello tomorrow 13:00 !20m");
    expect(errors).toEqual([]);
  });
});

test.describe("a browser set to English (US)", () => {
  test.use({ locale: "en-US", extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" } });

  test("automatic reads 12 hours without a leading zero; 24 hours in the settings wins", async ({ page }, info) => {
    test.skip(info.project.name === "mobile", "the desktop is enough");
    test.setTimeout(90_000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const field = await openMyTasks(page, "en-US");
    await field.fill("Hello tomorrow 13:00 !20m");
    const date = page.locator(".my-tasks-date-chip");
    const reminder = page.locator(".my-tasks-reminder-chip");
    await expect(date).toContainText(/(^|\D)1:00\sPM/);
    await expect(reminder).toContainText(/(^|\D)12:40\sPM/);
    await expect(date).not.toContainText("01:00");

    await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.clock", clock: "24" } });
    await page.reload();
    await field.fill("Hello tomorrow 13:00 !20m");
    await expect(date).toContainText("13:00");
    await expect(reminder).toContainText("12:40");
    await expect(date).not.toContainText(MERIDIEM);
    expect(errors).toEqual([]);
  });
});
