import { test, expect } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("legacy icon-only navigation never hides labels after reload", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "phones use the tab bar and the drawer");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  // The section shows only while there is a collection.
  const collection = await page.request.post("/api/command", { headers: { origin }, data: { action: "collection.create", workspaceId: boot.workspace.id, name: "Offene Kunden", query: "#Kunde" } });
  const { id: collectionId } = await collection.json();
  // Restore a legacy device cache without changing the shared demo account.
  await page.addInitScript((workspaceId) => {
    localStorage.setItem(`flowplan-sidebar:${workspaceId}`, JSON.stringify({ keys: ["g:nav", "g:collections"], updatedAt: Date.now() + 1000 }));
  }, boot.workspace.id);
  await page.goto("/#home");
  const nav = page.locator("aside.sidebar .main-nav");
  // The inbox is a bell in the sidebar's head (a panel); this row is "Meine Aufgaben".
  const inbox = nav.getByRole("button", { name: /^Meine Aufgaben/ });
  const checkLabels = async () => {
    await expect(page.locator('.collections-section [aria-controls="collections-list"]')).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("aside.sidebar .main-nav-toggle")).toHaveCount(0);
    await expect(inbox.locator(".main-nav-label")).toHaveText("Meine Aufgaben");
    await expect.poll(() => inbox.locator(".main-nav-label").evaluate((label) => label.getBoundingClientRect().width)).toBeGreaterThan(20);
  };
  await checkLabels();
  await inbox.click();
  await expect(page).toHaveURL(/#tasks/);
  await page.reload();
  await checkLabels();
  await expect(inbox).toHaveAttribute("aria-current", "page");
  await page.request.post("/api/command", { headers: { origin }, data: { action: "collection.delete", collectionId } });
});
