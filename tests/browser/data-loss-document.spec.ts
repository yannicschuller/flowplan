import { expect, test, type Page } from "@playwright/test";
import { betweenTags, commandSaves, createPage, dataLossTests, goTo, questions, toBackground, withEditor, type Editor, type Server } from "./data-loss";

// What waits is sent again after 10 to 30 s, and a test waits for that more than once.
test.describe.configure({ timeout: 180_000 });

// A page's text (modules/screens/ui/editor.tsx). The shared table of disturbances:
// ./data-loss.ts.
const text = (page: Page) => page.getByLabel("Dokumentinhalt", { exact: true });

async function document(server: Server): Promise<Editor & { id: string; html: () => Promise<string> }> {
  const { id } = await createPage(server, "document", "Verlust Dokument");
  const read = async () => (await server.request.get(`/api/pages/${id}`)).json();
  const { htmlState } = await import("../../modules/document-model/document-server");
  await server.command({ action: "document.sync", pageId: id, generation: (await read()).generation, update: Buffer.from(htmlState("<p>Anfang.</p>")).toString("base64") });
  const html = async (): Promise<string> => (await read()).html;
  const badge = (page: Page) => page.locator(".topbar .save-status");
  const editor: Editor = {
    isSave: commandSaves("document.sync"),
    open: async (page) => {
      await goTo(page, `#page=${id}`);
      await expect(text(page)).toContainText("Anfang.", { timeout: 30_000 });
      await expect(badge(page)).toContainText("Gespeichert", { timeout: 30_000 });
    },
    type: async (page, typed) => {
      await text(page).click();
      await page.keyboard.press("ControlOrMeta+End");
      await page.keyboard.type(` ${typed}`);
    },
    shows: (page, typed) => expect(text(page)).toContainText(typed, { timeout: 20_000 }),
    waiting: (page) => expect(badge(page)).toContainText(/Offline gespeichert|Ungespeicherte Änderungen|Verbindung unterbrochen/, { timeout: 20_000 }),
    saved: (page) => expect(badge(page)).toHaveText("Gespeichert", { timeout: 40_000 }),
    arrived: (typed, timeout) => expect.poll(async () => (await html()).split(typed).length - 1, { timeout }).toBe(1),
    unsent: "kept",
    together: async (page, other) => {
      await Promise.all([editor.type(page, "Von der einen", "done"), editor.type(other, "Von der anderen", "done")]);
      // Letter by letter, both at the end: every letter is there.
      const letters = (value: string) => [...betweenTags(value).replace(/\s/g, "")].sort().join("");
      await expect.poll(async () => letters(await html()), { timeout: 30_000 }).toBe(letters("Anfang. Von der einen Von der anderen"));
      // The same for both; the other's cursor carries a name, which is no text.
      const seen = (tab: Page) =>
        text(tab).evaluate((el) => {
          const copy = el.ownerDocument.importNode(el, true);
          for (const cursor of copy.querySelectorAll(".collaborator-cursor")) cursor.remove();
          return (copy.textContent || "").replace(/[\u2060\u200b\ufeff]/g, "");
        });
      await expect(async () => expect(await seen(page)).toBe(await seen(other))).toPass({ timeout: 20_000 });
    },
    replaced: async (page, typed, back) => {
      const { snapshots } = await read();
      await server.command({ action: "snapshot.restore", pageId: id, snapshotId: snapshots.at(-1).id });
      await back();
      // In the new version, or a version of its own – and the person is told.
      await expect(page.getByText(/Nicht gesendete Änderungen (übernommen|als Version gesichert)/)).toBeVisible({ timeout: 60_000 });
      const now = await read();
      if (!now.html.includes(typed)) expect(now.snapshots.map((s: { title: string }) => s.title).join()).toContain("Nicht gesendete Änderungen von");
    },
  };
  await server.command({ action: "page.snapshot", pageId: id });
  return Object.assign(editor, { id, html });
}

for (const [title, run] of dataLossTests("Document", document)) test(title, run);

test("Document: the title typed just before the tab closes on a slow line", withEditor("desktop", document, async ({ page, context, editor, server }) => {
  const { id } = editor;
  questions(page);
  await editor.open(page);
  // The first request with the title is on its way for ever.
  let sent = 0;
  await context.route("**/api/command", async (route) => {
    if (!commandSaves("page.update")(route.request()) || sent++) return await route.fallback();
  });
  const title = page.locator("textarea.page-title");
  await title.fill("Ein neuer Titel");
  await expect.poll(() => sent).toBe(1);
  await page.reload();
  await expect.poll(async () => (await (await server.request.get(`/api/pages/${id}`)).json()).page.title, { timeout: 30_000 }).toBe("Ein neuer Titel");
}));

test("Document: the app goes to the background right after typing", withEditor("mobile", document, async ({ page, context, editor }) => {
  await editor.open(page);
  await editor.type(page, "Weggewischt", "open");
  await editor.shows(page, "Weggewischt");
  await toBackground(page);
  await editor.open(await context.newPage());
  await editor.arrived("Weggewischt", 60_000);
}));
