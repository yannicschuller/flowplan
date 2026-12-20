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
  await expect(page.locator("html")).toHaveAttribute("data-ui-sidebar", "notion");
  await expect.poll(() => rootVar(page, "--bg")).toBe("#ffffff");
  await expect.poll(() => rootVar(page, "--blue")).toBe("#0069c4");
  await expect(clear).toHaveClass(/active/);

  // Rendered with the page: the variables and the switches are in the HTML.
  const html = await (await page.request.get("/")).text();
  expect(html).toContain("--bg:#ffffff");
  expect(html).toContain('data-ui-sidebar="notion"');

  // Back to the workspace's theme (Flowplan): nothing of the theme stays.
  await page.getByLabel("Dein Theme").selectOption("");
  await expect(page.locator("html")).not.toHaveAttribute("data-ui-sidebar", "notion");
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
  const doc = (await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: "Leer", kind: "document" })) as { id: string };
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.waitFor({ timeout: 30_000 });

  // An empty document offers "Loslegen mit"; the first letter hides it.
  const starters = page.getByRole("group", { name: "Loslegen mit" });
  await expect(starters).toBeVisible();
  await expect(starters.getByRole("button", { name: "Datenbank" })).toBeVisible();
  await editor.click();
  await page.keyboard.type("Hallo");
  await expect(starters).toBeHidden();

  if (!phone) {
    // The sidebar's head: no logo, no "Neue Seite" button; inbox and new
    // page as icons; Home and Meetings as tabs; the workspace menu in the foot.
    const sidebar = page.locator("aside.sidebar");
    await expect(sidebar.locator(".sidebar-top .brand")).toHaveCount(0);
    await expect(sidebar.locator(".sidebar-new")).toHaveCount(0);
    await expect(sidebar.locator(".sidebar-top-tools").getByRole("button", { name: "Neue Seite" })).toBeVisible();
    await expect(sidebar.locator(".sidebar-top-tools").getByRole("button", { name: /Posteingang/ })).toBeVisible();
    await expect(sidebar.locator(".main-nav-tabs").getByRole("button", { name: "Startseite" })).toBeVisible();
    await expect(sidebar.locator(".sidebar-footer-row .workspace-switch")).toBeVisible();
    await expect(sidebar.locator(":scope > .workspace-switch")).toHaveCount(0);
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

    // The formatting toolbar: on demand (the theme's default for someone who never chose).
    await expect(page.locator(".editor-toolbar")).toHaveCount(0);
  }

  // The type scale: page title 40 px / 700 on wide windows.
  if (!phone && (page.viewportSize()?.width ?? 0) > 1200) {
    const title = page.getByLabel("Seitentitel");
    await expect.poll(() => title.evaluate((el) => getComputedStyle(el).fontWeight)).toBe("700");
    await expect.poll(() => title.evaluate((el) => getComputedStyle(el).fontSize)).toBe("40px");
  }
});
