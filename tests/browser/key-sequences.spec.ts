import { expect, test } from "@playwright/test";

// Key sequences (#967): G, then T / H / I go to My tasks, Home and the
// inbox – with a small "G …" hint while the second key is awaited – and
// do nothing while typing in a field. The overview lists them.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("G, then T / I / H go to My tasks, the inbox and home; not while typing", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A hardware keyboard.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.goto(`${origin}/#home`);
  await expect(page.locator("aside.sidebar")).toBeVisible();
  await Promise.allSettled([page.locator("body").click({ position: { x: 5, y: 5 } })]);

  await page.keyboard.press("g");
  await expect(page.locator(".toast").getByText("G …")).toBeVisible();
  await page.keyboard.press("t");
  await expect(page).toHaveURL(/#tasks$/);
  await page.keyboard.press("g");
  await page.keyboard.press("i");
  // A panel over the place (the phone: its own screen at #inbox).
  await expect(page.locator("[data-inbox-panel], .inbox").first()).toBeVisible();
  await page.keyboard.press("g");
  await page.keyboard.press("h");
  await expect(page).toHaveURL(/#home$/);

  // Typed into a field: letters, no navigation.
  await page.keyboard.press("ControlOrMeta+/");
  const dialog = page.getByRole("dialog", { name: "Tastenkürzel" });
  const search = dialog.getByRole("searchbox", { name: "Tastenkürzel durchsuchen" });
  await expect(search).toBeFocused();
  await page.keyboard.type("gt");
  await expect(search).toHaveValue("gt");
  await expect(page).toHaveURL(/#home$/);
  // The overview lists the sequences.
  await search.fill("gehe zu");
  await expect(dialog.locator(".shortcut-row")).toHaveCount(3);
  await expect(dialog.locator('[data-action="goTasks"]')).toContainText("G dann T");
  expect(errors).toEqual([]);
});
