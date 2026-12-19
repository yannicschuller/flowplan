import { test, expect, type Locator, type Page } from "@playwright/test";
import { animationsDone, nextFrame } from "./frame-signals";

// The block menu opens right of its handle, like Notion's, over the text
// column (it was left of it, #253); its flyouts open further right, beside
// their entry. A right-to-left block keeps it left of the handle. Its heading
// names the kind of block, the rows are a little closer with a mouse. Phones
// keep the bottom sheet.
const RESULTS = process.env.BLOCK_MENU_SHOTS || "test-results";

async function fixture(page: Page, title: string, html: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const host = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title });
  const read = async () => (await page.request.get(`/api/pages/${host.id}`)).json();
  const { htmlState } = await import("../../modules/document-model/document-server");
  await command({ action: "document.sync", pageId: host.id, generation: (await read()).generation, update: Buffer.from(htmlState(html)).toString("base64") });
  return host;
}
// A box once it stops moving (menus fade and slide in; the page may still
// settle after loading).
async function settled(locator: Locator) {
  await animationsDone(locator.page());
  let last = await locator.boundingBox();
  for (let i = 0; i < 40; i++) {
    await nextFrame(locator.page());
    const next = await locator.boundingBox();
    if (next && last && next.x === last.x && next.y === last.y && next.width === last.width && next.height === last.height) return next;
    last = next;
  }
  return last!;
}
const handle = (page: Page, label: string) => page.getByRole("button", { name: `Blockaktionen: ${label}`, exact: true });

