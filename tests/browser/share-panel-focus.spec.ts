import { test, expect } from "@playwright/test";

// The share panel under "Teilen" (modules/ui/ui/anchored-panel.tsx) takes the
// focus when it opens: its first field, once the panel is placed and visible.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("the share panel takes the focus when it opens and gives it back on Escape", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The panel hangs under the top bar's button on a computer.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await (
    await page.request.post("/api/command", {
      headers: { origin },
      data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Fokus ${Date.now()}`, kind: "document" },
    })
  ).json();
  await page.goto(`/#page=${created.id}`);
  const share = page.getByRole("button", { name: "Teilen", exact: true });
  await share.click();
  const panel = page.getByRole("dialog", { name: "Seite teilen" });
  await expect(panel).toBeVisible();
  await expect.poll(() => panel.evaluate((el) => el.contains(document.activeElement) && document.activeElement !== el)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(share).toBeFocused();
});
