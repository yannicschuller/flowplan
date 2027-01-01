import { test, expect } from "@playwright/test";

// The live signal "the page list changed" arriving while another page is just
// being opened was dropped without asking again: a page made elsewhere stayed
// unknown to the open tab for up to a minute, and "Verschieben" kept its
// search locked that long.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("a page made elsewhere is known although its signal came while it was being opened", async ({ page }) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const live = page.waitForResponse((r) => r.url().includes("/api/live?"));
  await page.goto("/#home");
  await live;

  const made = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Signal ${Date.now()}` });
  // Opening takes longer than the signal: it falls into the opening.
  await page.route(`**/api/pages/${made.id}?*`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    await route.continue();
  }, { times: 1 });
  await page.evaluate((id) => { location.hash = `page=${id}`; }, made.id);
  await page.getByRole("button", { name: "Seitenaktionen" }).click();
  await page.getByRole("menuitem", { name: "Verschieben …", exact: true }).click();
  const search = page.getByRole("dialog", { name: "Seite verschieben" }).getByRole("combobox", { name: "Ziel suchen" });
  await expect(search).toBeEnabled({ timeout: 15_000 });
});
