import { test, expect, type Page } from "@playwright/test";

// Two clicks on a dialog's "Create" make one page or one space, also when
// the answer takes a while (lib/once.ts): the second click is ignored.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// Holds the request back and counts how many were sent.
async function slow(page: Page, action: string) {
  let sent = 0;
  await page.route("**/api/command", async (route) => {
    if ((route.request().postDataJSON() as { action?: string } | null)?.action === action) {
      sent++;
      await new Promise((done) => setTimeout(done, 1500));
    }
    await route.continue();
  });
  return () => sent;
}

test("a double click and a second click a moment later create one page", async ({ page }) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.goto("/");
  const sent = await slow(page, "page.create");
  if ((page.viewportSize()?.width ?? 1280) < 700) await page.locator(".mobile-tab-bar").getByRole("button", { name: "Neue Seite" }).tap();
  else await page.getByRole("button", { name: /Neue Seite/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "Neue Seite", exact: true });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Einmal erstellt");
  const create = dialog.getByRole("button", { name: "Seite erstellen" });
  await create.dblclick();
  await expect(create).toBeDisabled();
  await create.click({ force: true });
  await expect(dialog).toBeHidden({ timeout: 10_000 });
  expect(sent()).toBe(1);
});
