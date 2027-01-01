import { test, expect, type Page, type Route } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// While a page loads, its placeholder has the shape of the page that comes
// and stands where it will stand (#1354, components/page-skeleton.tsx): a
// document's and a database's column, title and (on wide screens) view tabs
// sit where the loaded page's do, title and icon already as the page tree
// knows them; a settings section's cards sit in the
// settings' pane, where the section's cards then are. The data is held
// back until the placeholder has been measured. The placeholder's parts have
// classes of their own: what looks for the page's title, tabs or cards never
// finds the placeholder.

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
    // How many requests are held (the hold caught the load).
    count: () => held.length,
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

// The workspace runs (an address changed before it has hydrated is put
// back by its router, as in database-drop.spec.ts).
async function hydrated(page: Page) {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __flowplanWorkspaceRenders?: number }).__flowplanWorkspaceRenders ?? -1), { timeout: 20_000 })
    .toBeGreaterThan(0);
}

// Opens a place in the app (not a reload): the workspace's own placeholder.
async function openInApp(page: Page, hash: string) {
  await hydrated(page);
  await page.evaluate((target) => (location.hash = target), hash);
}

test("a document's placeholder has the loaded document's column, icon and title in their places", async ({ page }, info) => {
  const { errors, create } = await setup(page);
  // Two lines and more: the text below stands where it will stand all the same.
  const name = `Platzhalter Dokument mit einem Titel, der über mehr als eine Zeile läuft, damit auch das gemessen wird ${Date.now()}`;
  const id = await create(name, "document");
  // Held from the start: the start page may load a page ahead (prefetch).
  const pending = await hold(page, new RegExp(`/api/pages/${id}(\\?[^/]*)?$`));
  await page.goto("/#home");
  await expect(page.locator(".home-screen")).toBeVisible({ timeout: 20_000 });
  await openInApp(page, `page=${id}`);
  const skeleton = page.locator('.page-skeleton[data-skeleton="document"]');
  await expect.poll(() => pending.count(), { message: "the page's data is held" }).toBeGreaterThan(0);
  await expect(skeleton).toBeVisible();
  // Screen readers hear that it loads; the words are not on screen.
  await expect(skeleton).toHaveAttribute("role", "status");
  await expect(skeleton.locator(".sr-only")).toHaveText("Seite wird geöffnet …");
  const column = await box(page, '.page-skeleton[data-skeleton="document"]');
  const icon = await box(page, ".page-skeleton .sk-icon-box");
  const title = await box(page, ".page-skeleton .sk-title-box");
  // A phone's toolbar shows while one writes, not above the text.
  const toolbar = info.project.name === "desktop" ? await box(page, ".page-skeleton .sk-toolbar") : null;
  await expect(page.locator(".page-skeleton .sk-title-box")).toHaveText(name);
  await expect(page.locator(".page-skeleton .sk-icon-box .sk")).toHaveCount(0);
  // Nothing that looks for the page finds the placeholder.
  await expect(page.locator(".page-title, .large-page-icon, .editor-toolbar")).toHaveCount(0);
  await pending.release();
  await expect(page.locator("textarea.page-title")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.page-skeleton[data-skeleton="document"]')).toHaveCount(0);
  expectNear(column, await box(page, "article.page-content"), "column");
  expectNear(icon, await box(page, ".large-page-icon"), "icon", ["x", "y"]);
  expectNear(title, await box(page, "textarea.page-title"), "title", ["x", "y", "width", "height"]);
  if (toolbar) expect(toolbar.y).toBeGreaterThan(title.y + title.height);
  expect(errors).toEqual([]);
});

test("a quick answer shows no bars: they fade in only after a moment", async ({ page }) => {
  const { errors, create } = await setup(page);
  const id = await create(`Platzhalter schnell ${Date.now()}`, "document");
  const pending = await hold(page, new RegExp(`/api/pages/${id}(\\?[^/]*)?$`));
  await page.goto("/#home");
  await expect(page.locator(".home-screen")).toBeVisible({ timeout: 20_000 });
  // The widgets are there: one that follows their placeholder shows at once.
  await expect(page.locator(".skeleton, .page-skeleton")).toHaveCount(0, { timeout: 20_000 });
  await openInApp(page, `page=${id}`);
  const text = page.locator('.page-skeleton[data-skeleton="document"] > .sk-editor');
  await text.waitFor({ state: "attached" });
  const fade = await text.evaluate((el) => {
    const { animationName, animationDelay, animationFillMode } = getComputedStyle(el);
    return { animationName, animationDelay, animationFillMode };
  });
  expect(fade).toEqual({ animationName: "fade-in", animationDelay: "0.15s", animationFillMode: "backwards" });
  // Held long enough, they show.
  await expect.poll(() => text.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");
  await pending.release();
  await expect(page.locator("textarea.page-title")).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});

test("a database's placeholder has the loaded database's column, title and view tabs in their places", async ({ page }, info) => {
  const { errors, create } = await setup(page);
  const id = await create(`Platzhalter Datenbank ${Date.now()}`, "database");
  const pending = await hold(page, new RegExp(`/api/pages/${id}(\\?[^/]*)?$`));
  await page.goto("/#home");
  await expect(page.locator(".home-screen")).toBeVisible({ timeout: 20_000 });
  await openInApp(page, `page=${id}`);
  await expect.poll(() => pending.count(), { message: "the page's data is held" }).toBeGreaterThan(0);
  await expect(page.locator('.page-skeleton[data-skeleton="database"]')).toBeVisible();
  const column = await box(page, '.page-skeleton[data-skeleton="database"]');
  const title = await box(page, ".page-skeleton .sk-title-box");
  const tabs = await box(page, ".page-skeleton .sk-tabs");
  await expect(page.locator(".page-title, .database, .database-tabs, .database-toolbar")).toHaveCount(0);
  await pending.release();
  await expect(page.locator("textarea.page-title")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.page-skeleton[data-skeleton="database"]')).toHaveCount(0);
  expectNear(column, await box(page, "article.page-content.database-page"), "column");
  expectNear(title, await box(page, "textarea.page-title"), "title", ["x", "y", "width"]);
  // Phones show the database's own compact tools instead of the tabs row.
  if (info.project.name === "desktop") {
    await expect(page.locator(".database .database-tabs").first()).toBeVisible({ timeout: 20_000 });
    expectNear(tabs, await box(page, ".database .database-tabs"), "view tabs", ["x", "y"]);
  }
  expect(errors).toEqual([]);
});

// An administrator (the sections of the instance load their data): one
// written into the database, as in route-pending-first-paint.spec.ts.
async function signInAdmin(page: Page) {
  const d = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  d.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  d.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `skeleton-admin:${uid}`, "Skeleton Admin", `${uid}@example.test`, Date.now());
  d.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(["flowplan-admins"]), Date.now() + 600000);
  d.close();
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
}

test("a settings section's placeholder sits in the settings' pane, where the section's cards then are", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signInAdmin(page);
  // The instance's data, which the section waits for, is held back.
  const data = await hold(page, /\/api\/admin(\?[^/]*)?$/);
  await page.goto("/#home");
  await expect(page.locator(".home-screen")).toBeVisible({ timeout: 20_000 });
  await openInApp(page, "settings/instance/export");
  // The section's cards below its head (or, while the settings' code still
  // loads, the settings' own placeholder with its cards).
  await expect.poll(() => data.count(), { message: "the instance's data is held" }).toBeGreaterThan(0);
  const placeholder = page.locator(".settings-body .sk-settings-card").first();
  await expect(placeholder).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".settings-body .setting-group")).toHaveCount(0);
  const card = (await placeholder.boundingBox())!;
  const pane = await box(page, ".sv-main");
  expect(card.x).toBeGreaterThanOrEqual(pane.x - 1);
  expect(card.x + card.width).toBeLessThanOrEqual(pane.x + pane.width + 1);
  await data.release();
  await expect(page.locator(".settings-detail-head h1")).toHaveText("Markdown- & Git-Export", { timeout: 20_000 });
  await expect(page.locator(".settings-body .setting-group").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".sk-settings-card")).toHaveCount(0);
  expectNear(card, await box(page, ".settings-body .setting-group"), "card");
  expect(errors).toEqual([]);
});
