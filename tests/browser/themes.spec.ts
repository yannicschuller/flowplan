import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { test, expect, type Page } from "@playwright/test";

// Themes (docs/specs/themes.md): a person applies the built-in "Klar"
// (Notion style) under Darstellung → Themes – its colours come with the page
// itself (rendered on the server, no flash), its layout switches change the
// sidebar, the top bar, the property row and an empty page – and switches
// back to the workspace's (Flowplan's) look. A test server may sign every
// test in as the same person, so the test puts the default back.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command(page: Page, data: Record<string, unknown>) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}
const rootVar = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

test.afterEach(async ({ page }) => {
  const boot = await (await page.request.get("/api/bootstrap")).json().catch(() => null);
  if (boot?.workspace?.id) await page.request.post("/api/command", { headers: { origin }, data: { action: "theme.choose", workspaceId: boot.workspace.id, themeId: null } });
});

test("apply a theme in the settings, see it on the next page load, switch back", async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ colorScheme: "light" });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  await page.goto("/#settings/appearance/theme-gallery");
  const clear = page.locator('.theme-card[data-theme-id="clear"]');
  await clear.getByRole("button", { name: "Verwenden" }).click({ timeout: 30_000 });
  await expect(page.locator("html")).toHaveAttribute("data-ui-sidebar", "plain");
  await expect.poll(() => rootVar(page, "--bg")).toBe("#ffffff");
  await expect.poll(() => rootVar(page, "--blue")).toBe("#0069c4");
  await expect(clear).toHaveClass(/active/);

  // Printed (also from the dark mode) the page keeps the print palette.
  await page.emulateMedia({ media: "print", colorScheme: "dark" });
  await expect.poll(() => rootVar(page, "--text")).toMatch(/^#111(111)?$/);
  await page.emulateMedia({ media: "screen", colorScheme: "light" });

  // Rendered with the page: the variables and the switches are in the HTML.
  const html = await (await page.request.get("/")).text();
  expect(html).toContain("--bg:#ffffff");
  expect(html).toContain('data-ui-sidebar="plain"');

  // Back to the workspace's theme (Flowplan): nothing of the theme stays.
  await page.getByLabel("Dein Theme").selectOption("");
  await expect(page.locator("html")).not.toHaveAttribute("data-ui-sidebar", "plain");
  await expect.poll(() => rootVar(page, "--bg")).toBe("#fcfbf8");
  await expect(page.locator("style[data-ui-theme]")).toHaveCount(0);
});

