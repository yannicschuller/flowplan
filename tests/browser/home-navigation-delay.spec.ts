import { expect, test, type Page } from "@playwright/test";
import { showPagesFilter } from "./sidebar-filter";

test.use({ screenshot: "off" });

const headers = { origin: process.env.TEST_BASE_URL || "http://127.0.0.1:3000" };

test.beforeEach(async ({ page }) => {
  await expect(await page.request.post("/api/auth/demo", { headers })).toBeOK();
});

async function createDocument(page: Page, name: string) {
  const { workspace, spaces, pages } = await (await page.request.get("/api/bootstrap")).json();
  const title = `${name} ${Date.now()}`;
  const response = await page.request.post("/api/command", {
    headers,
    data: { action: "page.create", workspaceId: workspace.id, spaceId: spaces[0].id, title, kind: "document" },
  });
  await expect(response).toBeOK();
  const { id } = await response.json();
  // The server renders only the first batch of the Pages widget before hydration.
  const first = pages.find((p: { space_id: string; parent_id: string | null }) => p.space_id === spaces[0].id && !p.parent_id);
  if (first) {
    await expect(await page.request.post("/api/command", {
      headers,
      data: { action: "page.move", pageId: id, targetId: first.id, placement: "before" },
    })).toBeOK();
  }
  return { id, title, url: `/#page=${id}` };
}

async function beforeHydration(page: Page, url: string, check: () => Promise<void>) {
  const scripts = Promise.withResolvers<void>();
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() === "script") await scripts.promise;
    await route.fallback();
  });
  try {
    await page.goto(url, { waitUntil: "commit" });
    await expect(page.locator("aside.sidebar")).toHaveAttribute("inert", "");
    await check();
  } finally {
    scripts.resolve();
  }
}

async function clickEarly(page: Page, id: string, nextHash?: string) {
  await beforeHydration(page, "/#home", async () => {
    // The Pages widget accepts clicks even while the Recent cards are disabled.
    await page.locator(`.home-page-row[data-prefetch-page="${id}"]`).click();
    await expect(page).toHaveURL("/#home");
    if (nextHash) await page.evaluate((hash) => (location.hash = hash), nextHash);
  });
}

async function expectDocument(page: Page, doc: { url: string; title: string }) {
  await expect(page.locator("textarea.page-title")).toHaveValue(doc.title);
  await expect(page.locator(".ProseMirror").first()).toBeVisible();
  await expect(page).toHaveURL(doc.url);
}

test("a Home page click before hydration opens the document and Back returns to Home", async ({ page }) => {
  const doc = await createDocument(page, "Early click");
  await clickEarly(page, doc.id);
  await expectDocument(page, doc);
  await page.goBack();
  await expect(page).toHaveURL("/#home");
  await expect(page.locator(".home-screen")).toBeVisible();
});

test("changing the hash before hydration cancels the earlier Home click", async ({ page }) => {
  const first = await createDocument(page, "Earlier click");
  const second = await createDocument(page, "New destination");
  await clickEarly(page, first.id, `#page=${second.id}`);
  await expectDocument(page, second);
});

test("a page link still opens when its response arrives after sidebar hydration", async ({ page, isMobile }) => {
  const doc = await createDocument(page, "Delayed document");
  const sidebar = page.locator("aside.sidebar");
  // (Before hydration the sidebar is inert, out of the accessibility tree.)
  const search = sidebar.locator(".sidebar-search-nav > button").first();
  const release = Promise.withResolvers<void>();
  let responseHeld = false;
  const matchesPage = (url: URL) => url.pathname === `/api/pages/${doc.id}`;
  await page.route(matchesPage, async (route) => {
    const response = await route.fetch();
    responseHeld = true;
    await release.promise;
    await route.fulfill({ response });
  });
  try {
    await beforeHydration(page, doc.url, async () => {
      await expect(page.locator('.route-pending-page[data-shape="document"]')).toBeVisible();
      await expect(page.locator(".home-screen")).toBeHidden();
      await search.focus();
      await expect(search).not.toBeFocused();
    });
    await expect.poll(() => responseHeld).toBe(true);
    await expect(sidebar).toHaveJSProperty("inert", false);
    await expect(page.locator(".ProseMirror")).toHaveCount(0);
  } finally {
    release.resolve();
  }
  await expectDocument(page, doc);
  await expect(page.locator(".route-pending")).toHaveCount(0);
  if (isMobile) await page.locator(".mobile-tab-bar").getByRole("button", { name: /^Navigation öffnen/ }).tap();
  const filter = await showPagesFilter(page);
  await filter.fill("x");
  await expect(filter).toHaveValue("x");
});
