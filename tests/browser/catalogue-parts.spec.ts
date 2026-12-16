import { test, expect, type Request } from "@playwright/test";

// A Japanese page loads only the catalogue parts of its screens
// (modules/i18n/catalog-parts-server.ts, scripts/i18n-parts-loader.cjs): the
// sign-in page its route's parts, a settings section the settings part when
// it opens – and shows its texts in Japanese, never in English first.
// Production builds only: the development server serves the whole catalogue.
test.use({ locale: "ja-JP", extraHTTPHeaders: { "Accept-Language": "ja-JP,ja;q=0.9" } });

const catalogue = (requests: Request[]) => requests.map((r) => new URL(r.url()).pathname).filter((path) => path.startsWith("/i18n/"));

test("the sign-in page and a settings section load their own parts", async ({ page, context }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run covers it.");
  const requests: Request[] = [];
  page.on("request", (request) => requests.push(request));
  const problems: string[] = [];
  page.on("console", (message) => message.text().includes("[i18n]") && problems.push(message.text()));

  await context.clearCookies();
  await page.goto("/login");
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.getByRole("button", { name: "言語: 日本語 – JA" })).toBeVisible({ timeout: 30_000 });
  // The development server serves the whole catalogue as "base".
  const lazy = await page.evaluate(() => {
    const scope: object = globalThis;
    if (!("flowplanCatalogParts" in scope)) return 0;
    const parts = scope.flowplanCatalogParts;
    return parts instanceof Object && "lazy" in parts && parts.lazy instanceof Object ? Object.keys(parts.lazy).length : 0;
  });
  test.skip(lazy === 0, "Needs the production build (pnpm run test:browser --build).");
  const login = catalogue(requests);
  expect(login).toContain("/i18n/ja/base.js");
  expect(login.some((path) => /^\/i18n\/ja\/page-login\.js$/.test(path))).toBe(true);
  // Not the whole catalogue, and not the settings.
  expect(login).not.toContain("/i18n/ja");
  expect(login).not.toContain("/i18n/ja/settings.json");

  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin, "Accept-Language": "ja-JP,ja;q=0.9" } });
  requests.length = 0;
  // Each change of the page is recorded: an English text that showed first
  // and was replaced would be caught.
  await page.addInitScript(() => {
    const seen = new Set<string>();
    Object.assign(window, { seenTexts: seen });
    new MutationObserver(() => {
      for (const el of document.querySelectorAll(".settings-detail p, .settings-detail .setting-group")) seen.add(el.textContent || "");
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto("/#settings/account");
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await expect(page.getByText("コメント、メンション、メンバー一覧での、他の人から見たあなたの表示。")).toBeVisible({ timeout: 60_000 });
  const seen = await page.evaluate(() => {
    const w: Window & { seenTexts?: Set<string> } = window;
    if (w.seenTexts === undefined) throw new Error("Missing seenTexts");
    return [...w.seenTexts];
  });
  expect(seen.filter((text) => text.includes("How others see you"))).toEqual([]);
  const signedIn = catalogue(requests);
  expect(signedIn).toContain("/i18n/ja/settings.json");
  expect(signedIn).not.toContain("/i18n/ja");
  expect(problems).toEqual([]);
});
