import { test, expect, type Locator } from "@playwright/test";

// An open menu hides everything else from screen readers while the page
// beside it stays as it is – which is only right as long as the focus cannot
// get there: Tab stays in the menu, Escape closes it and leads back to the
// button. (The axe check over the gallery counts on it, scripts/gallery/axe.ts.)
test("Tab does not leave an open menu, and Escape leads back to its button", async ({ page }, info) => {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const made = await page.request.post("/api/command", {
    headers: { origin },
    data: { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Menü ${info.project.name}`, kind: "document" },
  });
  const { id } = await made.json();
  await page.goto(`/#page=${id}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 30_000 });
  const button = page.locator(".topbar").getByRole("button", { name: "Seitenaktionen" });
  await button.focus();
  await page.keyboard.press("Enter");
  // On phones the page's actions are a sheet of their own.
  const menu = page.locator(info.project.name === "mobile" ? '[role="dialog"]' : "[data-radix-menu-content]").first();
  await expect(menu).toBeVisible();
  for (const key of ["Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    expect(await menu.evaluate((el) => el.contains(document.activeElement)), key).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();
});

// In a narrow window the menu comes up from the bottom edge, under the mouse
// that just pressed its button: letting go chose the entry there (the sign-in
// page switched to whatever language lay under the pointer).
test("letting go of the mouse over a menu that just opened as a sheet chooses nothing", async ({ page, context }, info) => {
  test.skip(info.project.name !== "desktop", "a mouse in a narrow window");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 500, height: 480 });
  await context.clearCookies();
  await page.goto("/");
  const button = page.getByRole("button", { name: "Sprache: Deutsch" });
  const menu = page.getByRole("menu");
  // Until the page reacts (the button is there before it does).
  await expect(async () => {
    await button.click();
    await expect(menu).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await button.scrollIntoViewIfNeeded();
  const box = (await button.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await expect(menu).toBeVisible();
  // The sheet lies under the pointer now.
  await expect.poll(() => page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".menu-sheet"), at)).toBe(true);
  await page.mouse.up();
  await page.waitForTimeout(500);
  await expect(menu).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "de");
  // A press on an entry of its own still chooses.
  await menu.getByRole("menuitemradio", { name: "English", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en", { timeout: 30_000 });
});

// The menus of the page tree, of a favourite record and of a dashboard tile:
// the marked entry shows by a line, not by its grey alone, Escape leads back
// to the row, and a choice says which one holds.
test("the sidebar's menus and a tile's menu work by keyboard", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "keyboard");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const where = { workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id };
  const tag = `${Date.now()}`;
  const db = (await command({ action: "page.create", ...where, title: `Kunden ${tag}`, kind: "database" })).id as string;
  const row = (await command({ action: "row.create", pageId: db, cells: { title: `Meier ${tag}` } })).id as string;
  await command({ action: "favorite.row", pageId: db, rowId: row, value: true });
  const dashboard = (await command({ action: "page.create", ...where, title: `Übersicht ${tag}`, kind: "dashboard" })).id as string;
  await command({ action: "dashboard.save", pageId: dashboard, tiles: [{ id: "count", type: "number", size: "small", source: db, aggregate: "count" }] });
  await command({ action: "favorite", pageId: dashboard, value: true });
  await page.goto(`/#page=${dashboard}`);

  // A page in the tree.
  const entry = page.locator(`aside.sidebar [data-tree-id="${dashboard}"]`);
  await expect(entry).toBeVisible({ timeout: 30_000 });
  await entry.focus();
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await page.keyboard.press("ArrowDown");
  const marked = menu.locator("[data-highlighted]");
  await expect(marked).toHaveCount(1);
  await expect(marked).toHaveCSS("outline-style", "solid");
  await expect(marked).toHaveCSS("outline-width", "2px");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(entry).toBeFocused();

  // The tile's sizes: a choice, the current one checked and not greyed out.
  await page.locator(".dashboard").getByRole("button", { name: "Bearbeiten", exact: true }).click();
  const tile = page.getByRole("button", { name: /^Kachel-Menü: / });
  await tile.click();
  await expect(menu.getByRole("menuitemradio", { name: "Klein", exact: true })).toBeChecked();
  await expect(menu.getByRole("menuitemradio", { name: "Klein", exact: true })).toBeEnabled();
  await menu.getByRole("menuitemradio", { name: "Groß", exact: true }).click();
  await expect(menu).toHaveCount(0);
  await tile.click();
  await expect(menu.getByRole("menuitemradio", { name: "Groß", exact: true })).toBeChecked();
  await expect(menu.getByRole("menuitemradio", { checked: true })).toHaveCount(1);
  await page.keyboard.press("Escape");

  // A favourite record has the app's menu, not the browser's.
  const favourite = page.locator("#favorites-list").getByRole("link", { name: `Eintrag Meier ${tag}` });
  await favourite.click({ button: "right" });
  await expect(page.getByRole("menu", { name: `Aktionen für Meier ${tag}` })).toBeVisible();
  // What leaves the favourites hands the focus to the row that stands in its
  // place then, the last one to the one before it.
  const favourites = page.locator("#favorites-list .favorite-nav");
  const placeOf = async (row: Locator) => {
    const el = await row.elementHandle();
    const at = await favourites.evaluateAll((all, one) => all.indexOf(one!), el);
    return Math.min(at, (await favourites.count()) - 2);
  };
  const record = await placeOf(favourite);
  await menu.getByRole("menuitem", { name: "Aus Favoriten entfernen", exact: true }).click();
  await expect(favourite).toHaveCount(0);
  await expect(favourites.nth(record)).toBeFocused();
  // A page's row, by its own menu. Without any favourite left the focus is
  // in the sidebar all the same.
  const starred = page.locator(`#favorites-list [data-prefetch-page="${dashboard}"]`);
  const alone = (await favourites.count()) === 1;
  const own = await placeOf(starred);
  await starred.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Aus Favoriten entfernen", exact: true }).click();
  await expect(starred).toHaveCount(0);
  if (alone) await expect(page.locator("aside.sidebar :focus")).toHaveCount(1);
  else await expect(favourites.nth(own)).toBeFocused();
  await expect
    .poll(async () => JSON.stringify((await (await page.request.get("/api/bootstrap")).json()).favoriteRows ?? []))
    .not.toContain(row);
  expect(errors).toEqual([]);
});
