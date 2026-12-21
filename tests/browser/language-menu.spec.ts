import { test, expect, type APIResponse } from "@playwright/test";

// The fork offers Japanese (the default) and English (with its US variant)
// only. The language is chosen from a small menu with flags (sign-in page)
// or a list (settings). These specs use an English or Spanish browser, never
// the German one of the other specs (NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES).
test.describe("an English browser", () => {
  test.use({ locale: "en-GB", extraHTTPHeaders: { "Accept-Language": "en-GB,en;q=0.9" } });

  test("the language menu on the sign-in page lists Japanese and English and switches", async ({ page, context }, info) => {
    const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
    await context.clearCookies();
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "en", { timeout: 30_000 });
    const trigger = page.getByRole("button", { name: "Language: English" });
    await expect(trigger).toBeVisible({ timeout: 30_000 });
    await expect(trigger).toContainText("EN");
    await trigger.click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitemradio")).toHaveText(["🇯🇵日本語", "🇬🇧English", "🇺🇸English (US)"]);
    await expect(menu.getByRole("menuitemradio").nth(1)).toHaveAttribute("aria-checked", "true");
    await page.waitForTimeout(400); // the menu fades in
    await page.screenshot({ path: `test-results/language-menu/${info.project.name}-login.png` });
    await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
    await page.waitForTimeout(300);
    await page.screenshot({ path: `test-results/language-menu/${info.project.name}-login-dark.png` });
    await menu.getByRole("menuitemradio", { name: "日本語" }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "ja", { timeout: 30_000 });
    await expect(page.getByRole("button", { name: "言語: 日本語" })).toBeVisible();
    expect((await context.cookies(origin)).find((c) => c.name === "flowplan-lang")?.value).toBe("ja");

    // Keyboard: open with Enter, move with the arrows, choose with Enter.
    if (info.project.name === "desktop") {
      // After the reload the button is there before it reacts (hydration).
      await expect(async () => {
        await page.getByRole("button", { name: "言語: 日本語" }).focus();
        await page.keyboard.press("Enter");
        await expect(page.getByRole("menu")).toBeVisible({ timeout: 2000 });
      }).toPass({ timeout: 30_000 });
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(page.locator("html")).toHaveAttribute("lang", /^en(-US)?$/, { timeout: 30_000 });
    }
    await context.clearCookies();
  });

  test("the language list in the settings shows Japanese, English and the automatic choice", async ({ page }, info) => {
    const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
    await page.request.post("/api/auth/demo", { headers: { origin, "Accept-Language": "en-GB,en;q=0.9" } });
    await page.goto("/#settings/appearance");
    const select = page.getByRole("combobox", { name: "Language" });
    await expect(select).toBeAttached({ timeout: 60_000 });
    await expect(select.locator("option")).toHaveText(["🌐 Automatic (follows the browser)", "🇯🇵 日本語", "🇬🇧 English", "🇺🇸 English (US)"]);
    await expect(select).toHaveValue("");
    await select.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `test-results/language-menu/${info.project.name}-settings.png` });
    if (info.project.name === "desktop") {
      await page.locator(".language-select").click();
      await expect(page.locator(".fp-select-list")).toBeVisible();
      await expect(page.locator(".fp-select-list")).toContainText("🇯🇵 日本語");
      await expect(page.locator(".fp-select-list")).not.toContainText("Deutsch");
      await page.screenshot({ path: `test-results/language-menu/${info.project.name}-settings-open.png` });
      await page.keyboard.press("Escape");
    }
  });
});

// Japanese is the default language: a browser that asks for no language
// Flowplan offers gets the Japanese interface; English is chosen in the
// settings, and "automatic" goes back to Japanese.
test.describe("Japanese by default", () => {
  test.use({ locale: "es-ES", extraHTTPHeaders: { "Accept-Language": "es-ES,es;q=0.9" } });
  test("a browser without a supported language sees Japanese", async ({ page, context }, info) => {
    await context.clearCookies();
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "ja", { timeout: 30_000 });
    const trigger = page.getByRole("button", { name: "言語: 日本語 – JA" });
    await expect(trigger).toBeVisible({ timeout: 30_000 });
    await page.screenshot({ path: `test-results/language-menu/${info.project.name}-login-ja.png` });
    await trigger.click();
    await expect(page.getByRole("menu").getByRole("menuitemradio", { name: "日本語" })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    // Signed in, the workspace is Japanese too.
    const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
    await page.request.post("/api/auth/demo", { headers: { origin, "Accept-Language": "es-ES,es;q=0.9" } });
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "ja", { timeout: 30_000 });
    await expect(page.getByRole("button", { name: "検索" }).first()).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `test-results/language-menu/${info.project.name}-workspace-ja.png` });
  });

  // The demo account is shared: left in English, the following German specs
  // turn English. A hook resets it, with time of its own after a timeout.
  let reset: (() => Promise<APIResponse>) | undefined;
  test.afterEach(async () => {
    await reset?.();
    reset = undefined;
  });
  test("English in the settings switches the interface; automatic goes back to Japanese", async ({ page }, info) => {
    const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
    await page.request.post("/api/auth/demo", { headers: { origin, "Accept-Language": "es-ES,es;q=0.9" } });
    const boot = await (await page.request.get("/api/bootstrap")).json();
    reset = () => page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, action: "profile.language", language: null } });
    await reset();
    await page.goto("/#settings/appearance");
    const select = page.getByRole("combobox", { name: "言語" });
    await expect(select).toBeAttached({ timeout: 60_000 });
    await page.locator(".language-select").click();
    await page.locator(".fp-select-list").getByText("🇬🇧 English", { exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "en", { timeout: 30_000 });
    const english = page.getByRole("combobox", { name: "Language" });
    await expect(english).toBeAttached({ timeout: 30_000 });
    await expect(english).toHaveValue("en");
    // The card "Sprache und Design" (#1374).
    await expect(page.getByText("Language and theme").first()).toBeVisible();
    await page.screenshot({ path: `test-results/language-menu/${info.project.name}-settings-en.png` });
    // The workspace in English.
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "en", { timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Search" }).first()).toBeVisible({ timeout: 30_000 });
    // Back to automatic: the Spanish browser gets Japanese.
    // A new document: a hash change right after "/" can lose to the
    // workspace opening its start page.
    await page.goto("about:blank");
    await page.goto("/#settings/appearance");
    await expect(english).toBeAttached({ timeout: 60_000 });
    await page.locator(".language-select").click();
    await page.locator(".fp-select-list").getByText(/^🌐/).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "ja", { timeout: 30_000 });
  });
});
