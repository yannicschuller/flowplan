import { expect, test, type Page } from "@playwright/test";

// Buttons that confirm their click (#1844, modules/ui/ui/confirm-button.tsx),
// with the copy button of a new API token.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const TOKEN = "fp_example-token-shown-once";

async function newToken(page: Page, clipboardWorks: boolean) {
  await page.addInitScript((works) => {
    const texts: string[] = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (!works) throw new DOMException("Refused.", "NotAllowedError");
          texts.push(text);
          sessionStorage.setItem("copied-texts", JSON.stringify(texts));
        },
      },
    });
  }, clipboardWorks);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  // API tokens are a setting for experts (settings levels, #294).
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.settingsLevel", level: "expert" } });
  // Nothing is created: the answer to a new token is a stand-in.
  await page.route("**/api/command", async (route) => {
    if (route.request().postDataJSON()?.action === "token.create") await route.fulfill({ json: { token: TOKEN } });
    else await route.fallback();
  });
  await page.goto("/#settings/api");
  await page.getByRole("textbox", { name: "Name des Tokens" }).fill("Probe");
  await page.getByRole("button", { name: "Token erstellen" }).click();
  const secret = page.locator(".integration-secret").filter({ hasText: TOKEN });
  await expect(secret).toBeVisible();
  return secret.locator("button.confirm-button");
}
const width = async (button: ReturnType<Page["locator"]>) => (await button.boundingBox())!.width;

test("a copied token turns the button green with a check mark, for two seconds and at the same width", async ({ page }) => {
  const button = await newToken(page, true);
  await expect(button).toHaveText("Kopieren");
  const before = await width(button);
  await button.click();
  await expect(button).toHaveAttribute("data-confirm", "done");
  await expect(button).toHaveText("Kopiert");
  await expect(button.locator(".confirm-check")).toBeVisible();
  expect(Math.abs((await width(button)) - before)).toBeLessThan(0.6);
  // The area has run through the whole button.
  await expect.poll(() => button.evaluate((el) => getComputedStyle(el).backgroundSize)).toBe("100% 100%");
  expect(JSON.parse(await page.evaluate(() => sessionStorage.getItem("copied-texts") ?? "[]"))).toEqual([TOKEN]);

  await expect(button).toHaveAttribute("data-confirm", "idle", { timeout: 5000 });
  await expect(button).toHaveText("Kopieren");
  await expect(button.locator(".confirm-check")).toHaveCount(0);
  expect(Math.abs((await width(button)) - before)).toBeLessThan(0.6);
});

test("a refused copy shows no check mark, says so and selects the text", async ({ page }) => {
  const button = await newToken(page, false);
  await button.click();
  await expect(page.getByText("Kopieren ging nicht – der Text ist markiert, kopiere ihn selbst.")).toBeVisible();
  await expect(button).toHaveAttribute("data-confirm", "idle");
  await expect(button).toHaveText("Kopieren");
  expect(await page.evaluate(() => getSelection()?.toString())).toBe(TOKEN);
});

test("with reduced motion the button still changes, without movement", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const button = await newToken(page, true);
  await button.click();
  await expect(button).toHaveAttribute("data-confirm", "done");
  await expect(button.locator(".confirm-check")).toBeVisible();
  // Every animation has ended at once, the area fills the button.
  await expect.poll(() => button.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => a.playState === "running").length)).toBe(0);
  expect(await button.evaluate((el) => getComputedStyle(el).backgroundSize)).not.toMatch(/^0/);
});

test("the finished label fits into the button in a narrow row", async ({ page }, info) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.goto("/#settings/workspace");
  await page.locator("#workspace-name").fill(`Bereich ${info.project.name} ${Date.now()}`);
  const button = page.locator("form").filter({ has: page.locator("#workspace-name") }).locator("button.confirm-button");
  await button.click();
  await expect(button).toHaveAttribute("data-confirm", "done");
  const spare = await button.evaluate((el) => {
    const outer = el.getBoundingClientRect(), text = el.querySelector(".confirm-text")!.getBoundingClientRect();
    return Math.min(text.left - outer.left, outer.right - text.right);
  });
  expect(spare).toBeGreaterThanOrEqual(8);
});
