import { test, expect, type Page, type Route } from "@playwright/test";

// While a page loads, its placeholder has the shape of the page that comes
// and stands where it will stand (#1354, components/page-skeleton.tsx): a
// document's and a database's column, title and (on wide screens) view tabs
// sit where the loaded page's do; a settings section's cards sit in the
// settings' pane, where the section's cards then are. The data (or the
// code) is held back until the placeholder has been measured.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
type Box = { x: number; y: number; width: number; height: number };
const NEAR = 3;

async function setup(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  if (process.env.TEST_ADMIN_EMAIL)
    await page.request.post("/api/auth/password", { headers: { origin }, data: { email: process.env.TEST_ADMIN_EMAIL, password: process.env.TEST_ADMIN_PASSWORD } });
  else await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (title: string, kind: "document" | "database") => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind } });
    expect(response.ok(), await response.text()).toBe(true);
    return ((await response.json()) as { id: string }).id;
  };
  return { errors, create };
}

// Requests matching `url` wait until release() is called.
async function hold(page: Page, url: string | RegExp) {
  let open!: () => void;
  const gate = new Promise<void>((resolve) => (open = resolve));
  const held: Route[] = [];
  await page.route(url, async (route) => {
    held.push(route);
    await gate;
    await route.continue().catch(() => {});
  });
  return {
    release: async () => {
      open();
      await page.unroute(url);
    },
  };
}

const box = async (page: Page, selector: string): Promise<Box> => {
  const found = await page.locator(selector).first().boundingBox();
  expect(found, selector).not.toBeNull();
  return found!;
};
function expectNear(skeleton: Box, loaded: Box, what: string, keys: (keyof Box)[] = ["x", "width"]) {
  for (const key of keys) expect(Math.abs(skeleton[key] - loaded[key]), `${what}: ${key} ${skeleton[key]} vs ${loaded[key]}`).toBeLessThanOrEqual(NEAR);
}

// Opens a page in the app (not a reload): the placeholder of the workspace.
async function openInApp(page: Page, id: string) {
  await page.evaluate((pageId) => (location.hash = `page=${pageId}`), id);
}

test("a document's placeholder has the loaded document's column, icon and title in their places", async ({ page }) => {
  const { errors, create } = await setup(page);
  const id = await create(`Platzhalter Dokument ${Date.now()}`, "document");
  await page.goto("/#home");
  await expect(page.locator(".home-screen")).toBeVisible({ timeout: 20_000 });
  const pending = await hold(page, new RegExp(`/api/pages/${id}(\\?[^/]*)?$`));
  await openInApp(page, id);
  const skeleton = page.locator('.page-skeleton[data-skeleton="document"]');
  await expect(skeleton).toBeVisible();
  // Screen readers hear that it loads; the words are not on screen.
  await expect(skeleton).toHaveAttribute("role", "status");
  await expect(skeleton.locator(".sr-only")).toHaveText("Seite wird geöffnet …");
  const column = await box(page, '.page-skeleton[data-skeleton="document"]');
  const icon = await box(page, ".page-skeleton .large-page-icon");
  const title = await box(page, ".page-skeleton .page-title");
  await pending.release();
  await expect(page.locator("textarea.page-title")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".page-skeleton .page-title")).toHaveCount(0);
  expectNear(column, await box(page, "article.page-content"), "column");
  expectNear(icon, await box(page, ".large-page-icon"), "icon", ["x", "y"]);
  expectNear(title, await box(page, "textarea.page-title"), "title", ["x", "y", "width"]);
  expect(errors).toEqual([]);
});

test("a database's placeholder has the loaded database's column, title and view tabs in their places", async ({ page }, info) => {
  const { errors, create } = await setup(page);
  const id = await create(`Platzhalter Datenbank ${Date.now()}`, "database");
  await page.goto("/#home");
  await expect(page.locator(".home-screen")).toBeVisible({ timeout: 20_000 });
  const pending = await hold(page, new RegExp(`/api/pages/${id}(\\?[^/]*)?$`));
  await openInApp(page, id);
  await expect(page.locator('.page-skeleton[data-skeleton="database"]')).toBeVisible();
  const column = await box(page, '.page-skeleton[data-skeleton="database"]');
  const title = await box(page, ".page-skeleton .page-title");
  const tabs = await box(page, ".page-skeleton .database-tabs");
  await pending.release();
  await expect(page.locator("textarea.page-title")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".page-skeleton .page-title")).toHaveCount(0);
  expectNear(column, await box(page, "article.page-content.database-page"), "column");
  expectNear(title, await box(page, "textarea.page-title"), "title", ["x", "y", "width"]);
  // Phones show the database's own compact tools instead of the tabs row.
  if (info.project.name === "desktop") {
    await expect(page.locator(".database .database-tabs").first()).toBeVisible({ timeout: 20_000 });
    expectNear(tabs, await box(page, ".database .database-tabs"), "view tabs", ["x", "y"]);
  }
  expect(errors).toEqual([]);
});

test("a settings section's placeholder sits in the settings' pane, where the section's cards then are", async ({ page }) => {
  const { errors } = await setup(page);
  await page.goto("/#home");
  await expect(page.locator(".home-screen")).toBeVisible({ timeout: 20_000 });
  // The settings and each section load their code when opened: held back.
  const code = await hold(page, /\/_next\/static\/chunks\/.*\.js(\?.*)?$/);
  await page.evaluate(() => (location.hash = "settings/appearance"));
  // The settings' own placeholder (sidebar, head, cards) or, once the
  // settings are there, the section's (cards below its head).
  const placeholder = page.locator(':is(.page-skeleton[data-skeleton="settings"], .settings-body .skeleton-settings) .setting-group').first();
  await expect(placeholder).toBeVisible({ timeout: 20_000 });
  const card = (await placeholder.boundingBox())!;
  const pane = await box(page, ".sv-main");
  expect(card.x).toBeGreaterThanOrEqual(pane.x - 1);
  expect(card.x + card.width).toBeLessThanOrEqual(pane.x + pane.width + 1);
  await code.release();
  await expect(page.locator(".settings-detail-head h1")).toHaveText("Darstellung & Sprache", { timeout: 20_000 });
  await expect(page.locator(".skeleton-settings")).toHaveCount(0, { timeout: 20_000 });
  expectNear(card, await box(page, ".settings-body .setting-group"), "card");
  expect(errors).toEqual([]);
});
