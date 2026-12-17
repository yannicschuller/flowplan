import { test, expect } from "@playwright/test";

// The page browser (#browse): a space's top pages 50 at a time with
// "Mehr laden" (the focus stays where the person moved it while the page
// loads), a page trashed elsewhere goes once the shell refreshes, sub-pages
// opened with the keyboard, a page opened from its row.
test("#browse loads more, follows changes, opens a row's sub-pages and opens a page", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const tag = `${testInfo.project.name}${Date.now()}`;
  const space = await command({ action: "space.create", workspaceId: boot.workspace.id, name: `Browse ${tag}` });
  const pages: { id: string }[] = [];
  for (let i = 1; i <= 55; i++) pages.push(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: space.id, title: `Seite ${String(i).padStart(2, "0")}` }));
  const child = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: space.id, parentId: pages[0].id, title: `Unterseite ${tag}` });

  await page.goto(`/#browse/all/${space.id}`);
  const grid = page.getByRole("treegrid");
  const level2 = grid.locator('[data-browse-row][aria-level="2"]');
  await expect(level2).toHaveCount(51, { timeout: 60_000 });
  // Enter on "Load more", then ArrowUp before the answer: the focus stays on the row above.
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  const nextPage = /\/api\/navigation\?.*cursor=/;
  await page.route(nextPage, async (route) => {
    await held;
    await route.continue();
  });
  await grid.getByRole("button", { name: "Mehr laden (5 weitere)" }).waitFor();
  await grid.locator('[data-browse-row][data-key^="more:"]').focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowUp");
  const above = grid.locator(`[data-key="${pages[49].id}"]`);
  await expect(above).toBeFocused();
  release();
  await expect(level2).toHaveCount(55, { timeout: 30_000 });
  await expect(above).toBeFocused();
  await page.unroute(nextPage);

  // Trashed elsewhere: gone from the open level once the shell refreshes.
  await command({ action: "page.delete", pageId: pages[54].id });
  await expect(grid.locator(`[data-key="${pages[54].id}"]`)).toHaveCount(0, { timeout: 60_000 });
  await expect(level2).toHaveCount(54);

  const first = grid.locator(`[data-key="${pages[0].id}"]`);
  await first.focus();
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ArrowRight");
  await expect(first).toHaveAttribute("aria-expanded", "true");
  const childRow = grid.locator(`[data-key="${child.id}"]`);
  await expect(childRow).toHaveAttribute("aria-level", "3", { timeout: 30_000 });
  await page.keyboard.press("ArrowRight");
  await expect(childRow).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`page=${child.id}`), { timeout: 30_000 });
  expect(errors).toEqual([]);
});
