import { test, expect, type Page, type Route } from "@playwright/test";

// The thin line at the top edge (components/progress-line.tsx): a dialog
// whose code loads with its first use shows it once that takes longer than a
// moment; it goes when the dialog is there and when its code cannot be
// loaded, and never comes for what nobody pressed.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function openDocument(page: Page) {
  if (process.env.TEST_ADMIN_EMAIL)
    await page.request.post("/api/auth/password", { headers: { origin }, data: { email: process.env.TEST_ADMIN_EMAIL, password: process.env.TEST_ADMIN_PASSWORD } });
  else await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = (data: object) => page.request.post("/api/command", { headers: { origin }, data });
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Linie ${Date.now()}`, kind: "document" })).json();
  await page.goto(`/#page=${id}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 20_000 });
  return id as string;
}
// Phones have "Teilen" in the page's actions menu, not in the top bar.
async function pressShare(page: Page) {
  if (page.viewportSize()!.width < 600) {
    await page.getByRole("button", { name: "Seitenaktionen" }).click();
    await page.getByRole("menuitem", { name: "Teilen", exact: true }).click();
  } else await page.getByRole("button", { name: "Teilen" }).first().click();
}
// Code asked for from now on waits for `answer`.
async function holdCode(page: Page) {
  const held: Route[] = [];
  let answer: ((route: Route) => Promise<void>) | null = null;
  await page.route("**/_next/static/chunks/**", (route) => (answer ? answer(route) : void held.push(route)));
  return {
    count: () => held.length,
    release: async (next: (route: Route) => Promise<void>) => {
      answer = next;
      for (const route of held.splice(0)) await next(route);
    },
  };
}

test("a dialog whose code takes a while shows the line, and one line only, until it is there", async ({ page }) => {
  await openDocument(page);
  const line = page.locator(".progress-line");
  await expect(line).toHaveCount(0);
  const code = await holdCode(page);
  await pressShare(page);
  await expect(line).toHaveCount(1);
  await expect(line).toHaveRole("progressbar");
  await expect(line).toHaveAccessibleName("Wird geladen …");
  expect(code.count()).toBeGreaterThan(0);
  // At the top edge, over the whole width, in nobody's way.
  const box = (await line.boundingBox())!;
  expect([box.x, box.y, box.width]).toEqual([0, 0, page.viewportSize()!.width]);
  expect(await line.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
  await page.emulateMedia({ media: "print" });
  await expect(line).toBeHidden();
  await page.emulateMedia({ media: null });
  await code.release((route) => route.continue());
  await expect(page.getByRole("dialog", { name: "Seite teilen" })).toBeVisible({ timeout: 20_000 });
  await expect(line).toHaveCount(0);
});

test("the line ends when the code cannot be loaded", async ({ page }) => {
  await openDocument(page);
  const line = page.locator(".progress-line");
  const code = await holdCode(page);
  await pressShare(page);
  await expect(line).toHaveCount(1);
  await code.release((route) => route.abort());
  await expect(line).toHaveCount(0, { timeout: 10_000 });
});

test("nothing for a page opened from its address, which has its placeholder", async ({ page }) => {
  const id = await openDocument(page);
  await page.goto("/#home");
  await expect(page.locator(".home-screen")).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => {
    const seen = ((window as unknown as { __lines: number }).__lines = 0);
    new MutationObserver(() => {
      if (document.querySelector(".progress-line")) (window as unknown as { __lines: number }).__lines = seen + 1;
    }).observe(document.body, { childList: true, subtree: true });
  });
  const pattern = new RegExp(`/api/pages/${id}(\\?[^/]*)?$`);
  await page.route(pattern, async (route) => {
    await new Promise((done) => setTimeout(done, 1_000));
    await route.continue().catch(() => {});
  });
  await page.evaluate((target) => (location.hash = `page=${target}`), id);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 20_000 });
  expect(await page.evaluate(() => (window as unknown as { __lines: number }).__lines)).toBe(0);
});
