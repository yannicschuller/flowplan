import { test, expect, type Page } from "@playwright/test";

// #1980: a book or shelf of the library inside a page, as navigation. The
// "/" menu inserts it with the page's own book, the page being read is
// marked, the settings choose a shelf and cards, and what is stored holds
// no titles.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;

async function setup(page: Page, tag: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const shelf = `Regal ${tag}`;
  const spaceId = (await command({ action: "space.create", workspaceId: boot.workspace.id, name: shelf })).id as string;
  await command({ action: "space.update", spaceId, name: shelf, private: false, library: true });
  const create = async (title: string, parentId?: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId, title, kind: "document", ...(parentId ? { parentId } : {}) })).id as string;
  const book = await create(`Handbuch ${tag}`);
  const start = await create("Einstieg", book);
  const first = await create("Erste Woche", start);
  const more = await create("Vertiefung", book);
  const last = await create("Werkzeuge", more);
  const other = await create(`Reisen ${tag}`);
  return { command, create, shelf, spaceId, book, start, first, more, last, other };
}

test("a book in a page: inserted from the / menu, the open page marked, then a shelf as cards", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const mobile = info.project.name === "mobile";
  const f = await setup(page, `${info.project.name} ${Date.now()}`);
  const { htmlState } = await import("../../lib/document-server");
  const { generation } = await (await page.request.get(`/api/pages/${f.first}`)).json();
  await f.command({ action: "document.sync", pageId: f.first, generation, update: Buffer.from(htmlState("<p>eins</p><p>Text</p>")).toString("base64") });

  await page.goto(`/#page=${f.first}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true }).first();
  await expect(editor.locator("p").first()).toHaveText("eins", { timeout: LOAD });
  await editor.locator("p", { hasText: /^eins$/ }).click();
  await page.keyboard.press("End");
  for (let i = 0; i < 4; i++) await page.keyboard.press("Backspace");
  await page.keyboard.type("/regal");
  await expect(page.locator(".slash-menu [role=option]").first()).toContainText("Buch oder Regal");
  await page.keyboard.press("Enter");

  // The page's own book: its chapters, the page's one unfolded.
  const block = editor.locator(".page-list-library");
  await expect(block.locator(".library-chapter-link")).toHaveText(["Einstieg", "Vertiefung"], { timeout: LOAD });
  const here = block.locator('a[aria-current="page"]');
  await expect(here).toHaveText("Erste Woche");
  await expect(block.getByRole("link", { name: "Einstieg" })).toHaveAttribute("aria-current", "true");
  await expect(block.getByRole("link", { name: "Werkzeuge" })).toHaveCount(0);
  await block.getByRole("button", { name: "Vertiefung aufklappen" }).click();
  await expect(block.getByRole("link", { name: "Werkzeuge" })).toHaveAttribute("href", `#page=${f.last}`);
  if (mobile)
    for (const target of [here, block.getByRole("button", { name: "Vertiefung zuklappen" }), block.getByRole("link", { name: "Vertiefung" })])
      expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);

  // A page added elsewhere shows up without a reload.
  await f.create("Neu dabei", f.start);
  await expect(block.getByRole("link", { name: "Neu dabei" })).toBeVisible({ timeout: LOAD });

  // The settings are open after inserting: the whole shelf, as cards.
  await block.getByLabel("Zeigt").selectOption(`shelf:${f.spaceId}`);
  await expect(block.locator(".page-list-title")).toHaveText(f.shelf);
  await block.getByLabel("Darstellung").selectOption("covers");
  await expect(block.locator(".library-book")).toHaveCount(2);
  await expect(block.locator(`.library-book[href="#library/${f.spaceId}/${f.book}"]`)).toHaveAttribute("aria-current", "true");

  // Stored: which shelf and how, no titles.
  // Only an editor that knows the block gets the text (lib/document-format.ts).
  const { formatHeaders } = await import("../../lib/document-format");
  const stored = async () => (await (await page.request.get(`/api/pages/${f.first}`, { headers: formatHeaders })).json()).html as string;
  await expect.poll(stored, { timeout: 15_000 }).toMatch(new RegExp(`data-library-nav="[^"]*${f.spaceId}[^"]*covers`));
  expect(await stored()).not.toContain("Reisen");

  // A card opens the book.
  await block.locator(".library-book", { hasText: "Handbuch" }).click();
  await expect(page).toHaveURL(new RegExp(`#library/${f.spaceId}/${f.book}$`));
  expect(errors).toEqual([]);
});
