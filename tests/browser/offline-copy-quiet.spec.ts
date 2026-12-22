import { test, expect } from "@playwright/test";

// #1514: the offline copy updates without a word in the sidebar; only a copy
// that is old and could not be updated is said there, with the way to its
// settings.
test("the offline copy updates quietly, an old one that cannot be updated is said", async ({ page, context }, info) => {
  test.skip(info.project.name !== "desktop", "The same code in the phone's drawer.");
  test.setTimeout(300_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.goto("/#settings/devices");
  await page.getByRole("button", { name: "Auf diesem Gerät offline verfügbar machen" }).click();
  await expect(page.getByTestId("offline-sync")).toHaveText(/offline verfügbar\./, { timeout: 180_000 });
  const old = () =>
    page.evaluate(async () => {
      const settings = await caches.open("flowplan-settings");
      const marker = await (await settings.match("/__flowplan-offline"))!.json();
      marker.lastRefresh = marker.since = Date.now() - 12 * 24 * 60 * 60_000;
      await settings.put("/__flowplan-offline", new Response(JSON.stringify(marker), { headers: { "Content-Type": "application/json" } }));
    });
  const warning = page.locator(".sidebar .offline-copy-warning");

  // An update that takes its time: nothing in the sidebar or over it.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let asked = 0;
  await context.route("**/api/offline/changes**", async (route) => {
    asked++;
    await held;
    await route.fulfill({ status: 503, body: "" });
  });
  await old();
  await page.goto("/?quiet=1#home");
  await expect.poll(() => asked, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(2500);
  await expect(page.getByText("Offline-Kopie wird aktualisiert")).toHaveCount(0);
  await expect(warning).toHaveCount(0);

  // It fails, and the copy is 12 days old: said, and a click opens the settings.
  release();
  await expect(warning).toContainText("Offline-Kopie nicht aktuell");
  await expect(warning).toContainText("Offline-Kopie vom");
  await warning.getByRole("link").click();
  await expect(page).toHaveURL(/#settings\/devices\/offline$/);

  // The next update succeeds: gone.
  await context.unroute("**/api/offline/changes**");
  await page.goto("/?quiet=2#home");
  await expect(page.locator(".sidebar-bottom")).toBeVisible();
  await expect
    .poll(() => page.evaluate(async () => (await (await (await caches.open("flowplan-settings")).match("/__flowplan-offline"))!.json()).lastRefresh > Date.now() - 60 * 60_000), { timeout: 60_000 })
    .toBe(true);
  await expect(warning).toHaveCount(0);
});
