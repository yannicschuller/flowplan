import { test, expect, type Page, type Route } from "@playwright/test";

// The workspace is on screen before its scripts answer – seconds on a slow
// phone. A tap in between is carried out once they do (lib/early-tap.ts).
// The scripts are held back here, so nothing depends on speed.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function drawnOnly(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  const held: Route[] = [];
  let open = false;
  await page.route("**/_next/static/chunks/**", (route) => (open || !route.request().url().includes(".js") ? route.continue() : void held.push(route)));
  await page.goto("/", { waitUntil: "commit" });
  return async () => {
    open = true;
    for (const route of held) await route.continue().catch(() => {});
  };
}

test.beforeEach(async ({ page }) => {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
});

test("a page tapped in the sidebar before the app answers opens", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "On phones the tree is in the drawer.");
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const title = `Früh angetippt ${info.workerIndex}-${Date.now()}`;
  const { id } = await (
    await page.request.post("/api/command", { headers: { origin }, data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title } })
  ).json();
  const answer = await drawnOnly(page);
  const row = page.locator(`aside.sidebar .page-nav[data-page-id="${id}"] .page-nav-title`);
  await row.click();
  await expect(row).toHaveAttribute("data-pressing", "row");
  await answer();
  await expect(page).toHaveURL(new RegExp(`#page=${id}$`), { timeout: 30_000 });
  await expect(page.locator("textarea.page-title")).toHaveValue(title, { timeout: 20_000 });
});

test("a menu pressed in the sidebar before the app answers opens", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "On phones the sidebar is in the drawer.");
  const answer = await drawnOnly(page);
  const button = page.locator("aside.sidebar .workspace-switch");
  await button.click();
  await expect(button).toHaveAttribute("data-pressing", "row");
  await answer();
  await expect(button).toHaveAttribute("aria-expanded", "true", { timeout: 30_000 });
  await expect(page.getByRole("menu")).toBeVisible();
});

test("the phone's tab bar: the last of several early taps counts", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The tab bar is the phone's.");
  const answer = await drawnOnly(page);
  const bar = page.locator("nav.mobile-tab-bar");
  await bar.getByRole("button", { name: "Suchen" }).tap();
  const inbox = bar.getByRole("button", { name: /^Posteingang/ });
  await inbox.tap();
  await expect(inbox).toHaveAttribute("data-pressing", "row");
  await answer();
  await expect(page).toHaveURL(/#inbox$/, { timeout: 30_000 });
  await expect(inbox).toHaveAttribute("aria-current", "page");
  await expect(inbox).not.toHaveAttribute("data-pressing");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
