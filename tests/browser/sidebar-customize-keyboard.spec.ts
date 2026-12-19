import { test, expect } from "@playwright/test";

// "Customize sidebar" from the keyboard (modules/app-shell/ui/sidebar/
// sidebar-customize.ts): the button that opens the mode unmounts, so focus
// moves to "Done"; Escape ends the mode and focus returns.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("Customize sidebar: Enter focuses Done, Escape ends it", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The desktop sidebar.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar:not([inert])");
  const customize = sidebar.getByRole("button", { name: "Seitenleiste anpassen", exact: true }).filter({ visible: true });
  await customize.focus();
  await page.keyboard.press("Enter");
  const done = sidebar.getByRole("button", { name: "Fertig" });
  await expect(done).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(done).toHaveCount(0);
  await expect(customize).toBeFocused();
});
