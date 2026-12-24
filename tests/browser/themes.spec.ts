import { z } from "zod";
import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";

// Themes (docs/specs/themes.md): a person applies the built-in "Lagune"
// under Darstellung → Themes – its colours come with the page itself
// (rendered on the server, no flash) while the sidebar and the top bar stay
// K-Note's – and switches back to the workspace's (K-Note's) look. A test
// server may sign every test in as the same person, so the test puts the
// default back.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
async function command(page: Page, data: Record<string, JsonValue | undefined>) {
  const r = await page.request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
}
const rootVar = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

test.afterEach(async ({ page }) => {
  const answer = await page.request.get("/api/bootstrap");
  if (!answer.ok()) return;
  const boot = await answer.json();
  await page.request.post("/api/command", { headers: { origin }, data: { action: "theme.choose", workspaceId: boot.workspace.id, themeId: null } });
});

test("apply a theme in the settings, see it on the next page load, switch back", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  await page.goto("/#settings/appearance/theme-gallery");
  const lagoon = page.locator('.theme-card[data-theme-id="lagoon"]');
  await lagoon.getByRole("button", { name: "Verwenden" }).click({ timeout: 30_000 });
  await expect.poll(() => rootVar(page, "--sidebar")).toBe("#f7f8fc");
  await expect.poll(() => rootVar(page, "--text")).toBe("#333333");
  await expect(page.locator("html")).toHaveAttribute("data-theme-bg-dark", "#1a202c");
  await expect(lagoon).toHaveClass(/active/);

  // Printed (also from the dark mode) the page keeps the print palette.
  await page.emulateMedia({ media: "print", colorScheme: "dark" });
  await expect.poll(() => rootVar(page, "--text")).toMatch(/^#111(111)?$/);
  await page.emulateMedia({ media: "screen", colorScheme: "light" });

  // Rendered with the page: the variables are in the HTML.
  const html = await (await page.request.get("/")).text();
  expect(html).toContain("--sidebar:#f7f8fc");

  // Back to the workspace's theme (K-Note): nothing of the theme stays.
  await page.getByLabel("Dein Theme").selectOption("");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme-bg-dark");
  await expect.poll(() => rootVar(page, "--sidebar")).toBe("#f8f8f7");
  await expect(page.locator("style[data-ui-theme]")).toHaveCount(0);
});

test("a theme changes sizes and the toolbar's default, not K-Note's layout", async ({ page }, info) => {
  const phone = info.project.name === "mobile";
  await page.emulateMedia({ colorScheme: "light" });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  await command(page, { action: "theme.choose", workspaceId: boot.workspace.id, themeId: "lagoon" });
  // A title like no other spec's: "Verwandte Seiten" with similar ones would
  // take the room below the text.
  const title = randomUUID().slice(0, 8);
  const doc = z.object({ id: z.string() }).parse(await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "document" }));
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.waitFor({ timeout: 30_000 });

  if (!phone) {
    // K-Note's own sidebar and top bar, whatever switches the theme brings.
    await expect(page.locator("aside.sidebar .sidebar-toolbar")).toBeVisible();
    await expect(page.locator(".topbar")).toBeVisible();
    // The formatting toolbar: on demand (the theme's default for someone who never chose).
    await expect(page.locator(".editor-toolbar")).toHaveCount(0);
  }
  // The theme's page title: 32 px / 600 on wide windows.
  if (!phone && (page.viewportSize()?.width ?? 0) > 1200) {
    const title = page.getByLabel("Seitentitel");
    await expect.poll(() => title.evaluate((el) => getComputedStyle(el).fontWeight)).toBe("600");
    await expect.poll(() => title.evaluate((el) => getComputedStyle(el).fontSize)).toBe("32px");
  }
});

test("the theme editor's preview shows a whole window scaled to its column", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  await page.goto("/#settings/appearance/theme-gallery");
  await page.locator('.theme-card[data-theme-id="clear"]').getByRole("button", { name: "Klar duplizieren und bearbeiten" }).click({ timeout: 30_000 });
  const pane = page.locator(".theme-editor .theme-preview-pane").first();
  await pane.waitFor();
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
  expect(await title.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).fontSize))).toBeLessThan(1.5);
});

test("the quiet page tree: a row's arrow in place of its icon only while pointed at (#1704)", async ({ page }, info) => {
  const phone = info.project.name === "mobile";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  await command(page, { action: "theme.choose", workspaceId: boot.workspace.id, themeId: "clear" });
  const spaceId = z.string().parse((await command(page, { action: "space.create", workspaceId: boot.workspace.id, name: `Ruhig ${randomUUID().slice(0, 8)}` })).id);
  const create = async (title: string, parentId: string | null) => z.string().parse((await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId, parentId, title, kind: "document" })).id);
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
