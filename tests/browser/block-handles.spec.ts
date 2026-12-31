import { test, expect, type Page } from "@playwright/test";
import { pageErrors } from "./engines";

// Fewer block handles (#138): with a mouse the ⠿ handle shows at the block
// under the pointer and a handle with keyboard focus (not the block with
// the caret, #255); on touch screens a faint one at every block (#1315), large
// enough to tap. Empty paragraphs have none unless they have the caret. "Always show
// block handles" (Settings › Appearance › Editor) brings back every handle.
async function fixture(page: Page, title: string, html = "<p>Alpha</p><p>Bravo</p><p></p><p>Charlie</p>") {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const host = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title });
  const read = async () => (await page.request.get(`/api/pages/${host.id}`)).json();
  const { htmlState } = await import("../../lib/document-server");
  await command({
    action: "document.sync",
    pageId: host.id,
    generation: (await read()).generation,
    update: Buffer.from(htmlState(html)).toString("base64"),
  });
  return { host, command };
}
const opacity = (page: Page, name: string) =>
  page.getByRole("button", { name: `Blockaktionen: ${name}`, exact: true }).evaluate((el) => Number(getComputedStyle(el).opacity));

test("block handles show at the hovered block and with keyboard focus – or always, by choice", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Touch: the next test.");
  const errors = pageErrors(page);
  const f = await fixture(page, `Handles ${Date.now()}`);
  await page.goto(`/#page=${f.host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const paragraph = (text: string) => editor.locator(":scope > p", { hasText: text });
  await expect(paragraph("Charlie")).toBeVisible({ timeout: 20_000 });
  const handles = page.locator(".document-block-handle");
  // No handle for the empty paragraph; the others are there but not shown.
  await expect(handles).toHaveCount(3);
  await page.mouse.move(5, 5);
  await expect.poll(() => opacity(page, "Absatz · Alpha")).toBe(0);
  // Hovering a block shows its handle.
  await paragraph("Bravo").hover();
  await expect(page.getByRole("button", { name: "Blockaktionen: Absatz · Bravo", exact: true })).toHaveClass(/hovered/);
  await expect.poll(() => opacity(page, "Absatz · Bravo")).toBeGreaterThan(0.3);
  await expect.poll(() => opacity(page, "Absatz · Alpha")).toBe(0);
  // The caret's block shows no handle once the mouse leaves (#255, like
  // Notion): with a mouse only the hovered block has one.
  await paragraph("Charlie").click();
  await page.mouse.move(5, 5);
  await expect(page.getByRole("button", { name: "Blockaktionen: Absatz · Charlie", exact: true })).toHaveClass(/active/);
  await expect.poll(() => opacity(page, "Absatz · Charlie")).toBe(0);
  await expect.poll(() => opacity(page, "Absatz · Bravo")).toBe(0);
  // The empty paragraph with the caret has its handle.
  await page.keyboard.press("ArrowUp");
  await expect(handles).toHaveCount(4);
  // Keyboard: a handle reached with (Shift+)Tab shows, with a ring, and Enter opens
  // its menu; dragging and the menu work as before.
  const alpha = page.getByRole("button", { name: "Blockaktionen: Absatz · Alpha", exact: true });
  await page.getByRole("button", { name: "Blockaktionen: Absatz · Bravo", exact: true }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(alpha).toBeFocused();
  await expect.poll(() => opacity(page, "Absatz · Alpha")).toBe(1);
  expect(await alpha.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
  await page.keyboard.press("Enter");
  // With a mouse, moving is in the "Verschieben" flyout (#238).
  await page.getByRole("menuitem", { name: "Verschieben", exact: true }).click();
  await page.getByRole("menuitem", { name: "Nach unten", exact: true }).click();
  await expect(editor.locator(":scope > p").filter({ hasText: /\S/ })).toHaveText(["Bravo", "Alpha", "Charlie"]);
  await page.screenshot({ path: "test-results/block-handles-desktop.png" });

  // "Always show block handles": every block, empty paragraphs too.
  await page.goto("/#settings/appearance/block-handles");
  const always = page.getByRole("switch", { name: "Griffe immer anzeigen", exact: true });
  await expect(always).toHaveAttribute("aria-checked", "false");
  await always.click();
  await expect(always).toHaveAttribute("aria-checked", "true");
  await page.goto(`/#page=${f.host.id}`);
  await expect(paragraph("Charlie")).toBeVisible({ timeout: 20_000 });
  await page.mouse.move(5, 5);
  await expect.poll(() => handles.count()).toBeGreaterThanOrEqual(4);
  await expect.poll(() => opacity(page, "Absatz · Charlie")).toBeCloseTo(0.25, 2);
  await page.evaluate(() => localStorage.removeItem("flowplan.block-handles-always"));
  // Reading mode: no handles at all.
  await page.getByRole("button", { name: "Lesemodus", exact: true }).click();
  await expect(handles).toHaveCount(0);
  await page.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  expect(errors).toEqual([]);
  await page.goto("/#home");
  await f.command({ action: "page.delete", pageId: f.host.id });
});

