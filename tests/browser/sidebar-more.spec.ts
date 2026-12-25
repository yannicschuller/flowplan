import { test, expect, type Page, type Browser, type TestInfo } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// On phones the sidebar’s less used places sit behind “Mehr” beside the
// workspace switch at the foot of the drawer, and open as a list in a sheet (#185, #613,
// modules/app-shell/ui/sidebar-tools.tsx). The sheet holds the tools alone: the
// account's entries are in the workspace menu in the footer (#613), and phones
// have no "Tastenkürzel" (#620).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const PLACES = ["Vorlagen", "Medien", "Lernen", "Tags", "Graph", "Papierkorb", "Einstellungen", "Hilfe & Feedback"];
const PHONE_PLACES = PLACES.filter((name) => name !== "Hilfe & Feedback");

async function signIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
}
const sidebar = (page: Page) => page.locator("aside.sidebar");
const more = (page: Page) => sidebar(page).getByRole("button", { name: "Mehr", exact: true });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Mehr" });
async function openDrawer(page: Page) {
  await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen", exact: true }).click();
  await expect(page.locator(".nav-open .sidebar")).toBeVisible();
}

test("on phones the less used places open from Mehr as a labelled list", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile", "The drawer is the phone layout's.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  // A member: the demo account administers a development instance.
  const { context, page } = await sessionPage(browser, info, []);
  try {
  await page.goto(`${origin}/#home`);
  await openDrawer(page);

  // One button instead of the row of symbols.
  await expect(sidebar(page).locator(".sidebar-tools")).toBeHidden();
  await expect(more(page)).toBeVisible();
  await expect(more(page)).toHaveAttribute("aria-haspopup", "dialog");
  await expect(more(page)).toHaveAttribute("aria-expanded", "false");
  // Both footer buttons stay reachable when the page tree scrolls.
  await expect(sidebar(page).locator(".sidebar-bottom")).toHaveCount(0);
  await expect(sidebar(page).locator(".sidebar-account > .sidebar-more")).toHaveCount(1);
  await expect(sidebar(page).locator(".sidebar-scroll .sidebar-more")).toHaveCount(0);
  const [button, workspace] = await sidebar(page).evaluate((aside) =>
    [".sidebar-more", ".workspace-switch"].map((selector) => {
      const { x, y, width, height } = aside.querySelector(selector)!.getBoundingClientRect();
      return { x, y, width, height };
    }),
  );
  for (const entry of [button, workspace]) {
    expect(entry.width).toBeGreaterThanOrEqual(44);
    expect(entry.height).toBeGreaterThanOrEqual(44);
  }
  expect(workspace.x + workspace.width).toBeLessThanOrEqual(button.x + 1);
  expect(Math.abs(button.y + button.height / 2 - workspace.y - workspace.height / 2)).toBeLessThan(1);
  await sidebar(page).locator(".sidebar-scroll").evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect(more(page)).toBeInViewport();

  await more(page).tap();
  await expect(sheet(page)).toBeVisible();
  // (Behind the dialog the drawer is hidden from the accessibility tree.)
  await expect(sidebar(page).locator(".sidebar-more")).toHaveAttribute("aria-expanded", "true");
  // Every place with its name, in the order of the row – no keyboard
  // shortcuts on a phone (#620).
  const items = sheet(page).locator(".sidebar-more-list button");
  await expect(items).toHaveText(PHONE_PLACES);
  for (const name of PHONE_PLACES) {
    const box = await sheet(page).getByRole("button", { name, exact: true }).boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  // The tools alone: the account's entries are in the workspace menu.
  await expect(sheet(page).getByRole("group", { name: "Konto" })).toHaveCount(0);
  await expect(sheet(page).getByText("Abmelden")).toHaveCount(0);
  await expect(sheet(page).getByText("Dunkles Design")).toHaveCount(0);

  // Escape closes it, the focus goes back to "Mehr".
  await page.keyboard.press("Escape");
  await expect(sheet(page)).toBeHidden();
  await expect(more(page)).toBeFocused();
  await expect(more(page)).toHaveAttribute("aria-expanded", "false");

  // A place opens and the sheet and drawer close.
  await more(page).tap();
  await sheet(page).getByRole("button", { name: "Papierkorb", exact: true }).tap();
  await expect(page.getByRole("heading", { name: "Papierkorb", level: 1 })).toBeVisible();
  await expect(sheet(page)).toBeHidden();
  await expect(page.locator(".app-shell")).not.toHaveClass(/nav-open/);

  // The current screen is marked.
  await openDrawer(page);
  await more(page).tap();
  await expect(sheet(page).getByRole("button", { name: "Papierkorb", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(sheet(page).getByRole("button", { name: "Medien", exact: true })).not.toHaveAttribute("aria-current", "page");

  // Dialogs open from it as well.
  await sheet(page).getByRole("button", { name: "Vorlagen", exact: true }).tap();
  await expect(page.getByRole("dialog", { name: "Vorlagen", exact: true })).toBeVisible();
  await expect(sheet(page)).toBeHidden();

  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Vorlagen", exact: true })).toBeHidden();
  // (The drawer stays open behind a dialog.)
  await expect(page.locator(".nav-open .sidebar")).toBeVisible();

  // Account entries stay in the workspace menu, signing out last.
  await sidebar(page).locator(".workspace-switch").tap();
  const menu = page.getByRole("menu");
  const account = menu.getByRole("group", { name: "Konto" });
  await expect(account.getByRole("menuitem")).toHaveText(["Dunkles Design", "Über K-Note", "Was ist neu"]);
  await expect(menu.getByRole("menuitem").last()).toHaveText("Abmelden");
  for (const entry of await account.getByRole("menuitem").all()) await expect(entry).toBeInViewport();
  await account.getByRole("menuitem", { name: "Über K-Note" }).tap();
  await expect(page).toHaveURL(/#settings\/about$/);
  } finally {
    await context.close();
  }
});

test("wider windows keep Settings visible and open the other tools by keyboard", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The row is the wide layout's.");
  await signIn(page);
  await page.goto("/#home");
  const footer = sidebar(page).locator(".sidebar-account");
  const toggle = footer.locator(".sidebar-tools-toggle");
  const popup = sheet(page);
  const items = popup.locator("button[data-sidebar-tool]");
  await expect(footer.getByRole("button", { name: "Einstellungen", exact: true })).toBeVisible();
  // Help ("?") stays in the footer beside Settings.
  await expect(footer.getByRole("button", { name: "Hilfe & Feedback", exact: true })).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(popup).toBeHidden();
  await toggle.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(items.first()).toBeFocused();
  for (const name of PLACES.filter((place) => place !== "Einstellungen" && place !== "Hilfe & Feedback"))
    await expect(popup.getByRole("button", { name, exact: true })).toBeInViewport();
  await expect(popup.getByRole("button", { name: "Einstellungen", exact: true })).toHaveCount(0);
  await expect(popup.getByRole("button", { name: "Hilfe & Feedback", exact: true })).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("End");
  await expect(items.last()).toBeFocused();
  await page.keyboard.press("Home");
  await expect(items.first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(popup).toBeHidden();
  await expect(toggle).toBeFocused();
  await toggle.click();
  const media = popup.getByRole("button", { name: "Medien", exact: true });
  await media.click();
  await expect(popup).toBeHidden();
  await toggle.click();
  await expect(media).toHaveAttribute("aria-current", "page");
  await expect(media).toHaveClass(/selected/);
});

test("a narrow window with a mouse keeps Mehr below the list", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "A window with a mouse.");
  await signIn(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#home");
  await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen", exact: true }).click();
  await expect(page.locator(".nav-open .sidebar")).toBeVisible();
  await expect(sidebar(page).locator(".sidebar-account .sidebar-more")).toBeVisible();
  await expect(sidebar(page).locator(".sidebar-scroll .sidebar-more")).toHaveCount(0);
});

// A session with these groups, made directly in the test server's database.
async function sessionPage(browser: Browser, info: TestInfo, groups: string[]) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(
    uid,
    `more-${groups.length ? "admin" : "member"}:${uid}`,
    groups.length ? "More Admin" : "More Member",
    `${uid}@example.test`,
    Date.now(),
  );
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(
    createHash("sha256").update(token).digest("hex"),
    uid,
    JSON.stringify(groups),
    Date.now() + 300000,
  );
  db.close();
  const context = await browser.newContext(
    info.project.name === "mobile" ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {},
  );
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  return { context, page: await context.newPage() };
}

// #532: no Administration entry of its own – the instance is part of
// Einstellungen, whose list leads admins to it.
test("administrators find the instance in Einstellungen behind Mehr", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile", "The drawer is the phone layout's.");
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  const { context, page } = await sessionPage(browser, info, ["flowplan-admins"]);
  try {
    await page.goto(`${origin}/#home`);
    await openDrawer(page);
    await more(page).tap();
    await expect(sheet(page).locator(".sidebar-more-list button")).toHaveText(PHONE_PLACES);
    await sheet(page).getByRole("button", { name: "Einstellungen", exact: true }).tap();
    // The list of the settings holds the instance with its overview (#832).
    await expect(page.locator(".sv-side a[data-section='overview'][data-area='admin']")).toBeVisible({ timeout: 30_000 });
    await expect(sheet(page)).toBeHidden();
  } finally {
    await context.close();
  }
});
