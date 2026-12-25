import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";

// Phones in the app: the page draws under the status bar, the notch and the
// home indicator (viewport-fit=cover) and keeps out of them with
// --safe-top … --safe-left. Chromium has no such insets, so the test sets
// them like an iPhone has them.
const insets = (page: Page, css: string) =>
  page.addInitScript((text) => {
    const add = () => {
      const style = document.createElement("style");
      style.textContent = text;
      document.head.appendChild(style);
    };
    if (document.head) add();
    else document.addEventListener("DOMContentLoaded", add);
  }, css);

// A tap before the workspace has hydrated reaches no handler (as in
// database-drop.spec.ts): the drawer or the sidebar would stay as it was.
async function hydrated(page: Page) {
  await expect
    .poll(() => page.evaluate(() => window.__flowplanWorkspaceRenders ?? -1), { timeout: 20_000 })
    .toBeGreaterThan(0);
}

async function setup(page: Page) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Ränder ${Date.now()}` });
  const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Email bei Rechnung" } });
  return { db, row };
}
const box = (page: Page, selector: string) =>
  page.evaluate((s) => {
    const r = document.querySelector(s)!.getBoundingClientRect();
    return { top: r.top, left: r.left, right: innerWidth - r.right, bottom: innerHeight - r.bottom };
  }, selector);

test("dialogs stay clear of the status bar and home indicator; related pages fit", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Safe areas are a phone matter.");
  await insets(page, ":root{--safe-top:47px!important;--safe-bottom:34px!important}");
  const { db, row } = await setup(page);
  // A long related title must not widen the dialog. The record view gets its
  // related pages with the rest of its surroundings in one request
  // (GET /api/pages/:id/rows/:rowId/context, modules/databases/record-context.ts); the
  // part's own endpoint is the fallback.
  const related = {
    semantic: false,
    items: [{ pageId: db.id, title: "Bei automatischer Zuordnung der Rechnung eine Email an die Buchhaltung senden", pageTitle: "Teamspace", icon: "file", reasons: ["title"] }],
  };
  await page.route("**/api/related?*", (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(related) }));
  await page.route(`**/api/pages/${db.id}/rows/${row.id}/context`, async (route) => {
    const response = await route.fetch();
    const context = await response.json();
    await route.fulfill({ response, json: { ...context, related, failed: (context.failed || []).filter((part: string) => part !== "related") } });
  });
  await page.goto(`/#page=${db.id}&row=${row.id}`);
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  // Folded by default, with the count.
  const relatedToggle = entry.getByRole("button", { name: "Verwandte Seiten · 1" });
  await expect(relatedToggle).toHaveAttribute("aria-expanded", "false");
  await relatedToggle.click();
  await expect(entry.locator(".related-page")).toBeVisible();
  await page.waitForTimeout(400); // the dialog rises in
  const dialog = await box(page, ".modal");
  // On a phone the record fills the screen: its bar below the notch, its
  // content above the home indicator.
  expect(dialog.top).toBe(0);
  expect((await box(page, ".modal-heading > h2")).top).toBeGreaterThanOrEqual(47);
  expect(dialog.bottom).toBe(0);
  expect(await entry.evaluate((d) => parseFloat(getComputedStyle(d).paddingBottom))).toBeGreaterThanOrEqual(34 + 8);
  expect(await entry.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(1);
  const title = entry.locator(".related-title");
  // The title inherits .related-page's --text-md on a touch phone.
  await expect(title).toHaveCSS("font-size", "16px");
  expect(await title.evaluate((t) => t.scrollWidth > t.clientWidth)).toBe(true); // ends in "…"
  // An empty date opens its sheet, whose last button clears the home
  // indicator.
  const fields = z.array(z.looseObject({ type: z.string(), name: z.string() })).parse((await (await page.request.get(`/api/pages/${db.id}`)).json()).database.fields);
  const dateName = fields.find((f) => f.type === "date")!.name;
  await entry.getByRole("button", { name: `${dateName}: leer, ändern` }).first().click();
  const sheet = page.getByRole("dialog", { name: `${dateName} ändern` });
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(400); // the sheet rises in
  expect(await sheet.evaluate((d) => innerHeight - Math.round(d.getBoundingClientRect().bottom))).toBe(0);
  await sheet.getByRole("button", { name: "Fertig" }).scrollIntoViewIfNeeded();
  expect(await sheet.getByRole("button", { name: "Fertig" }).evaluate((b) => innerHeight - b.getBoundingClientRect().bottom)).toBeGreaterThanOrEqual(34);
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
});

test("in landscape nothing sits under the notch, also without the sidebar", async ({ browser }, info) => {
  test.skip(info.project.name !== "mobile", "Once is enough; the test sets its own viewport.");
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, locale: "de-DE" });
  const page = await context.newPage();
  await insets(page, ":root{--safe-left:47px!important;--safe-right:47px!important;--safe-bottom:21px!important}");
  const { db, row } = await setup(page);
  await page.goto(`/#page=${db.id}`);
  await hydrated(page);
  await page.locator(".sidebar-hide").click();
  await expect(page.locator(".app-shell.desktop-collapsed")).toBeVisible();
  expect((await box(page, ".topbar")).left).toBeGreaterThanOrEqual(47);
  expect((await box(page, ".main-scroll")).left).toBeGreaterThanOrEqual(47);
  await page.goto(`/#page=${db.id}&row=${row.id}`);
  await expect(page.getByRole("dialog", { name: "Eintrag", exact: true })).toBeVisible();
  await page.waitForTimeout(400);
  const dialog = await box(page, ".modal");
  expect(dialog.left).toBeGreaterThanOrEqual(47);
  expect(dialog.right).toBeGreaterThanOrEqual(47);
  expect(dialog.bottom).toBeGreaterThanOrEqual(21);
  await context.close();
});