// #1315: on touch screens every block shows a faint handle (before only
// the block with the caret had one, so moving a block meant opening the
// keyboard first); the caret's stands out. A tap opens the menu without
// focusing the text; Up/Down there keep the sheet open.
test("on touch screens every block has a faint handle, at least 44 px to tap, without the keyboard", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Touch only.");
  const f = await fixture(page, `Handles touch ${Date.now()}`);
  await page.goto(`/#page=${f.host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor.locator(":scope > p", { hasText: "Charlie" })).toBeVisible({ timeout: 20_000 });
  const shown = () =>
    page.locator(".document-block-handle").evaluateAll((all) =>
      all.filter((el) => Number(getComputedStyle(el).opacity) > 0.05).map((el) => el.getAttribute("aria-label")),
    );
  // Faint at every block with text, before anything was tapped; the empty
  // paragraph has none.
  await expect.poll(shown).toEqual(["Blockaktionen: Absatz · Alpha", "Blockaktionen: Absatz · Bravo", "Blockaktionen: Absatz · Charlie"]);
  expect(await opacity(page, "Absatz · Alpha")).toBeLessThan(0.5);
  await editor.locator(":scope > p", { hasText: "Bravo" }).tap();
  await expect.poll(() => opacity(page, "Absatz · Bravo")).toBeGreaterThan(0.5);
  const bravo = page.getByRole("button", { name: "Blockaktionen: Absatz · Bravo", exact: true });
  const box = (await bravo.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  // The faint handles take taps too: a tap opens the menu, the text keeps
  // no focus (no keyboard).
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.getByRole("button", { name: "Blockaktionen: Absatz · Alpha", exact: true }).tap();
  await expect(page.getByRole("menuitem", { name: "Nach unten", exact: true })).toBeVisible();
  await expect(editor).not.toBeFocused();
  await page.getByRole("menuitem", { name: "Nach unten", exact: true }).tap();
  await expect(editor.locator(":scope > p").filter({ hasText: /\S/ })).toHaveText(["Bravo", "Alpha", "Charlie"]);
  await page.screenshot({ path: "test-results/block-handles-mobile.png" });
  await page.goto("/#home");
  await f.command({ action: "page.delete", pageId: f.host.id });
});

// #2038: the handle of columns lay under the one of the first block in them,
// all but 8 px of it, so a finger hardly got hold of the columns.
test("on touch screens columns have a handle of their own, not under their first block's", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Touch only.");
  const columns = (...parts: string[]) => `<div data-columns="true">${parts.map((html) => `<div data-column="true">${html}</div>`).join("")}</div>`;
  const inner = columns("<p>Innen</p>", "<p>Daneben</p>");
  const f = await fixture(page, `Handles columns ${Date.now()}`, `<p>Davor</p>${columns(`<p>Links</p>${inner}`, "<h2>Rechts</h2>")}<p>Danach</p>`);
  await page.goto(`/#page=${f.host.id}`);
  const handles = page.locator(".document-block-handle");
  await expect(page.getByRole("button", { name: /^Blockaktionen: Spalten/ })).toHaveCount(2, { timeout: 20_000 });
  // How much of each handle takes a tap, from top to bottom through its middle.
  const free = () =>
    handles.evaluateAll((all) =>
      all.map((handle) => {
        const box = handle.getBoundingClientRect();
        let px = 0;
        for (let y = Math.ceil(box.top); y < box.bottom; y++) if (handle.contains(document.elementFromPoint(box.left + box.width / 2, y))) px++;
        return { name: handle.getAttribute("aria-label"), enough: px >= 24 };
      }),
    );
  await expect.poll(async () => (await free()).filter((handle) => !handle.enough)).toEqual([]);
  // A tap on it chooses the columns, not the block in them.
  await page.getByRole("button", { name: /^Blockaktionen: Spalten/ }).first().tap();
  await expect(page.getByRole("menuitem", { name: "Nach unten", exact: true })).toBeVisible();
  await page.getByRole("menuitem", { name: "Nach unten", exact: true }).tap();
  await expect(page.getByLabel("Dokumentinhalt", { exact: true }).locator(":scope > :nth-child(2)")).toHaveText("Danach");
  await page.goto("/#home");
  await f.command({ action: "page.delete", pageId: f.host.id });
});

