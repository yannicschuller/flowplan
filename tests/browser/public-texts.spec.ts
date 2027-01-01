import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { ensureAccount } from "./sign-in-form";

// The sign-in page in French: it starts with the small language file
// (lib/public-texts.ts), shows nothing in English, and fetches the whole
// catalogue only once somebody types. The app has the whole one from the start.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const fr = JSON.parse(readFileSync("locales/fr.json", "utf8")) as Record<string, string>;

test("the sign-in page starts with its own texts; the whole catalogue follows with the first key", async ({ browser, page }, info) => {
  await ensureAccount(origin);
  const context = await browser.newContext({ locale: "fr-FR", viewport: page.viewportSize()!, storageState: { cookies: [], origins: [] } });
  try {
    const visitor = await context.newPage();
    const files: string[] = [];
    const problems: string[] = [];
    visitor.on("request", (request) => request.url().includes("/i18n/") && files.push(new URL(request.url()).search));
    visitor.on("console", (message) => /hydrat/i.test(message.text()) && problems.push(message.text()));
    await visitor.goto(`${origin}/login`);
    await expect(visitor.locator("html")).toHaveAttribute("lang", "fr");
    await visitor.locator(".login-ways:not([data-pending])").waitFor();
    const withPassword = visitor.getByRole("button", { name: fr["With e-mail and password"] });
    if (await withPassword.isVisible()) await withPassword.click();
    else expect(files.every((search) => search.includes("part=public"))).toBe(true);
    await visitor.locator("input[name=email]").fill("mia@example.test");
    await expect.poll(() => files.filter((search) => !search.includes("part=public")).length, { message: info.project.name }).toBe(1);
    expect(files[0]).toContain("part=public");
    expect(problems).toEqual([]);

    await visitor.request.post("/api/auth/demo", { headers: { origin } });
    files.length = 0;
    await visitor.goto(`${origin}/`);
    await expect.poll(() => files.length).toBeGreaterThan(0);
    expect(files.some((search) => search.includes("part=public"))).toBe(false);
  } finally {
    await context.close();
  }
});
