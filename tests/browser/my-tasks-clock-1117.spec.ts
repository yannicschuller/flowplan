import { test, expect, type Page } from "@playwright/test";

// The chips below "Add a task …" (#1117, modules/ui/clock.ts). K-Note shows
// every absolute time as HH:mm and every date as YYYY-MM-DD, in every
// language and on every device (4de62be92): the browser's region, the
// device's 12-hour setting and the 12-hour choice in the settings no longer
// change the chips. They keep "13:00" and "12:40", with no AM/PM and no
// error, and the field keeps its text when the device's clock changes.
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

  test("the chips stay on 24 hours when the device's clock changes", async ({ page }, info) => {
    test.skip(info.project.name === "mobile", "the desktop is enough");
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
          const detail = event instanceof CustomEvent ? event.detail : null;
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
    await expect(date).toContainText("13:00");
    await expect(reminder).toContainText("12:40");
    await expect(date).not.toContainText(MERIDIEM);
    await expect(reminder).not.toContainText(MERIDIEM);
    await expect(field).toHaveValue("Hello tomorrow 13:00 !20m");
    expect(errors).toEqual([]);
  });
});

test.describe("a browser set to English (US)", () => {
  test.use({ locale: "en-US", extraHTTPHeaders: { "Accept-Language": "en-US,en;q=0.9" } });

  test("an English (US) browser and the 12-hour setting still show 24 hours", async ({ page }, info) => {
    test.skip(info.project.name === "mobile", "the desktop is enough");
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const field = await openMyTasks(page, "en-US");
    await field.fill("Hello tomorrow 13:00 !20m");
    const date = page.locator(".my-tasks-date-chip");
    const reminder = page.locator(".my-tasks-reminder-chip");
    await expect(date).toContainText("13:00");
    await expect(reminder).toContainText("12:40");
    await expect(date).not.toContainText(MERIDIEM);

    // The 12-hour choice is stored (old clients still send it) …
    const saved = await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.clock", clock: "12" } });
    expect(saved.ok(), await saved.text()).toBe(true);
    expect((await (await page.request.get("/api/bootstrap")).json()).clock).toBe("12");
    // … and the chips still show 24 hours.
    await page.reload();
    await field.fill("Hello tomorrow 13:00 !20m");
    await expect(date).toContainText("13:00");
    await expect(reminder).toContainText("12:40");
    await expect(date).not.toContainText(MERIDIEM);
    expect(errors).toEqual([]);
  });
});
