import { test, expect, type Page } from "@playwright/test";
import { samplePdf } from "../helpers/pdf";

// Blocks at the content's width (#1000): a PDF at full width shows its
// pages in the document with "1 von 3" and paging; "Anzeige" in the
// block menu brings back the small card (and back), or shows all pages one
// below the other (#2001). Page links show as cards over
// the full width, chosen with a right click on the link ("Als Karte" /
// "Als Chip"). Desktop and phone; the menus on desktop.
const SHOTS = process.env.BLOCK_DISPLAY_SCREENSHOTS;

async function setup(page: Page, title: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const create = async (name: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${name} ${Date.now()}`, kind: "document" })).id as string;
  const id = await create(title);
  const read = async () => ((await (await page.request.get(`/api/pages/${id}`)).json()).html as string) || "";
  const write = async (html: string) => {
    const { htmlState } = await import("../../lib/document-server");
    const generation = (await (await page.request.get(`/api/pages/${id}`)).json()).generation;
    await command({ action: "document.sync", workspaceId: boot.workspace.id, pageId: id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  };
  return { origin, id, create, read, write };
}
// Screenshots in the light and the dark theme (BLOCK_DISPLAY_SCREENSHOTS).
async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  const project = test.info().project.name;
  await page.screenshot({ path: `${SHOTS}/${name}-${project}-light.png` });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${name}-${project}-dark.png` });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
}
const dismissWelcome = async (page: Page) => {
  const welcome = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
  await welcome.waitFor({ timeout: 3000 }).then(() => page.keyboard.press("Escape"), () => {});
};

// The block menu's "Anzeige" of the PDF: `now` is chosen, then `next`.
async function display(page: Page, now: string, next: string) {
  await page.getByLabel("Dokumentinhalt", { exact: true }).locator(".pdf-block").hover({ position: { x: 20, y: 20 } });
  await page.getByRole("button", { name: /^Blockaktionen: Medium/ }).click();
  await page.getByRole("menuitem", { name: "Anzeige" }).click();
  await expect(page.getByRole("menuitemradio", { name: now })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: next }).click();
  await page.keyboard.press("Escape");
}

test("a PDF with all its pages: ten at first, the rest on request, drawn only near the screen", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  const desktop = info.project.name === "desktop";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { origin, id, read, write } = await setup(page, "Workshop");
  const uploaded = await page.request.post("/api/upload", {
    headers: { origin },
    multipart: { pageId: id, file: { name: "Flipcharts.pdf", mimeType: "application/pdf", buffer: samplePdf(Array.from({ length: 24 }, (_, i) => `Flipchart ${i + 1}`)) } },
  });
  const { url } = await uploaded.json();
  const block = (shown: string) => `<h2>Workshop</h2><div data-pdf="${url}" data-title="Flipcharts.pdf" data-display="${shown}" class="pdf-block"><a href="${url}">Flipcharts.pdf</a></div><p>Ende</p>`;
  await write(block(desktop ? "full" : "pages"));
  await page.goto(`/#page=${id}`);
  await dismissWelcome(page);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor.locator(".pdf-inline")).toBeVisible({ timeout: 20_000 });
  if (desktop) {
    await display(page, "Volle Breite", "Alle Seiten");
    await expect.poll(read, { timeout: 15_000 }).toContain('data-display="pages"');
  }
  const pages = editor.locator(".pdf-stack-page");
  const drawn = editor.locator(".pdf-stack-page[data-drawn]");
  await expect(pages).toHaveCount(10, { timeout: 15_000 });
  await expect(pages.first()).toHaveAttribute("data-drawn", "", { timeout: 15_000 });
  // One below the other at the block's width, each with its place at once.
  const [one, two, line] = [(await pages.nth(0).boundingBox())!, (await pages.nth(1).boundingBox())!, (await editor.locator("h2").boundingBox())!];
  expect(two.y).toBeGreaterThan(one.y + one.height);
  expect(one.width).toBeGreaterThan(line.width * 0.9);
  expect(Math.abs(one.height / one.width - 792 / 612)).toBeLessThan(0.02);
  await shots(page, "pdf-pages");
  await editor.getByRole("button", { name: "Alle 24 Seiten zeigen" }).click();
  await expect(pages).toHaveCount(24);
  await expect(editor.getByRole("button", { name: /^Alle \d+ Seiten zeigen$/ })).toHaveCount(0);
  // At the end: the last one is drawn, the first one released.
  await pages.nth(23).evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(pages.nth(23)).toHaveAttribute("data-drawn", "", { timeout: 15_000 });
  await expect(pages.nth(0)).not.toHaveAttribute("data-drawn");
  expect(await pages.nth(0).locator("canvas").evaluate((c: HTMLCanvasElement) => c.width)).toBe(0);
  expect(await drawn.count()).toBeLessThan(10);
  // A page opens the viewer there.
  await pages.nth(23).click();
  const viewer = page.getByRole("dialog", { name: "Flipcharts.pdf" });
  await expect(viewer.locator(".pdf-viewer-pages")).toHaveText("Seite 24 von 24", { timeout: 15_000 });
  // Scrolled by hand as well, though the last page cannot reach the top.
  const area = viewer.locator(".pdf-viewer-pages-area");
  await area.evaluate((el) => el.scrollTo({ top: 0 }));
  await expect(viewer.locator(".pdf-viewer-pages")).toHaveText("Seite 1 von 24");
  await area.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await expect(viewer.locator(".pdf-viewer-pages")).toHaveText("Seite 24 von 24");
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);

  // The published page shows the same, for someone who is not signed in.
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const made = await page.request.post("/api/command", { headers: { origin }, data: { action: "share.create", workspaceId: boot.workspace.id, pageId: id, role: "viewer", name: "Gäste" } });
  expect(made.ok(), await made.text()).toBe(true);
  const { token } = await made.json();
  const context = await browser.newContext();
  const guest = await context.newPage();
  await guest.goto(`${origin}/share/${token}`);
  await expect(guest.locator(".pdf-stack-page")).toHaveCount(10, { timeout: 20_000 });
  await expect(guest.locator(".pdf-stack-page").first()).toHaveAttribute("data-drawn", "", { timeout: 15_000 });
  await context.close();
  expect(errors).toEqual([]);
});

