import { test, expect, type Page } from "@playwright/test";

// The workspace menu at the top of the sidebar carries the account as well
// (#565): who is signed in, the workspaces, then the account's entries
// (design, about, what's new, legal) and signing out last, apart. The
// profile row at the bottom has no "⋯" menu of its own any more.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// Screenshots on request: WORKSPACE_MENU_SCREENSHOTS=<path prefix>.
const shots = process.env.WORKSPACE_MENU_SCREENSHOTS || "";

const sidebar = (page: Page) => page.locator("aside.sidebar");
async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
}
async function showSidebar(page: Page, phone: boolean) {
  if (!phone) return;
  await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen", exact: true }).click();
  await expect(page.locator(".nav-open .sidebar")).toBeVisible();
}
async function openMenu(page: Page) {
  await sidebar(page).locator(".workspace-switch").click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem").first()).toBeVisible();
  return menu;
}

test("the workspace menu shows the person, the workspaces and the account, signing out last", async ({ page }, info) => {
  const phone = info.project.name === "mobile";
  await signIn(page);
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const name = `Menü ${info.project.name} ${Date.now()}`;
  await command({ action: "workspace.create", name });
  await page.goto("/#home");
  await showSidebar(page, phone);

  // No account row below the tools any more (#570), no "⋯" either: who is
  // signed in is at the top of the workspace menu.
  // On phones there is no bar below the list at all (#629).
  if (phone) await expect(sidebar(page).locator(".sidebar-bottom")).toHaveCount(0);
  else await expect(sidebar(page).locator(".sidebar-bottom")).not.toContainText(boot.user.name);
  await expect(sidebar(page).getByRole("button", { name: "Kontomenü" })).toHaveCount(0);

  const menu = await openMenu(page);
  // The person on top: name and e-mail, not an entry of its own.
  const person = menu.locator(".workspace-menu-person");
  await expect(person).toContainText(boot.user.name);
  if (boot.user.email) await expect(person).toContainText(boot.user.email);
  await expect(person).not.toHaveAttribute("role", "menuitem");
  // The workspaces, then creating one.
  const texts = (await menu.getByRole("menuitem").allTextContents()).map((s) => s.trim());
  // (A workspace's entry starts with its letter tile.)
  const workspace = (n: string) => texts.findIndex((s) => s.endsWith(n));
  expect(workspace(boot.workspace.name)).toBeGreaterThanOrEqual(0);
  expect(workspace(name)).toBeGreaterThanOrEqual(0);
  const create = texts.indexOf("Arbeitsbereich erstellen");
  expect(create).toBeGreaterThan(workspace(name));
  // Creating one is an entry like the others right below the list, without
  // a line between.
  await expect(menu.locator(".workspace-menu-list + .dropdown-item")).toHaveText("Arbeitsbereich erstellen");
  // On phones a sheet with a title of its own.
  if (phone) await expect(page.locator(".menu-sheet > .modal-heading")).toContainText("Arbeitsbereich & Konto");
  // The account's entries in one group below (#1374): the person's
  // settings, the workspace's, "Was ist neu", the design; signing out last, in the danger
  // colour. "Über Flowplan" is in the help menu (#1704), on phones here in
  // one row with "Was ist neu" (an icon with its name as a tooltip).
  const account = menu.getByRole("group", { name: "Konto" });
  const entries = (await account.getByRole("menuitem").allTextContents()).map((s) => s.trim());
  expect(entries.slice(0, 2)).toEqual(["Einstellungen", "Arbeitsbereich-Einstellungen"]);
  expect(entries.slice(-3)).toEqual([phone ? "Über Flowplan" : "Arbeitsbereich-Einstellungen", "Was ist neu", "Dunkles Design"]);
  expect(texts.slice(create + 1, create + 1 + entries.length)).toEqual(entries);
  const row = account.locator(".workspace-menu-split").filter({ hasText: "Über Flowplan" });
  if (!phone) await expect(row).toHaveCount(0);
  else {
  await expect(row.getByRole("menuitem")).toHaveCount(2);
  await expect(row.getByRole("menuitem", { name: "Was ist neu" })).toHaveAttribute("title", "Was ist neu");
  // Measured once the phone's sheet has settled (it slides and resizes in).
  await expect
    .poll(async () => {
      const [about, news] = [await row.getByRole("menuitem").first().boundingBox(), await row.getByRole("menuitem").last().boundingBox()];
      return Math.abs((about?.y ?? 0) - (news?.y ?? 100));
    })
    .toBeLessThan(2);
  }
  expect(texts.at(-1)).toBe("Abmelden");
  await expect(account.getByRole("menuitem", { name: "Abmelden" })).toHaveCount(0);
  await expect(menu.getByRole("menuitem", { name: "Abmelden" })).toHaveClass(/workspace-menu-sign-out/);

  // A proper menu: arrow keys, End and typeahead move the focus.
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitem", { name: "Abmelden" })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(menu.getByRole("menuitem").nth(texts.length - 2)).toBeFocused();
  await page.keyboard.press("Home");
  // (Radix moves the focus a moment later; typing waits for it.)
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.type("Was");
  await expect(menu.getByRole("menuitem", { name: "Was ist neu" })).toBeFocused();

  // The design switches.
  await menu.getByRole("menuitem", { name: "Dunkles Design" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await showSidebar(page, phone && !(await page.locator(".app-shell.nav-open").count()));
  await (await openMenu(page)).getByRole("menuitem", { name: "Helles Design" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  // "Über Flowplan" leads to the settings' about page.
  await showSidebar(page, phone && !(await page.locator(".app-shell.nav-open").count()));
  if (phone) await (await openMenu(page)).getByRole("menuitem", { name: "Über Flowplan" }).click();
  else {
    await sidebar(page).locator(".sidebar-tools").getByRole("button", { name: "Hilfe & Feedback", exact: true }).click();
    await page.getByRole("menu", { name: "Hilfe" }).getByRole("menuitem", { name: "Über Flowplan" }).click();
  }
  await expect(page).toHaveURL(/#settings\/about$/);

  // "Arbeitsbereich-Einstellungen" leads to the workspace's settings (#1374).
  await showSidebar(page, phone && !(await page.locator(".app-shell.nav-open").count()));
  await (await openMenu(page)).getByRole("menuitem", { name: "Arbeitsbereich-Einstellungen" }).click();
  await expect(page).toHaveURL(/#settings\/workspace$/);

  // Switching the workspace works as before, and back.
  await showSidebar(page, phone && !(await page.locator(".app-shell.nav-open").count()));
  await (await openMenu(page)).getByRole("menuitem").filter({ hasText: name }).click();
  await expect(sidebar(page).locator(".workspace-switch")).toContainText(name);
  await showSidebar(page, phone && !(await page.locator(".app-shell.nav-open").count()));
  const back = await openMenu(page);
  await expect(back.locator(".workspace-menu-person")).toContainText(boot.user.name);
  await back.getByRole("menuitem").filter({ hasText: boot.workspace.name }).first().click();
  await expect(sidebar(page).locator(".workspace-switch")).toContainText(boot.workspace.name);
});

test("signing out from the workspace menu", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "One run covers the shared code path.");
  // A context of its own: signing out ends the shared demo session only here.
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await signIn(page);
    await page.goto(`${origin}/#home`);
    await (await openMenu(page)).getByRole("menuitem", { name: "Abmelden" }).click();
    await page.waitForURL((url) => url.hash === "");
    expect((await page.request.get(`${origin}/api/bootstrap`)).ok()).toBe(false);
  } finally {
    await context.close();
  }
});

// "App installieren" at the bottom of the sidebar (#1374): in the browser,
// closed for a visit with ×, gone after three closes or once switched off
// in Settings → Offline & Geräte; it leads to the apps there. (Switched off
// for the other specs, tests/browser/global-setup.ts; switched off again at
// the end.)
test("the install hint in the sidebar", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the sidebar's bottom, one run");
  await signIn(page);
  const hint = (step: string) => page.request.post("/api/command", { headers: { origin }, data: { action: "profile.installHint", installHint: step } });
  try {
    expect((await hint("show")).ok()).toBe(true);
    // Not beside "Erste Schritte", which has an entry for the app.
    const boot = await (await page.request.get("/api/bootstrap")).json();
    if (boot.gettingStarted && !boot.gettingStarted.hidden)
      await page.request.post("/api/command", { headers: { origin }, data: { action: "gettingStarted.hide", workspaceId: boot.workspace.id, hidden: true } });
    await page.goto("/#home");
    const card = sidebar(page).getByRole("complementary", { name: "App installieren" });
    await expect(card).toBeVisible();
    await card.getByRole("link", { name: /App installieren/ }).click();
    await expect(page).toHaveURL(/#settings\/devices\/apps$/);
    // The apps: computers first, then Android, then iPhone and iPad.
    const apps = page.locator("section#apps .setting-label");
    await expect(apps.nth(0)).toHaveText("Windows, macOS und Linux");
    await expect(apps.nth(1)).toHaveText("Android");
    await expect(apps.nth(2)).toHaveText("iPhone und iPad");
    // Three closes, each until the next visit; then it stays away.
    for (let i = 1; i <= 3; i++) {
      await page.goto("/#home");
      await page.reload();
      await expect(card).toBeVisible();
      await card.getByRole("button", { name: "Hinweis schließen" }).click();
      await expect(card).toHaveCount(0);
    }
    await page.reload();
    await expect(sidebar(page).locator(".sidebar-bottom")).toBeVisible();
    await expect(card).toHaveCount(0);
    // The settings' switch brings it back. A load of its own: an address
    // that only changes behind the # while the page still starts up is lost.
    await page.goto("about:blank");
    await page.goto("/#settings/devices/install-hint");
    const toggle = page.getByRole("switch", { name: "Hinweis „App installieren“ in der Seitenleiste" });
    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await page.goto("/#home");
    await page.reload();
    await expect(card).toBeVisible();
  } finally {
    await hint("never");
  }
});

// The open menu (desktop, light and dark) and the sidebar's bottom.
for (const scheme of ["light", "dark"] as const)
  test(`screenshots of the workspace menu, ${scheme}`, async ({ page }, info) => {
    test.skip(!shots || info.project.name !== "desktop", "screenshots on request, desktop layout");
    await page.emulateMedia({ colorScheme: scheme });
    await signIn(page);
    await page.goto("/#home");
    await expect(sidebar(page).locator(".sidebar-bottom")).toBeVisible();
    await page.waitForTimeout(600);
    // (The development server's indicator covers the sidebar's bottom.)
    await page.evaluate(() => document.querySelector("nextjs-portal")?.remove());
    await sidebar(page).locator(".sidebar-bottom").screenshot({ path: `${shots}-bottom-${scheme}.png` });
    await sidebar(page).locator(".workspace-switch").click();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${shots}-menu-${scheme}.png`, clip: { x: 0, y: 0, width: 560, height: 640 } });
  });