test("the Notion-style switches take effect: sidebar, top bar, property row, empty page", async ({ page }, info) => {
  test.setTimeout(120_000);
  const phone = info.project.name === "mobile";
  await page.emulateMedia({ colorScheme: "light" });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  await command(page, { action: "theme.choose", workspaceId: boot.workspace.id, themeId: "clear" });
  // A title like no other spec's: "Verwandte Seiten" with similar ones would
  // take the room below the text.
  const title = randomUUID().slice(0, 8);
  const doc = (await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" })) as { id: string };
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.waitFor({ timeout: 30_000 });

  // An empty document offers "Loslegen mit"; the first letter hides it.
  const starters = page.getByRole("group", { name: "Loslegen mit" });
  await expect(starters).toBeVisible();
  await expect(starters.getByRole("button", { name: "Datenbank" })).toBeVisible();
  // At the page's bottom, the writing area reaches down to them (#1699).
  const area = (await editor.boundingBox())!;
  const startersBox = (await starters.boundingBox())!;
  expect(startersBox.y - (area.y + area.height)).toBeLessThan(48);
  expect(area.height).toBeGreaterThan(phone ? 200 : 300);
  // On phones clear of the formatting bar docked at the bottom edge.
  if (phone) {
    const bar = await page.locator(".editor-toolbar").boundingBox();
    if (bar) expect(startersBox.y + startersBox.height).toBeLessThanOrEqual(bar.y);
  }
  const scroller = page.locator(".main-scroll");
  expect(await scroller.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThan(phone ? 60 : 4);

  // No document list button, no "Unterseite hinzufügen", no default icon –
  // "Symbol hinzufügen" in its place, and a chosen icon shows (#1699).
  await expect(page.locator(".doclist-toggle")).toHaveCount(0);
  await expect(page.locator(".subpages").getByRole("button", { name: "Unterseite hinzufügen" })).toHaveCount(0);
  await expect(page.locator(".large-page-icon")).toHaveCount(0);
  await expect(page.locator(".breadcrumb-current svg")).toHaveCount(0);
  await expect(page.locator(".document-header").getByRole("button", { name: "Symbol hinzufügen" })).toBeAttached();
  // A click far below the first line writes.
  await page.mouse.click(area.x + area.width / 2, area.y + area.height - 12);
  await page.keyboard.type("Hallo");
  await expect(starters).toBeHidden();

  if (!phone) {
    // The sidebar's head: no logo, no "Neue Seite" button; inbox and new
    // page as icons; Home and Meetings as tabs, Home alone as a row like
    // the others (#1778); the workspace menu in the foot.
    const sidebar = page.locator("aside.sidebar");
    await expect(sidebar.locator(".sidebar-top .brand")).toHaveCount(0);
    await expect(sidebar.locator(".sidebar-new")).toHaveCount(0);
    await expect(sidebar.locator(".sidebar-top-tools").getByRole("button", { name: "Neue Seite" })).toBeVisible();
    await expect(sidebar.locator(".sidebar-top-tools").getByRole("button", { name: /Posteingang/ })).toBeVisible();
    const nav = sidebar.locator(".main-nav");
    const homeEntry = nav.getByRole("button", { name: "Startseite", exact: true });
    await expect(homeEntry).toBeVisible();
    if (await nav.getByRole("button", { name: "Meetings", exact: true }).count()) {
      await expect(nav.locator(".main-nav-tabs").getByRole("button")).toHaveCount(2);
    } else {
      await expect(nav.locator(".main-nav-tabs")).toHaveCount(0);
      const tasksBox = (await nav.getByRole("button", { name: /^Meine Aufgaben/ }).boundingBox())!;
      const homeBox = (await homeEntry.boundingBox())!;
      expect([homeBox.x, homeBox.width, homeBox.height]).toEqual([tasksBox.x, tasksBox.width, tasksBox.height]);
    }
    await expect(sidebar.locator(".sidebar-footer-row .workspace-switch")).toBeVisible();
    await expect(sidebar.locator(":scope > .workspace-switch")).toHaveCount(0);
    // The workspace's name takes the row's free width, the symbols stay at
    // the right (it was cut to its first letters).
    const name = sidebar.locator(".sidebar-footer-row .workspace-switch > span").nth(1);
    expect((await name.boundingBox())!.width).toBeGreaterThan(80);
    const rowBox = (await sidebar.locator(".sidebar-footer-row").boundingBox())!;
    const moreBox = (await sidebar.locator(".sidebar-footer-row > .sidebar-more").boundingBox())!;
    expect(rowBox.x + rowBox.width - (moreBox.x + moreBox.width)).toBeLessThan(4);
    // The quiet active row: bold.
    await expect.poll(() => sidebar.locator(".page-nav.selected .page-nav-title").first().evaluate((el) => getComputedStyle(el).fontWeight)).toBe("600");

    // The quiet top bar: "Bearbeitet …" and a copy-link button.
    await expect(page.locator(".topbar-edited")).toContainText("Bearbeitet");
    await expect(page.locator(".topbar").getByRole("button", { name: "Link kopieren" })).toBeVisible();

    // "+ Tag / + Eigenschaft" only while the page's head is hovered.
    const props = page.locator(".page-properties.empty");
    await expect.poll(() => props.evaluate((el) => getComputedStyle(el).opacity)).toBe("0");
    await page.locator(".document-header").hover();
    await expect.poll(() => props.evaluate((el) => getComputedStyle(el).opacity)).toBe("1");

    // (Its toolbar on demand is for people who never chose; the demo account
    // did, tests/browser/global-setup.ts. tests/toolbar-pref.test.ts has it.)
  }

  // The type scale: page title 40 px / 700 on wide windows.
  if (!phone && (page.viewportSize()?.width ?? 0) > 1200) {
    const title = page.getByRole("textbox", { name: "Seitentitel", exact: true });
    await expect.poll(() => title.evaluate((el) => getComputedStyle(el).fontWeight)).toBe("700");
    await expect.poll(() => title.evaluate((el) => getComputedStyle(el).fontSize)).toBe("40px");
  }

  // The start page's greeting in the system typeface, bold (#1699).
  await page.evaluate(() => {
    location.hash = "home";
  });
  const greeting = page.locator(".home-greeting h1");
  await greeting.waitFor({ timeout: 30_000 });
  expect(await greeting.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/system-ui/);
  expect(await greeting.evaluate((el) => getComputedStyle(el).fontWeight)).toBe("700");

  // The selected "Startseite" in the quiet grey too, not in the accent.
  if (!phone) {
    const home = page.locator("aside.sidebar .main-nav button.selected");
    await home.waitFor({ timeout: 30_000 });
    await expect.poll(() => home.evaluate((el) => getComputedStyle(el).color)).toBe("rgb(37, 37, 34)");
  }
});

test("the theme editor's preview shows a whole window scaled to its column", async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ colorScheme: "light" });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  await page.goto("/#settings/appearance/theme-gallery");
  await page.locator('.theme-card[data-theme-id="clear"]').getByRole("button", { name: "Klar duplizieren und bearbeiten" }).click({ timeout: 30_000 });
  const pane = page.locator(".theme-editor .theme-preview-pane").first();
  await pane.waitFor();
  // The chosen corners are told, not only shown (#2024).
  const corners = page.getByRole("group", { name: "Ecken" });
  await corners.getByRole("button", { name: "Rund", exact: true }).click();
  await expect(corners.getByRole("button", { pressed: true })).toHaveText(["Rund"]);
  // The window keeps its proportions (1024 × 640) and fills the pane's width.
  await expect
    .poll(async () => {
      const p = (await pane.boundingBox())!;
      const app = (await pane.locator(".theme-preview-app").boundingBox())!;
      return Math.abs(app.width - p.width) < 3 && Math.abs(app.height - p.height) < 3 && Math.abs(p.height / p.width - 0.625) < 0.01;
    })
    .toBe(true);
  // The open page's row is grey as in the app, not in the accent.
  await expect.poll(() => pane.locator(".theme-preview-row.selected").evaluate((el) => getComputedStyle(el).color)).toBe("rgb(37, 37, 34)");
  // The title sits on one line, as in the app.
  const title = pane.locator(".theme-preview-title");
  expect(await title.evaluate((el) => (el as HTMLElement).offsetHeight / parseFloat(getComputedStyle(el).fontSize))).toBeLessThan(1.5);
});

