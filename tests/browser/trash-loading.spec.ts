import { test, expect, type Page } from "@playwright/test";

// #764: "Dein Papierkorb ist leer." waits for the deleted records and files.
// It used to show on first paint for a trash holding only records or only
// files, and vanish once they had loaded.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// Requests the service worker answers bypass page.route – without it the
// bootstrap filter below would not apply and pages other specs trashed show.
test.use({ serviceWorkers: "block" });

async function open(page: Page, rows: unknown[]) {
  // Records and files answer late; the bootstrap without trashed pages and
  // spaces, so only those two decide.
  await page.route("**/api/bootstrap*", async (route) => {
    const response = await route.fetch();
    const boot = await response.json();
    boot.pages = (boot.pages || []).filter((p: { deleted_at?: string | null }) => !p.deleted_at);
    boot.trashedSpaces = [];
    await route.fulfill({ response, json: boot });
  });
  await page.route("**/api/trash/rows*", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({ json: rows });
  });
  await page.route("**/api/trash/files*", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({ json: [] });
  });
  if (page.url().endsWith("#trash")) await page.reload();
  else await page.goto("/#trash");
  await expect(page.getByRole("heading", { name: "Papierkorb", level: 1 })).toBeVisible({ timeout: 30_000 });
}

test("the empty trash notice does not flash before records and files load", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // Notes whether the notice ever appeared.
  await page.addInitScript(() => {
    const w = window as unknown as { emptySeen?: boolean };
    new MutationObserver(() => {
      if (document.querySelector(".empty-state")?.textContent?.includes("Dein Papierkorb ist leer.")) w.emptySeen = true;
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });

  // Only a deleted record.
  const record = { id: "trash-1", title: "Gelöschter Eintrag", pageId: "nowhere", pageTitle: "Aufgaben", deletedAt: new Date().toISOString() };
  await open(page, [record]);
  await expect(page.getByRole("region", { name: "Gelöschte Einträge" })).toContainText("Gelöschter Eintrag", { timeout: 10_000 });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { emptySeen?: boolean }).emptySeen ?? false)).toBe(false);
  await expect(page.getByText("Dein Papierkorb ist leer.")).toHaveCount(0);

  // Nothing at all: the notice comes, once both have answered.
  await page.unrouteAll({ behavior: "wait" });
  await open(page, []);
  await expect(page.getByText("Dein Papierkorb ist leer.")).toBeVisible({ timeout: 10_000 });
  expect(errors).toEqual([]);
});
