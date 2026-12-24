import { expect, type CDPSession, type Locator, type Page } from "@playwright/test";

// The finger goes down through the DevTools protocol (Playwright has only
// tap()). One session per page, never detached: detaching a CDP session
// drops the page's network emulation in Chromium – after
// context.setOffline(true), navigator.onLine turned true again while every
// request still failed, so the app took itself for online (offline-journal
// spec on phones: the journal's "+" opened the new-page dialog instead of
// today's entry kept on the device).
const touchSessions = new WeakMap<Page, Promise<CDPSession>>();
function touchSession(page: Page) {
  let session = touchSessions.get(page);
  if (!session) {
    session = page.context().newCDPSession(page);
    touchSessions.set(page, session);
  }
  return session;
}

// The phone's compact drawer (#1082), and tablets (#1607): on them a page's drag
// handle and "+" in the tree show only once the page was held – the long
// press opens its menu (with "Unterseite hinzufügen" and "Verschieben"),
// and after the menu closes the handle and "+" of that row stay. Specs that
// drag by the handle or tap the "+" hold the row first.
export async function holdToShowHandles(page: Page, row: Locator) {
  // On a tablet (#1607) the sidebar is docked: no drawer to keep open.
  const drawer = (await page.locator(".app-shell.nav-open").count()) > 0;
  await expect(row.locator(".nav-drag")).toBeHidden();
  // The finger goes down at coordinates: the row has to be in sight (a long
  // tree – the demo account collects pages over a run – puts it below the
  // drawer's end) and still (the drawer may still be sliding in).
  const title = row.locator(".page-nav-title");
  await title.scrollIntoViewIfNeeded();
  let box = await title.boundingBox();
  await expect
    .poll(async () => {
      const before = box;
      box = await title.boundingBox();
      return !!before && !!box && before.x === box.x && before.y === box.y && box.x >= 0;
    })
    .toBe(true);
  const at = box!;
  const x = at.x + Math.min(40, at.width / 2),
    y = at.y + at.height / 2;
  const cdp = await touchSession(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 7 }] });
  await page.waitForTimeout(650);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  const menu = page.getByRole("menu", { name: /^Aktionen für/ });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Unterseite hinzufügen" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Verschieben" })).toBeVisible();
  // Escape closes the menu, not the drawer.
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  if (drawer) await expect(page.locator(".app-shell.nav-open")).toHaveCount(1);
  await expect(row.locator(".nav-drag")).toBeVisible();
  await expect(row.locator(".nav-add")).toBeVisible();
}
// The same, unless the row's handle already shows (held before).
export async function ensureHandles(page: Page, row: Locator) {
  if (await row.locator(".nav-drag").isVisible()) return;
  await holdToShowHandles(page, row);
}
