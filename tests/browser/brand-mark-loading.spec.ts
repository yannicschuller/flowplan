import { test, expect, type Page, type Locator } from "@playwright/test";
import { openPasswordForm } from "./sign-in-form";

// The mark as a loading animation (#851, components/brand-mark.tsx,
// app/brand-mark.css): "Fließen" while the workspace loads (the start
// splash, components/start-capture.tsx) and while signing in
// (components/login.tsx); the loading text is the status, the mark stays
// hidden from screen readers. The system's "reduce motion" and
// "Animationen: Aus" show the still mark. Keyframes come from the
// stylesheet: no style attribute and no CSP refusal.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
test.setTimeout(90_000);

// Running animations on the mark's parts, and their names.
const running = (mark: Locator) =>
  mark.evaluate((svg) =>
    [...svg.querySelectorAll(".brand-mark-plan, .brand-mark-l1, .brand-mark-l2")].map((part) => ({
      animations: part.getAnimations().length,
      name: getComputedStyle(part).animationName,
    })),
  );

// Style refusals of the page's CSP, collected from the first script on.
async function watchCsp(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { cspRefusals: string[] }).cspRefusals = [];
    document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { cspRefusals: string[] }).cspRefusals.push(e.violatedDirective));
  });
}
const cspRefusals = (page: Page) => page.evaluate(() => (window as unknown as { cspRefusals: string[] }).cspRefusals.filter((d) => d.startsWith("style")));

test.describe("the workspace's start splash", () => {
  test.use({ userAgent: IPHONE });

  async function splash(page: Page, motion: "normal" | "off" = "normal") {
    await page.request.post("/api/auth/demo", { headers: { origin } });
    const command = async (data: Record<string, unknown>) => {
      const response = await page.request.post("/api/command", { headers: { origin }, data });
      expect(response.ok(), await response.text()).toBe(true);
    };
    await command({ action: "profile.onboarded" });
    await command({ action: "profile.startScreen", startScreen: "capture" });
    await command({ action: "profile.motion", motion });
    await watchCsp(page);
    // The page as the server sends it, before its scripts take over: the
    // splash stays while the scripts are held back (never answered: an
    // aborted load would show the "could not load" screen).
    await page.route(/\/_next\/static\/chunks\/.*\.js(\?.*)?$/, () => {});
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const screen = page.locator(".start-splash");
    await expect(screen).toBeVisible();
    return screen;
  }

  test.afterEach(async ({ page }) => {
    for (const data of [{ action: "profile.startScreen", startScreen: "home" }, { action: "profile.motion", motion: "normal" }])
      await page.request.post("/api/command", { headers: { origin }, data });
  });

  test("the mark flows over “Arbeitsbereich wird geladen …”", async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "phones only");
    const screen = await splash(page);
    const mark = screen.locator("svg.brand-mark");
    await expect(mark).toHaveClass("brand-mark brand-mark-flow");
    await expect(mark).toHaveAttribute("aria-hidden", "true");
    await expect(screen.getByRole("status")).toHaveText("Arbeitsbereich wird geladen …");
    const parts = await running(mark);
    // The plan stays; the two layers pulse.
    expect(parts).toEqual([
      { animations: 0, name: "none" },
      { animations: 1, name: "brand-mark-pulse" },
      { animations: 1, name: "brand-mark-pulse" },
    ]);
    await expect(screen.locator("[style]")).toHaveCount(0);
    expect(await cspRefusals(page)).toEqual([]);
  });

  test("“reduce motion” and “Animationen: Aus” leave the still mark", async ({ page }, info) => {
    test.skip(info.project.name !== "mobile", "phones only");
    await page.emulateMedia({ reducedMotion: "reduce" });
    let mark = (await splash(page)).locator("svg.brand-mark");
    await expect(mark).toHaveClass(/brand-mark-flow/);
    for (const part of await running(mark)) expect(part).toEqual({ animations: 0, name: "none" });

    await page.emulateMedia({ reducedMotion: "no-preference" });
    const screen = await splash(page, "off");
    await expect(screen).toHaveAttribute("data-motion", "off");
    mark = screen.locator("svg.brand-mark");
    for (const part of await running(mark)) expect(part).toEqual({ animations: 0, name: "none" });
  });
});

test.describe("signing in", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the mark flows while the password is checked, and stops when it is refused", async ({ page }, info) => {
    await watchCsp(page);
    // The answer waits until the test has looked. A fresh instance asks
    // for its first account (the same form, "Konto erstellen").
    let answer: () => void = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route(/\/api\/auth\/(password|register)$/, async (route) => {
      await answered;
      await route.fulfill({ status: 401, contentType: "application/json", body: JSON.stringify({ error: "E-Mail oder Passwort ist falsch." }) });
    });
    await page.goto("/login");
    const email = page.locator("input[name=email]");
    await expect(email.or(page.locator(".login-ways:not([data-pending])")).first()).toBeVisible();
    if (!(await email.isVisible())) await openPasswordForm(page);
    const registering = await page.locator("input[name=name]").isVisible();
    if (registering) await page.locator("input[name=name]").fill("Niemand");
    // The visible mark: the panel's on a wide screen, the column's on a phone.
    const mark = page.locator(info.project.name === "desktop" ? ".auth-panel-brand svg.brand-mark" : ".login-head-mark svg.brand-mark");
    await expect(mark).toBeVisible();
    await expect(mark).toHaveClass("brand-mark");
    await email.fill("niemand@example.test");
    await page.locator("input[name=password]").fill("falsch-falsch-falsch");
    await page.locator("input[name=password]").press("Enter");

    await expect(mark).toHaveClass("brand-mark brand-mark-flow");
    await expect(page.locator(".login-head").getByRole("status")).toHaveText(registering ? "Konto wird erstellt …" : "Anmeldung läuft …");
    expect((await running(mark)).map((part) => part.animations)).toEqual([0, 1, 1]);
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const part of await running(mark)) expect(part).toEqual({ animations: 0, name: "none" });
    await page.emulateMedia({ reducedMotion: "no-preference" });

    answer();
    await expect(mark).toHaveClass("brand-mark");
    await expect(page.locator(".login-head").getByRole("status")).toHaveText("");
    await expect(page.locator(".login-head [style]")).toHaveCount(0);
    expect(await cspRefusals(page)).toEqual([]);
  });
});
