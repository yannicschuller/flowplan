import { test, expect } from "@playwright/test";
import { menuLevel } from "./page-top-bar";

// "Duplizieren" of a page that takes a while: it is said, chosen again it
// does not make a second copy, and the message goes when the copy opens.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("duplicating says that it is running and makes one copy", async ({ page }) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string };
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: "Vorlage zum Kopieren" });
  let release!: () => void;
  const held = new Promise<void>((done) => (release = done));
  let asked = 0;
  await page.route("**/api/command", async (route) => {
    if ((route.request().postDataJSON() as { action?: string } | null)?.action !== "page.duplicate") return route.continue();
    asked++;
    await held;
    await route.continue();
  });
  await page.goto(`/#page=${id}`);
  await page.locator(".ProseMirror").first().waitFor();
  const duplicate = async () => {
    await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
    const entry = page.getByRole("menuitem", { name: "Duplizieren", exact: true });
    await page.getByRole("menuitem").first().waitFor();
    if (!(await entry.count())) await menuLevel(page);
    await entry.click();
  };
  await duplicate();
  const toast = page.getByRole("status").filter({ hasText: "Wird dupliziert …" });
  await expect(toast).toBeVisible();
  await duplicate();
  await page.waitForTimeout(300);
  expect(asked).toBe(1);
  release();
  await expect.poll(() => new URL(page.url()).hash, { timeout: 20_000 }).not.toContain(id);
  await expect(page).toHaveURL(/#page=/);
  await expect(toast).toHaveCount(0);
});
