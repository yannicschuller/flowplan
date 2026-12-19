import { test, expect } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// The settings keep their frame while open: a window made narrower than
// 768px does not swap the dialog for the page, so nothing typed is lost.
test("settings opened as a dialog stay one while the window narrows, with what was typed", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The dialog opens on a wide screen.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.goto("/#settings/appearance");
  const dialog = page.getByRole("dialog", { name: "Einstellungen & Mitglieder" });
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  const shell = page.locator(".app-shell");
  await expect(shell).toHaveJSProperty("inert", true);
  const search = dialog.getByRole("searchbox", { name: "Einstellung suchen" });
  await search.fill("Farbe");
  await page.setViewportSize({ width: 700, height: 900 });
  await page.waitForTimeout(300);
  await expect(dialog).toBeVisible();
  await expect(search).toHaveValue("Farbe");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(search).toHaveValue("Farbe");
  await expect(shell).toHaveJSProperty("inert", true);
  await dialog.getByRole("button", { name: "Schließen", exact: true }).first().click();
  await expect(dialog).toBeHidden();
  await expect(shell).toHaveJSProperty("inert", false);
});
