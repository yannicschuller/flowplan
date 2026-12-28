import { test, expect } from "@playwright/test";

// An open menu hides everything else from screen readers while the page
// beside it stays as it is – which is only right as long as the focus cannot
// get there: Tab stays in the menu, Escape closes it and leads back to the
// button. (The axe check over the gallery counts on it, scripts/gallery/axe.ts.)
test("Tab does not leave an open menu, and Escape leads back to its button", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const made = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Menü ${info.project.name}`, kind: "document" },
  });
  const { id } = await made.json();
  await page.goto(`/#page=${id}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 30_000 });
  const button = page.locator(".topbar").getByRole("button", { name: "Seitenaktionen" });
  await button.focus();
  await page.keyboard.press("Enter");
  // On phones the page's actions are a sheet of their own.
  const menu = page.locator(info.project.name === "mobile" ? '[role="dialog"]' : "[data-radix-menu-content]").first();
  await expect(menu).toBeVisible();
  for (const key of ["Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    expect(await menu.evaluate((el) => el.contains(document.activeElement)), key).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();
});

// In a narrow window the menu comes up from the bottom edge, under the mouse
// that just pressed its button: letting go chose the entry there (the sign-in
// page switched to whatever language lay under the pointer).
test("letting go of the mouse over a menu that just opened as a sheet chooses nothing", async ({ page, context }, info) => {
  test.skip(info.project.name !== "desktop", "a mouse in a narrow window");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 500, height: 480 });
  await context.clearCookies();
  await page.goto("/");
  const button = page.getByRole("button", { name: "Sprache: Deutsch" });
  const menu = page.getByRole("menu");
  // Until the page reacts (the button is there before it does).
  await expect(async () => {
    await button.click();
    await expect(menu).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await expect(menu).toBeVisible();
  // The sheet lies under the pointer now.
  await expect.poll(() => page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".menu-sheet"), at)).toBe(true);
  await page.mouse.up();
  await page.waitForTimeout(500);
  await expect(menu).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  // A press on an entry of its own still chooses.
  await menu.getByRole("menuitemradio", { name: "English", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en", { timeout: 30_000 });
});
