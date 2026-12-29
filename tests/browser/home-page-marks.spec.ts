import { test, expect, type Page } from "@playwright/test";

// Read-only and protected pages on the start page (#1880): the lock and the
// key of the page tree behind the title, in cards, lists and favourites; a
// long title shortens itself and leaves the mark inside its row.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const created: string[] = [];
let workspaceId = "";
async function command(page: Page, data: Record<string, unknown>) {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), await response.text()).toBeTruthy();
  return await response.json();
}

test.afterEach(async ({ page }) => {
  for (const pageId of created.splice(0))
    for (const data of [{ action: "page.update", pageId, patch: { locked: false } }, { action: "page.delete", pageId }]) await page.request.post("/api/command", { headers: { origin }, data });
  if (workspaceId)
    for (let i = 0; i < 2; i++) await page.request.post("/api/command", { headers: { origin }, data: { action: "home.reset", workspaceId, scope: "personal" } });
});

test("lock and key show behind the titles on the start page, long titles give way", async ({ page }) => {
  test.setTimeout(90_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  workspaceId = boot.workspace.id;
  const spaceId = boot.spaces[0].id;
  const tag = Math.random().toString(36).slice(2, 7);
  const create = async (title: string) => {
    const { id } = await command(page, { action: "page.create", workspaceId, spaceId, title });
    created.push(id);
    await command(page, { action: "favorite", pageId: id, value: true });
    return id as string;
  };
  const plain = await create(`Offen ${tag}`);
  const long = `Reisekostenrichtlinie ${tag} mit einem Titel, der in keine Karte und keine Zeile der Startseite passt, auch nicht auf breiten Fenstern, weil er immer weitergeht und weitergeht`;
  const locked = await create(long);
  const secret = await create(`Gehälter ${tag}`);
  await command(page, { action: "page.update", pageId: locked, patch: { locked: true } });
  await command(page, { action: "protection.set", spaceId, password: "geheim-und-lang", current: "geheim-und-lang" });
  await command(page, { action: "protection.page", pageId: secret, protected: true });
  // The marks come from the pages themselves, not from this order.
  await command(page, {
    action: "home.save",
    workspaceId,
    layout: {
      version: 1,
      widgets: [
        { id: "cards", kind: "recent", size: "full", config: { mode: "edited", style: "row", max: 24 } },
        { id: "list", kind: "recent", size: "m", config: { mode: "edited", style: "list", max: 12 } },
        { id: "favorites", kind: "favorites", size: "s", config: { max: 20 } },
      ],
      appearance: { header: { type: "none", value: "", position: 50 }, density: "comfortable", background: "none", icon: "", width: "normal" },
    },
  });
  await page.goto("/#home");
  for (const widget of ["cards", "list", "favorites"]) {
    const row = (id: string) => page.locator(`[data-widget-id="${widget}"] button[data-prefetch-page="${id}"]`);
    const lock = row(locked).getByRole("img", { name: "Schreibgeschützt" });
    await expect(lock, widget).toBeVisible({ timeout: 30_000 });
    await expect(row(secret).getByRole("img", { name: "Mit Passwort geschützt" }), widget).toBeVisible();
    await expect(row(plain), widget).toBeVisible();
    await expect(row(plain).locator(".page-mark"), widget).toHaveCount(0);
    // The long title is cut, the lock stays whole and inside.
    const title = row(locked).locator(".home-marked > span");
    expect(await title.evaluate((el) => el.scrollWidth > el.clientWidth), widget).toBe(true);
    const [box, outer, text] = [(await lock.boundingBox())!, (await row(locked).boundingBox())!, (await title.boundingBox())!];
    expect(box.width, widget).toBeGreaterThanOrEqual(11);
    expect(box.x, widget).toBeGreaterThanOrEqual(text.x + text.width);
    expect(box.x + box.width, widget).toBeLessThanOrEqual(outer.x + outer.width);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