test("the block menu opens right of the handle, its flyouts further right, with the kind of block as its heading", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Phones: the next test.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const host = await fixture(page, `Menü links ${Date.now()}`, '<p>Alpha</p><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Einkaufen</p></li></ul><p>Ende</p>');
  await page.goto(`/#page=${host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor.getByText("Ende", { exact: true })).toBeVisible({ timeout: 20_000 });

  await settled(editor.getByText("Alpha", { exact: true }));
  await editor.getByText("Alpha", { exact: true }).hover();
  const alpha = handle(page, "Absatz · Alpha");
  await alpha.click();
  const menu = page.getByRole("menu", { name: "Absatz · Alpha" });
  await expect(menu).toBeVisible();
  const h = (await settled(alpha));
  const m = (await settled(menu));
  // Its left edge beside the handle, over the text column, no wider than Notion's 265 px.
  expect(m.x).toBeGreaterThanOrEqual(h.x + h.width);
  expect(m.x - (h.x + h.width)).toBeLessThan(12);
  expect(m.width).toBeLessThanOrEqual(270);
  await expect(menu.locator(".block-menu-kind")).toHaveText("Absatz");
  // Desktop dropdowns have a 2rem minimum. A single line plus the
  // block menu's padding stays below a touch target.
  const duplicate = menu.getByRole("menuitem", { name: "Duplizieren" });
  const row = await settled(duplicate);
  const lineHeight = await duplicate.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
  expect(row.height).toBeCloseTo(Math.max(32, lineHeight + 6), 0);
  expect(row.height).toBeLessThan(44);
  // The short list: Notion's actions, the rest in "Mehr".
  const labels = await menu.getByRole("menuitem").allInnerTexts();
  ["Umwandeln in", "Farbe", "Link zum Block kopieren", "Duplizieren", "Verschieben", "Löschen"].forEach((label, index) => expect(labels[index]).toContain(label));
  expect(labels.at(-1)).toContain("Mehr");
  await expect(menu.getByRole("menuitem", { name: "Löschen" })).not.toHaveClass(/danger/);
  await expect(menu.locator(".block-menu-footer")).toHaveText(/1 Wort, 5 Zeichen/);
  const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  // The flyout opens beside the menu, on its right.
  const entry = menu.getByRole("menuitem", { name: "Umwandeln in …" });
  await entry.hover();
  const flyout = page.getByRole("menu", { name: "Umwandeln in …" });
  await expect(flyout).toBeVisible();
  let f = (await settled(flyout));
  expect(overlaps(f, m)).toBe(false);
  expect(f.x).toBeGreaterThanOrEqual(m.x + m.width - 6);
  expect(f.width).toBeLessThanOrEqual(222);
  // Notion's order: text, headings, page, the lists, toggle, code, quote, callout, equation.
  await expect(flyout.getByRole("menuitemradio").or(flyout.getByRole("menuitem")).nth(5)).toContainText("Seite");
  await flyout.screenshot({ path: `${RESULTS}/block-menu-right-1440.png` });
  // The pointer goes straight down into it and it stays open.
  await flyout.getByRole("menuitemradio", { name: /^Überschrift 1/ }).hover();
  await page.waitForTimeout(300);
  await expect(flyout).toBeVisible();
  // By keyboard: → opens it with the focus inside, ← goes back to the entry.
  await entry.focus();
  await page.keyboard.press("ArrowRight");
  await expect(flyout).toBeVisible();
  await expect(flyout.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("ArrowLeft");
  await expect(flyout).toHaveCount(0);
  await expect(entry).toBeFocused();
  // Escape: back from the flyout, then the menu closes.
  await page.keyboard.press("ArrowRight");
  await expect(flyout).toBeVisible();
  // Keyboard focus enters the flyout on the next animation frame.
  await expect(flyout.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(flyout).toHaveCount(0);
  await expect(entry).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);

  // A wide window without the sidebar: the same, beside the menu.
  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.getByTitle("Navigation schließen").click();
  await settled(editor.getByText("Alpha", { exact: true }));
  await editor.getByText("Alpha", { exact: true }).hover();
  await alpha.click();
  await expect(menu).toBeVisible();
  const h2 = (await settled(alpha));
  const m2 = (await settled(menu));
  expect(m2.x).toBeGreaterThanOrEqual(h2.x + h2.width);
  await menu.getByRole("menuitem", { name: "Umwandeln in …" }).hover();
  await expect(flyout).toBeVisible();
  f = (await settled(flyout));
  // (Placed 4 px from its entry: it may reach into the menu's padding.)
  expect(f.x, JSON.stringify({ f, m2, h2 })).toBeGreaterThanOrEqual(m2.x + m2.width - 6);
  await flyout.screenshot({ path: `${RESULTS}/block-menu-right.png` });
  // The search hides the heading; the entries still work.
  const search = menu.getByRole("searchbox", { name: "Aktionen und Blocktypen suchen" });
  await search.fill("dupl");
  await expect(flyout).toHaveCount(0);
  await expect(menu.locator(".block-menu-kind")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(editor.getByText("Alpha", { exact: true })).toHaveCount(2);
  // What the main level leaves out is found by the search, too.
  await editor.getByText("Alpha", { exact: true }).first().hover();
  await alpha.first().click();
  await search.fill("einrücken");
  await expect(menu.getByRole("menuitem", { name: /Einrücken/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  // A task: the menu is the task list's kind.
  await editor.getByText("Einkaufen", { exact: true }).hover();
  await handle(page, "Aufgabe · Einkaufen").click();
  await expect(page.getByRole("menu", { name: "Aufgabe · Einkaufen" }).locator(".block-menu-kind")).toHaveText("Aufgabenliste");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a right-to-left block keeps the menu left of its handle", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Phones: the bottom sheet.");
  const host = await fixture(page, `Menü rtl ${Date.now()}`, '<p dir="rtl">مرحبا بالعالم</p><p>Ende</p>');
  await page.goto(`/#page=${host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor.getByText("Ende", { exact: true })).toBeVisible({ timeout: 20_000 });
  await editor.locator("p[dir=rtl]").hover();
  const grip = page.locator(".document-block-handle.rtl");
  const near = (await settled(grip));
  await grip.click();
  const menu = page.getByRole("menu").first();
  await expect(menu).toBeVisible();
  const m = (await settled(menu));
  expect(m.x + m.width).toBeLessThanOrEqual(near.x + 1);
});

test("phones keep the bottom sheet for the block menu (#253)", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const host = await fixture(page, `Menü Telefon ${Date.now()}`, "<p>Alpha</p><p>Ende</p>");
  await page.goto(`/#page=${host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor.getByText("Ende", { exact: true })).toBeVisible({ timeout: 20_000 });
  await editor.getByText("Alpha", { exact: true }).tap();
  await handle(page, "Absatz · Alpha").tap();
  await expect(page.locator(".block-menu-sheet")).toBeVisible();
  await expect(page.locator(".block-menu-kind")).toHaveCount(0);
});