test("the quiet page tree: a row's arrow in place of its icon only while pointed at (#1704)", async ({ page }, info) => {
  const phone = info.project.name === "mobile";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  await command(page, { action: "theme.choose", workspaceId: boot.workspace.id, themeId: "clear" });
  const spaceId = (await command(page, { action: "space.create", workspaceId: boot.workspace.id, name: `Ruhig ${randomUUID().slice(0, 8)}` })).id as string;
  const create = async (title: string, parentId: string | null) => (await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId, parentId, title, kind: "document" })).id as string;
  // A section title to compare with (the section shows with a collection).
  await command(page, { action: "collection.create", workspaceId: boot.workspace.id, name: `Ruhig ${randomUUID().slice(0, 8)}`, query: "ruhig" });
  const parent = await create("Oben", null);
  await create("Unten", parent);
  await page.goto("/#home");
  if (phone) await page.locator("button.mobile-menu").first().click();
  const row = page.locator(`aside.sidebar .page-nav[data-tree-id="${parent}"]`);
  // The space: no folder, its name on the axis of "Sammlungen".
  const head = page.locator(`aside.sidebar [data-space-id="${spaceId}"] .space-toggle`);
  await expect(head.locator(".space-name")).toBeVisible({ timeout: 30_000 });
  await expect(head.locator(".space-icon")).toHaveCount(0);
  // Both in one go: a phone's drawer may still be sliding in.
  const apart = await head.locator(".space-name").evaluate((name) => {
    const label = document.querySelector("aside.sidebar .ui-section-header-text")!;
    return Math.abs(name.getBoundingClientRect().x - label.getBoundingClientRect().x);
  });
  expect(apart).toBeLessThan(2);
  const toggle = row.locator("button.tree-toggle");
  const icon = row.locator(".page-nav-title > :first-child");
  await expect(row).toBeVisible({ timeout: 30_000 });
  if (phone) {
    // Touch screens keep the arrow beside the icon.
    await expect(toggle).toHaveCSS("opacity", "1");
    await expect(icon).toHaveCSS("visibility", "visible");
  } else {
    await page.mouse.move(900, 400);
    await expect(toggle).toHaveCSS("opacity", "0");
    const [iconBox, toggleBox] = [(await icon.boundingBox())!, (await toggle.boundingBox())!];
    expect(Math.abs(iconBox.x + iconBox.width / 2 - (toggleBox.x + toggleBox.width / 2))).toBeLessThan(3);
    await row.hover();
    await expect(toggle).toHaveCSS("opacity", "1");
    await expect(icon).toHaveCSS("visibility", "hidden");
  }
  await toggle.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
});

