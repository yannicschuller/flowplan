import { test, expect, type Page } from "@playwright/test";

// Writing on a phone (modules/shared/toolbar-layout.ts phoneToolbar, modules/screens/ui/
// editor.tsx): the bar shows only while one writes, starts with "+" (the
// blocks as a sheet) and holds what fits what one is doing; the rest is
// behind "Mehr", a sheet too.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "mobile", "The bar of a touch phone.");
});

async function open(page: Page, html: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  await command({ action: "profile.toolbarLayout", toolbarLayout: null });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Schreiben ${Date.now()}`, kind: "document" });
  const { htmlState } = await import("../../modules/document-model/document-server");
  const generation = (await (await page.request.get(`/api/pages/${doc.id}`)).json()).generation;
  await command({ action: "document.sync", pageId: doc.id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor).toHaveAttribute("contenteditable", "true", { timeout: 30_000 });
  return { editor, bar: page.getByRole("toolbar", { name: "Textformatierung" }) };
}
const names = (page: Page) =>
  page.locator(".editor-toolbar").evaluate((el) => [...el.children].map((c) => (c.getAttribute("aria-label") || c.getAttribute("title") || "").replace(/ \(.*\)$/, "")));

test("no bar while reading; it comes with the caret and leaves with it", async ({ page }) => {
  test.setTimeout(90_000);
  const { editor, bar } = await open(page, '<p>Einkauf</p><ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>Milch</p></li></ul>');
  await expect(bar).toHaveCount(0);
  // Ticking a task off is reading.
  await editor.locator("input[type=checkbox]").first().tap();
  await expect(editor.locator("li[data-checked=true]")).toHaveCount(1);
  await page.waitForTimeout(300);
  await expect(bar).toHaveCount(0);
  await editor.getByText("Einkauf", { exact: true }).tap();
  await expect(bar).toBeVisible();
  await bar.getByRole("button", { name: "Tastatur ausblenden" }).tap();
  await expect(bar).toHaveCount(0);
});

test("+ opens the blocks as a sheet, a block goes below the current one", async ({ page }) => {
  test.setTimeout(90_000);
  const { editor, bar } = await open(page, "<p>Einkauf</p>");
  await editor.getByText("Einkauf", { exact: true }).tap();
  await bar.getByRole("button", { name: "Block hinzufügen", exact: true }).tap();
  const sheet = page.getByRole("dialog", { name: "Block hinzufügen", exact: true });
  await expect(sheet).toHaveClass(/modal-sheet/);
  await expect(sheet.getByRole("heading", { name: "Block hinzufügen" })).toBeVisible();
  await expect(sheet.getByRole("combobox", { name: "Block suchen" })).not.toBeFocused();
  await sheet.getByRole("combobox", { name: "Block suchen" }).fill("trenn");
  await sheet.getByRole("option", { name: /^Trennlinie/ }).first().tap();
  await expect(sheet).toHaveCount(0);
  await expect(editor.locator("hr")).toHaveCount(1);
  await expect(editor.getByText("Einkauf", { exact: true })).toBeVisible();
  // Writing goes on: the caret is back in the text.
  await expect(editor).toBeFocused();
  await expect(bar).toBeVisible();
});

test("the bar fits what one is doing, the rest is behind Mehr", async ({ page }) => {
  test.setTimeout(90_000);
  const { editor, bar } = await open(page, "<p>Einkauf</p><ul><li><p>Milch</p></li><li><p>Brot</p></li></ul>");
  await editor.getByText("Brot", { exact: true }).tap();
  await expect.poll(() => names(page)).toEqual(["Block hinzufügen", "Liste: Aufzählung", "Ausrücken", "Einrücken", "Rückgängig", "Fett", "Mehr Formatierung", "Tastatur ausblenden"]);
  await bar.getByRole("button", { name: "Einrücken" }).tap();
  await expect(editor.locator("li li")).toHaveText("Brot");
  // Selected text: what formats it.
  await editor.getByText("Einkauf", { exact: true }).tap();
  await page.evaluate(() => {
    const text = document.querySelector(".ProseMirror p")!.firstChild!;
    getSelection()!.setBaseAndExtent(text, 0, text, 7);
  });
  await expect.poll(async () => (await names(page)).slice(0, 3)).toEqual(["Fett", "Kursiv", "Link"]);
  await bar.getByRole("button", { name: "Mehr Formatierung" }).tap();
  const more = page.getByRole("menu", { name: "Mehr Formatierung" });
  await expect(more).toHaveClass(/menu-sheet/);
  // Nothing is lost: styles, lists and alignment as rows, the rest by name.
  for (const name of ["Unterstrichen", "Durchgestrichen", "Inline-Code", "Hochgestellt", "Block nach oben", "Inline-Formel", "Wiederholen", "Inhaltsverzeichnis"]) await expect(more.getByText(name, { exact: true })).toHaveCount(1);
  await expect(more.getByRole("menuitemradio", { name: "Zentriert" })).toHaveCount(1);
  for (const item of await more.getByRole("menuitemcheckbox").all()) expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await more.getByRole("menuitemradio", { name: "Überschrift 2" }).tap();
  await expect(editor.locator("h2")).toHaveText("Einkauf");
  await expect(more).toHaveCount(0);
});
