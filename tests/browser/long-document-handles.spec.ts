import { test, expect, type Page } from "@playwright/test";

// A long document (#1415, #1416, #1418): handles only for the blocks within
// a screen of what shows (not one per block), drawn as one element each
// (not eight SVG circles); a keystroke measures the blocks it changed, not
// every block of the page; collapsed code blocks keep their fade until
// scrolled to their end.
async function fixture(page: Page, html: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const host = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: `Long ${Date.now()}` });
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

test("a long document has handles near the screen only, and typing measures only what changed", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same handles on touch screens.");
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const code = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n");
  let html = "";
  for (let section = 1; section <= 100; section++) {
    html += `<h2>Section ${section}</h2>`;
    for (let n = 1; n <= 12; n++) html += `<p>Paragraph ${section}.${n} with a few words of text to fill a line.</p>`;
    html += `<ul><li><p>Item ${section}.1</p></li><li><p>Item ${section}.2</p></li></ul>`;
    if (section % 25 === 0) html += `<pre><code>${code}</code></pre>`;
  }
  // 100 headings, 1,200 paragraphs, 200 list items, 4 collapsed code blocks.
  const f = await fixture(page, html);
  await page.goto(`/#page=${f.host.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor.locator(":scope > p", { hasText: "Paragraph 100.12" })).toBeAttached({ timeout: 60_000 });
  const handles = page.locator(".document-block-handle");
  await expect(page.getByRole("button", { name: "Blockaktionen: Absatz · Paragraph 1.1 with a few words of text to fill a line.", exact: true })).toBeAttached();
  // Not one per block: the blocks within a screen above and below.
  const count = await handles.count();
  expect(count).toBeGreaterThan(10);
  expect(count).toBeLessThan(300);
  // One element for the dots, no circles.
  expect(await page.locator(".block-handle-layer circle").count()).toBe(0);
  await expect(handles.first().locator(".document-block-handle-dots")).toHaveCount(1);

  // Scrolled to the end: the last blocks have their handles, the first not.
  await editor.locator(":scope > p", { hasText: "Paragraph 100.12" }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("button", { name: "Blockaktionen: Absatz · Paragraph 100.12 with a few words of text to fill a line.", exact: true })).toBeAttached();
  await expect(page.getByRole("button", { name: "Blockaktionen: Absatz · Paragraph 1.1 with a few words of text to fill a line.", exact: true })).toHaveCount(0);
  await expect.poll(() => handles.count()).toBeLessThan(300);

  // Typing: the handles stay with their blocks, and the first line of a
  // block is looked up for the changed block only – not for every block.
  const last = editor.locator(":scope > p", { hasText: "Paragraph 100.11" });
  await last.click();
  await page.keyboard.press("End");
  await page.evaluate(() => {
    const dom = document.querySelector(".tiptap") as HTMLElement & { editor: { view: { coordsAtPos: (...args: unknown[]) => unknown } } };
    const view = dom.editor.view;
    const original = view.coordsAtPos.bind(view);
    (window as unknown as { coords: number }).coords = 0;
    view.coordsAtPos = (...args: unknown[]) => {
      (window as unknown as { coords: number }).coords++;
      return original(...args);
    };
  });
  // Typing neither takes a handle out of the page nor puts one in: each time
  // the browser would work out the styles of the whole page again.
  await page.evaluate(() => {
    const w = window as unknown as { swapped: number };
    w.swapped = 0;
    const isHandle = (n: Node) => n instanceof HTMLElement && n.classList.contains("document-block-handle");
    new MutationObserver((records) => {
      for (const r of records) w.swapped += [...r.addedNodes, ...r.removedNodes].filter(isHandle).length;
    }).observe(document.querySelector(".block-handle-layer")!, { childList: true, subtree: true });
  });
  await page.keyboard.type(" typed", { delay: 40 });
  await expect(last).toContainText("fill a line. typed");
  // The handle follows its block's new text (its label is read after the pause).
  const typed = page.getByRole("button", { name: "Blockaktionen: Absatz · Paragraph 100.11 with a few words of text to fill a line. typed", exact: true });
  await expect(typed).toBeAttached();
  expect(await page.evaluate(() => (window as unknown as { swapped: number }).swapped)).toBe(0);
  const coords = await page.evaluate(() => (window as unknown as { coords: number }).coords);
  expect(coords).toBeLessThan(40);
  // Its handle sits on its line.
  const [handleBox, lineBox] = [await typed.boundingBox(), await last.boundingBox()];
  expect(Math.abs(handleBox!.y + handleBox!.height / 2 - (lineBox!.y + 12))).toBeLessThan(8);

  // A collapsed code block keeps its fade until it is scrolled to its end.
  const block = page.locator(".code-block-view[data-collapsed='true']").last();
  await block.scrollIntoViewIfNeeded();
  await expect(block.locator(".code-block-fade")).toHaveCount(1);
  await block.locator("pre").evaluate((pre) => (pre.scrollTop = pre.scrollHeight));
  await expect(block.locator(".code-block-fade")).toHaveCount(0);

  expect(errors).toEqual([]);
  await page.goto("/#home");
  await f.command({ action: "page.delete", pageId: f.host.id });
});
