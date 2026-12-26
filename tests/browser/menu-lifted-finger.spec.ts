import { z } from "zod";
import { expect, test } from "@playwright/test";

// Holding a page in the phone's tree opens its menu as a sheet under the
// finger. Lifting it chooses nothing – also while the sheet's parts that load
// on demand (menu-sheet-chrome) are missing, as offline.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test("lifting the finger of a long press chooses nothing in the menu, even without the sheet's own code", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "A long press on a phone.");
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return z.looseObject({ id: z.string().optional() }).parse(await response.json());
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Halten ${Date.now()}`, kind: "document" });
  await page.route("**/assets/menu-sheet-chrome-*.js", (route) => route.abort());
  await page.goto("/#home");
  await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen" }).click();

  const title = page.locator(`aside.sidebar [role="treeitem"][data-page-id="${id}"] .page-nav-title`);
  await title.scrollIntoViewIfNeeded();
  // The drawer slides in.
  let box = await title.boundingBox();
  await expect
    .poll(async () => {
      const before = box;
      box = await title.boundingBox();
      return !!before && !!box && before.x === box.x && before.y === box.y && box.x >= 0;
    })
    .toBe(true);
  const at = { x: box!.x + 20, y: box!.y + box!.height / 2 };
  const touch = await page.context().newCDPSession(page);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...at, id: 1 }] });
  const menu = page.getByRole("menu", { name: /^Aktionen für Halten/ });
  await expect(menu).toBeVisible();
  // An entry of the sheet lies under the finger that is still down.
  await expect.poll(() => page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest("[role=menuitem]"), at)).toBe(true);
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  // The browser's mouse events of the touch come after the lift.
  await page.waitForTimeout(500);
  await expect(menu).toBeVisible();

  // A new tap works.
  const saved = page.waitForRequest((request) => request.url().endsWith("/api/command") && (request.postData() ?? "").includes('"favorite"'));
  await menu.getByRole("menuitem", { name: "Zu Favoriten", exact: true }).tap();
  expect((await saved).postDataJSON()).toMatchObject({ pageId: id, value: true });
  await expect(menu).toHaveCount(0);
  await command({ action: "page.delete", pageId: id });
});