// "Wie der Arbeitsbereich" (#1882): an own theme with the typeface the
// workspace uploaded, in the preview, in the app and in the page as the
// server renders it; the theme follows when the workspace changes its face.
test("an own theme keeps the workspace's uploaded typeface", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Braucht den Datenordner des Testservers.");
  test.setTimeout(120_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const workspaceId = boot.workspace.id as string;
  // The demo account may not upload: the face goes in as a row.
  const face = randomUUID();
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  db.prepare("INSERT INTO workspace_fonts(id,workspace_id,name,mime,format,variable,data,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)").run(face, workspaceId, "Hausschrift", "font/woff2", "woff2", 1, readFileSync(join("public", "fonts", "theme", "lora-latin-wght-normal.woff2")), boot.user.id, Date.now());
  let mine = "";
  try {
    await command(page, { action: "workspace.theme", workspaceId, theme: { fonts: { ui: `custom:${face}` } } });
    await page.goto("/#settings/appearance/theme-gallery");
    await page.locator('.theme-card[data-theme-id="clear"]').getByRole("button", { name: "Klar duplizieren und bearbeiten" }).click({ timeout: 30_000 });
    const editor = page.locator(".theme-editor");
    const paneFont = () => editor.locator(".theme-preview-pane").first().evaluate((el) => getComputedStyle(el).fontFamily);
    // The copy starts with Clear's system face, also while the app shows the uploaded one.
    await expect.poll(paneFont).toMatch(/^system-ui/);
    const ui = editor.locator("fieldset").filter({ has: page.locator("legend", { hasText: "Schriften" }) }).locator("select").first();
    await expect(ui.locator('option[value="workspace"]')).toHaveText("Wie der Arbeitsbereich (Hausschrift)");
    await ui.selectOption("workspace");
    await expect.poll(paneFont).toContain(`wsf-${face}`);
    // The long choice stays inside its box on a narrow phone.
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: size.height });
    await expect.poll(() => editor.locator(".theme-editor-controls").evaluate((el) => [...el.querySelectorAll("fieldset, select")].every((x) => x.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1))).toBe(true);
    await page.setViewportSize(size);
    await editor.getByRole("button", { name: "Speichern und anwenden" }).click();
    await expect(editor).toHaveCount(0);
    await expect.poll(() => rootVar(page, "--bg")).toMatch(/^#(ffffff|202020)$/);
    await expect.poll(() => rootVar(page, "--font-ui")).toContain(`wsf-${face}`);
    const now = await (await page.request.get("/api/bootstrap")).json();
    mine = now.uiTheme.id;
    expect(now.uiTheme.source).toBe("person");

    // Rendered with the page, and the browser loads the face.
    const html = await (await page.request.get("/")).text();
    expect(html).toContain(`/api/workspace-fonts/${face}`);
    await page.reload();
    await expect.poll(() => page.evaluate((name) => [...document.fonts].some((f) => f.family.includes(name) && f.status === "loaded"), `wsf-${face}`), { timeout: 30_000 }).toBe(true);

    // The workspace takes another face: the theme follows.
    await command(page, { action: "workspace.theme", workspaceId, theme: { fonts: { ui: "work-sans" } } });
    await page.reload();
    await expect.poll(() => rootVar(page, "--font-ui"), { timeout: 30_000 }).toContain("Work Sans");
  } finally {
    await page.request.post("/api/command", { headers: { origin }, data: { action: "theme.choose", workspaceId, themeId: null } });
    if (mine) await page.request.post("/api/command", { headers: { origin }, data: { action: "theme.delete", id: mine } });
    await page.request.post("/api/command", { headers: { origin }, data: { action: "workspace.theme", workspaceId, theme: null } });
    db.prepare("DELETE FROM workspace_fonts WHERE id=?").run(face);
    db.close();
  }
});