// The handle's dots sit on the middle of the block's first text line (#226):
// the ⠿ character sat about 3 px above it in every font. Measured: the dots
// drawn (their element) against the box the block's first character is
// drawn in, for every page font.
test("the handle's dots are centred on the first text line of paragraphs, headings and list items", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Same geometry on touch screens.");
  const f = await fixture(page, `Handles centred ${Date.now()}`);
  const { htmlState } = await import("../../lib/document-server");
  const read = async () => (await page.request.get(`/api/pages/${f.host.id}`)).json();
  await f.command({
    action: "document.sync",
    pageId: f.host.id,
    generation: (await read()).generation,
    update: Buffer.from(
      htmlState(
        '<p>Paragraph</p><h1>Heading one</h1><h2>Heading two</h2><h3>Heading three</h3><ul><li><p>List item</p></li></ul><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Task item</p></li></ul><blockquote><p>Quote</p></blockquote>',
      ),
    ).toString("base64"),
  });
  // Every handle shown, set before the app loads – not on the start page
  // first: an address changed after the start page's load event but before
  // the app has hydrated is put back by the router, and the page would
  // never open.
  await page.addInitScript(() => localStorage.setItem("flowplan.block-handles-always", "true"));
  for (const font of ["sans", "serif", "mono"]) {
    await f.command({ action: "page.update", pageId: f.host.id, patch: { font } });
    // Loaded at the page's address (first from about:blank, then the same
    // address again) and reloaded: the page with its new font.
    await page.goto(`/#page=${f.host.id}`);
    await page.reload();
    const editor = page.getByLabel("Dokumentinhalt", { exact: true });
    await expect(editor.locator(":scope > blockquote")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Blockaktionen: Zitat · Quote", exact: true })).toBeAttached();
    const texts = ["Paragraph", "Heading one", "Heading two", "Heading three", "List item", "Task item", "Quote"];
    const offsets = await page.evaluate((texts) =>
      [...document.querySelectorAll<HTMLElement>(".document-block-handle")].flatMap((handle) => {
        // The dots: one element masked with them, symmetric around its middle (#1416).
        const dots = handle.querySelector(".document-block-handle-dots")?.getBoundingClientRect();
        const dotsMiddle = dots?.height ? (dots.top + dots.bottom) / 2 : NaN;
        const label = handle.getAttribute("aria-label") || "";
        const text = label.split(" · ").pop()!;
        if (!texts.includes(text)) return [];
        const walker = document.createTreeWalker(document.querySelector(".ProseMirror")!, NodeFilter.SHOW_TEXT);
        let node: Node | null;
        while ((node = walker.nextNode()) && node.textContent !== text);
        const range = document.createRange();
        range.setStart(node!, 0);
        range.setEnd(node!, 1);
        const line = range.getBoundingClientRect();
        return [{ label, offset: Math.round((dotsMiddle - (line.top + line.bottom) / 2) * 100) / 100 }];
      }),
    texts);
    // The quote's first paragraph has none of its own (#278): the quote's
    // handle stands for it.
    expect(offsets).toHaveLength(texts.length);
    for (const { label, offset } of offsets) expect(Math.abs(offset), `${font}: ${label} (${offset} px)`).toBeLessThanOrEqual(1);
  }
  await page.evaluate(() => localStorage.removeItem("flowplan.block-handles-always"));
  await page.goto("/#home");
  await f.command({ action: "page.delete", pageId: f.host.id });
});