test("a PDF at full width: its pages with paging, compact and back", async ({ page }, info) => {
  test.setTimeout(120_000);
  const desktop = info.project.name === "desktop";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { origin, id, read, write } = await setup(page, "Pitch Deck");
  const uploaded = await page.request.post("/api/upload", {
    headers: { origin },
    multipart: { pageId: id, file: { name: "Praesentation.pdf", mimeType: "application/pdf", buffer: samplePdf(["Eins", "Zwei", "Drei"]) } },
  });
  const { url } = await uploaded.json();
  await write(`<h2>Pitch Deck</h2><div data-pdf="${url}" data-title="Praesentation.pdf" data-display="full" class="pdf-block"><a href="${url}">Praesentation.pdf</a></div><p>Ende</p>`);
  await page.goto(`/#page=${id}`);
  await dismissWelcome(page);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const inline = editor.locator(".pdf-inline");
  await expect(inline).toBeVisible({ timeout: 20_000 });
  await expect(inline).toContainText("Praesentation.pdf");
  await expect(inline.locator(".pdf-inline-size")).toHaveText(/\d+(,\d)?\s(B|KB)/, { timeout: 15_000 });
  await expect(inline.locator(".pdf-inline-count")).toHaveText("1 von 3", { timeout: 15_000 });
  await expect(inline).toHaveAttribute("data-state", "ready", { timeout: 15_000 });
  // At the content's width (within a few pixels of the paragraph's).
  const [block, text] = [(await inline.boundingBox())!, (await editor.locator("p", { hasText: "Ende" }).boundingBox())!];
  expect(Math.abs(block.width - text.width)).toBeLessThan(4);
  const previous = inline.getByRole("button", { name: "Vorherige Seite" });
  const next = inline.getByRole("button", { name: "Nächste Seite" });
  await expect(previous).toBeDisabled();
  await next.click();
  await expect(inline.locator(".pdf-inline-count")).toHaveText("2 von 3");
  // → on the buttons pages on too.
  await next.focus();
  await page.keyboard.press("ArrowRight");
  await expect(inline.locator(".pdf-inline-count")).toHaveText("3 von 3");
  await expect(next).toBeDisabled();
  await expect.poll(() => inline.locator("canvas").evaluate((c: HTMLCanvasElement) => c.width), { timeout: 15_000 }).toBeGreaterThan(200);
  // The heading above the block in view, the editor's focus away.
  await page.mouse.move(0, 0);
  await editor.locator("h2").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await shots(page, "pdf-inline");
  // The page opens the viewer at that page.
  await inline.getByRole("button", { name: "PDF „Praesentation.pdf“ öffnen" }).click();
  const viewer = page.getByRole("dialog", { name: "Praesentation.pdf" });
  await expect(viewer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  if (desktop) {
    // "Anzeige" in the block menu: "Kompakt" is the small card, stored
    // without display.
    await display(page, "Volle Breite", "Kompakt");
    await expect(editor.locator(".pdf-card")).toBeVisible();
    await expect(editor.locator(".pdf-inline")).toHaveCount(0);
    await expect.poll(read, { timeout: 15_000 }).not.toContain("data-display");
    await display(page, "Kompakt", "Volle Breite");
    await expect(editor.locator(".pdf-inline")).toBeVisible();
    await expect.poll(read, { timeout: 15_000 }).toContain('data-display="full"');
  }
  expect(errors).toEqual([]);
});

test("page links as cards: full width, one height, chosen with a right click", async ({ page }, info) => {
  test.setTimeout(90_000);
  const desktop = info.project.name === "desktop";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { id, create, read, write } = await setup(page, "Game Design Document");
  const chapters = [await create("1.0 General Info"), await create("2.0 Game Overview"), await create("3.0 Gameplay")];
  const link = (pageId: string, title: string, card: boolean) => `<p><a href="/#page=${pageId}" data-page-link=""${card ? ' data-display="card"' : ""}>${title}</a></p>`;
  await write(`<h2>Chapters</h2>${link(chapters[0], "1.0 General Info", true)}${link(chapters[1], "2.0 Game Overview", true)}${link(chapters[2], "3.0 Gameplay", false)}<p>Ende</p>`);
  await page.goto(`/#page=${id}`);
  await dismissWelcome(page);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const cards = editor.locator('a[data-page-link][data-display="card"]');
  await expect(cards).toHaveCount(2, { timeout: 20_000 });
  const text = (await editor.locator("p", { hasText: "Ende" }).boundingBox())!;
  const [a, b] = [(await cards.nth(0).boundingBox())!, (await cards.nth(1).boundingBox())!];
  // Full width, the same height, one below the other.
  expect(Math.abs(a.width - text.width)).toBeLessThan(4);
  expect(Math.abs(a.height - b.height)).toBeLessThan(1);
  expect(b.y).toBeGreaterThan(a.y + a.height);
  expect(b.y - (a.y + a.height)).toBeLessThan(16);
  const chip = editor.locator("a[data-page-link]", { hasText: "3.0 Gameplay" });
  expect((await chip.boundingBox())!.width).toBeLessThan(text.width / 2);
  if (desktop) {
    // A right click on the chip: "Als Karte" for that link only.
    await chip.click({ button: "right" });
    await page.getByRole("menuitemradio", { name: "Als Karte" }).click();
    await expect(chip).toHaveAttribute("data-display", "card");
    await expect.poll(read, { timeout: 15_000 }).toMatch(/data-display="card"[^]*data-display="card"[^]*data-display="card"/);
    expect(Math.abs((await chip.boundingBox())!.width - text.width)).toBeLessThan(4);
    // …and back to a chip.
    await cards.first().click({ button: "right" });
    const asChip = page.getByRole("menuitemradio", { name: "Als Chip" });
    await expect(page.getByRole("menuitemradio", { name: "Als Karte" })).toHaveAttribute("aria-checked", "true");
    await asChip.click();
    await expect(editor.locator('a[data-page-link][data-display="card"]')).toHaveCount(2);
  }
  await page.mouse.move(0, 0);
  await shots(page, "page-link-cards");
  if (desktop) {
    // A card still opens its page.
    await editor.locator("a[data-page-link]", { hasText: "3.0 Gameplay" }).click();
    await expect(page).toHaveURL(new RegExp(`page=${chapters[2]}`));
  }
  expect(errors).toEqual([]);
});
