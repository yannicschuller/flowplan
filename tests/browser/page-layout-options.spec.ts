import type { Editor } from "@tiptap/core";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { z } from "zod";
import { createdResult } from "../helpers/created-result";

// Page layout per person (luizof's #1282, #1283, #1284):
// - "Unterseiten-Liste" (#1283): by default the list below a page leaves
//   out the sub-pages its text already links or mentions; "Immer zeigen"
//   lists all, "Ausblenden" none. The page tree keeps them all.
// - "Seitenkommentare: über dem Text" (#1282): the page's comments below its
//   properties, above the text, instead of the panel on the right; the
//   speech bubble brings them into view; with many, one line to expand.
//   Only the page's own comments (#1332): a text comment stays beside its
//   passage; all threads and filters on request; the compact composer
//   (one line, Enter sends, Shift+Enter a new line, formatting on request);
//   on a page without comments "Kommentar hinzufügen" in the header. With
//   the margin no "Textkommentare (n)" below the document; the speech
//   bubble opens every discussion with the filters.
// - "Textkommentare (n)" (#1284) only with open text comments
//   (tests/browser/inline-comments.spec.ts covers the button itself).

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
type TiptapChain = { focus: (position: "end") => TiptapChain; insertContent: (html: string) => TiptapChain; run: () => boolean };
type Tiptap = { chain: () => TiptapChain };
async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const create = async (title: string, parentId?: string) =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId, kind: "document", title })).id;
  // Imported here, not at the top: see playwright.config.ts.
  const { htmlState } = await import("../../modules/document-model/document-server");
  const write = async (pageId: string, html: string) => {
    const { generation } = await (await page.request.get(`/api/pages/${pageId}`)).json();
    await command({ action: "document.sync", pageId, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  };
  return { boot, command, create, write };
}
async function open(page: Page, pageId: string) {
  await page.goto("about:blank");
  await page.goto(`/#page=${pageId}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 30_000 });
}
// The demo account is shared by every spec on the same server: put both
// choices back, also after a failure, or the specs after this one find the
// sub-page list hidden (tests/browser/record-sub-pages.spec.ts) or the
// comments above the text.
test.afterEach(async ({ page }) => {
  for (const data of [
    { action: "profile.subpageList", subpageList: "unlinked" },
    { action: "profile.pageComments", pageComments: "side" },
    { action: "profile.commentMargin", commentMargin: true },
  ])
    await page.request.post("/api/command", { headers: { origin }, data });
});
// Whether `first` ends above where `second` starts.
async function above(first: Locator, second: Locator) {
  const [a, b] = [await first.boundingBox(), await second.boundingBox()];
  return !!a && !!b && a.y + a.height <= b.y + 1;
}

test("the sub-page list leaves out linked sub-pages by default; always show and hide (#1283)", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, create, write } = await setup(page);
  const tag = `${info.project.name}${Date.now()}`;
  const parent = await create(`Handbuch ${tag}`);
  const linked = await create(`Einarbeitung ${tag}`, parent);
  const mentioned = await create(`Reisen ${tag}`, parent);
  const unlinked = await create(`Ausstattung ${tag}`, parent);
  await write(parent, `<p>Start: <a href="#page=${linked}">Einarbeitung</a>.</p><p>Vor der Reise: <a href="#page=${mentioned}" data-page-link="">Reisen ${tag}</a></p>`);
  const list = page.locator(".subpages");
  const entries = list.locator("button:not(.text-button)");

  // The default: only the sub-page the text does not link.
  await open(page, parent);
  await expect(entries).toHaveText([new RegExp(`Ausstattung ${tag}`)]);
  await expect(list.getByRole("button", { name: "Unterseite hinzufügen" })).toBeVisible();
  // A link typed into the text takes the last one out at once.
  await page.getByLabel("Dokumentinhalt", { exact: true }).evaluate((el, id) => {
    const { editor }: Element & { editor?: Tiptap } = el;
    if (!editor) throw new Error("Missing ProseMirror editor");
    editor.chain().focus("end").insertContent(`<p><a href="#page=${id}">Ausstattung</a></p>`).run();
  }, unlinked);
  await expect(entries).toHaveCount(0, { timeout: 10_000 });

  // "Immer zeigen": all three.
  await command({ action: "profile.subpageList", subpageList: "all" });
  await open(page, parent);
  await expect(entries).toHaveCount(3);
  // "Ausblenden": none, adding stays.
  await command({ action: "profile.subpageList", subpageList: "hide" });
  await open(page, parent);
  await expect(list.getByRole("button", { name: "Unterseite hinzufügen" })).toBeVisible();
  await expect(entries).toHaveCount(0);
  await page.screenshot({ path: `test-results/page-layout-options/subpages-${info.project.name}.png` });
  expect(errors).toEqual([]);
});

test("page comments above the text: below the properties, the speech bubble brings them into view, many fold (#1282)", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, create, write } = await setup(page);
  const tag = `${info.project.name}${Date.now()}`;
  const doc = await create(`Startplan ${tag}`);
  await write(doc, Array.from({ length: 30 }, (_, i) => `<p>Absatz ${i + 1} des Plans.</p>`).join(""));
  await command({ action: "comment.create", pageId: doc, body: "Können wir eine Woche früher starten?" });
  await command({ action: "profile.pageComments", pageComments: "above" });

  await open(page, doc);
  const section = page.getByRole("region", { name: "Kommentare", exact: true });
  await expect(section).toContainText("Können wir eine Woche früher starten?");
  expect(await above(section, page.getByLabel("Dokumentinhalt", { exact: true }))).toBe(true);
  await expect(page.locator(".comments-panel")).toHaveCount(0);
  // Writing a comment right there. Typing into the plain field loads the
  // formatted composer with the text (#450, modules/comments/ui/page-comment-field.tsx);
  // keys typed right after a click went nowhere while the composer was
  // still loading (phones).
  await section.getByRole("textbox", { name: "Kommentar", exact: true }).fill("Ja, die Beta läuft schon.");
  const composer = section.locator(".comment-input");
  await expect(composer).toBeFocused();
  await expect(composer).toHaveText("Ja, die Beta läuft schon.");
  // The compact composer (#1332): no toolbar until "Formatierung", then one.
  await expect(section.getByRole("toolbar")).toHaveCount(0);
  await section.getByRole("button", { name: "Formatierung", exact: true }).click();
  await expect(section.getByRole("toolbar")).toHaveCount(1);
  await expect(page.locator(".page-comments-inline .comment-format-tools")).toBeVisible();
  await section.getByRole("button", { name: "Formatierung", exact: true }).click();
  await expect(section.getByRole("toolbar")).toHaveCount(0);
  await section.getByRole("button", { name: "Kommentieren", exact: true }).click();
  await expect(section.locator(".comment").filter({ hasText: "Ja, die Beta läuft schon." })).toHaveCount(1);
  await expect(composer).toHaveText("");
  // Enter sends, Shift+Enter makes a new line.
  await composer.click();
  await page.keyboard.type("Erste Zeile");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("zweite Zeile");
  const sent = section.locator(".comment").filter({ hasText: "Erste Zeile" });
  await expect(sent).toHaveCount(0);
  await expect(composer.locator("br:not(.ProseMirror-trailingBreak)")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(sent).toHaveCount(1);
  await expect(sent).toContainText("zweite Zeile");
  await expect(composer).toHaveText("");
  await expect.poll(async () => (await sent.innerText()).includes("Erste Zeile\nzweite Zeile")).toBe(true);
  await page.screenshot({ path: `test-results/page-layout-options/comments-above-${info.project.name}.png` });

  // Many open comments: one line, opened by a click or the speech bubble.
  for (let i = 0; i < 2; i++) await command({ action: "comment.create", pageId: doc, body: `Punkt ${i + 1}` });
  await open(page, doc);
  const line = section.getByRole("button", { name: /5 Kommentare/ });
  await expect(line).toHaveAttribute("aria-expanded", "false");
  // On phones too: with open comments the speech bubble is in the header.
  await page.locator(".comments-button").click();
  await expect(section.getByRole("button", { name: /^Kommentare(?! filtern)/ })).toHaveAttribute("aria-expanded", "true");
  await expect(section).toBeInViewport();
  await expect(page.locator(".comments-panel")).toHaveCount(0);

  // Back on the right: the panel again, nothing above the text.
  await command({ action: "profile.pageComments", pageComments: "side" });
  await open(page, doc);
  await expect(page.locator(".page-comments-inline")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("both choices in Settings → Appearance & language (#1282, #1283)", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The settings rows are the same on phones.");
  await setup(page);
  const read = async () => z.object({ subpageList: z.string(), pageComments: z.string() }).parse(await (await page.request.get("/api/bootstrap")).json());
  expect(await read()).toMatchObject({ subpageList: "unlinked", pageComments: "side" });
  await page.goto("/#settings/appearance/subpage-list");
  const list = page.getByRole("radiogroup", { name: "Unterseiten-Liste" });
  await expect(list.getByRole("radio", { name: "Nur nicht verlinkte" })).toBeChecked({ timeout: 30_000 });
  await list.getByText("Immer zeigen").click();
  await expect.poll(async () => (await read()).subpageList).toBe("all");
  await page.goto("about:blank");
  await page.goto("/#settings/appearance/page-comments");
  const place = page.getByRole("radiogroup", { name: "Seitenkommentare" });
  await expect(place.getByRole("radio", { name: "Rechts" })).toBeChecked({ timeout: 30_000 });
  await place.getByText("Über dem Text").click();
  await expect.poll(async () => (await read()).pageComments).toBe("above");
  await page.screenshot({ path: `test-results/page-layout-options/settings-${info.project.name}.png` });
});

test("above the text: the header's „Kommentar hinzufügen“, a text comment stays in the margin, all threads on request (#1332)", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, create, write } = await setup(page);
  const tag = `${info.project.name}${Date.now()}`;
  const doc = await create(`Leer ${tag}`);
  await write(doc, "<p>Die Lieferung kommt am Dienstag.</p><p>Danach geht es los.</p>");
  await command({ action: "profile.pageComments", pageComments: "above" });
  await command({ action: "profile.commentMargin", commentMargin: true });
  await open(page, doc);

  // No comments: nothing above the text, the action is in the header – on
  // hover (desktop), always on phones.
  await expect(page.locator(".page-comments-inline")).toHaveCount(0);
  const header = page.locator(".document-header");
  const add = header.getByRole("button", { name: "Kommentar hinzufügen", exact: true });
  await expect(add).toHaveCount(1);
  const opacity = () => header.locator(".header-actions").evaluate((el) => getComputedStyle(el).opacity);
  if (info.project.name === "mobile") await expect.poll(opacity).toBe("1");
  else {
    await page.mouse.move(0, 0);
    await expect.poll(opacity).toBe("0");
    await header.hover();
    await expect.poll(opacity).toBe("1");
  }
  await page.screenshot({ path: `test-results/page-layout-options/add-comment-${info.project.name}.png` });
  // One click: the cursor is in the field, no filters, no empty state.
  await add.click();
  const section = page.getByRole("region", { name: "Kommentare", exact: true });
  const composer = section.locator(".comment-input");
  await expect(composer).toBeFocused();
  await expect(section.getByRole("button", { name: "Kommentare filtern" })).toHaveCount(0);
  await expect(section.locator(":is(.empty-state, .ui-empty-state)")).toHaveCount(0);
  await page.keyboard.type("Wer holt die Lieferung ab?");
  await page.screenshot({ path: `test-results/page-layout-options/composer-${info.project.name}.png` });
  await page.keyboard.press("Enter");
  await expect(section.locator(".comment").filter({ hasText: "Wer holt die Lieferung ab?" })).toHaveCount(1);
  // With an open comment the header's action is gone.
  await expect(add).toHaveCount(0);

  // A text comment: beside its passage, not above the text.
  const form = page.locator(".inline-comment-new").filter({ visible: true });
  await expect(async () => {
    await page.locator(".tiptap.document-editor").evaluate((el) => {
      const { editor }: Element & { editor?: Editor } = el;
      if (!editor) throw new Error("Editor not mounted");
      let at = -1;
      editor.state.doc.descendants((node, pos) => {
        if (at >= 0 || !node.text) return;
        const i = node.text.indexOf("Dienstag");
        if (i >= 0) at = pos + i;
      });
      editor.commands.focus();
      editor.commands.setTextSelection({ from: at, to: at + "Dienstag".length });
      el.dispatchEvent(new CustomEvent("comment-create"));
    });
    await expect(form).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
  await form.getByRole("textbox", { name: "Kommentar zur Textstelle" }).fill("Welcher Dienstag genau?");
  await form.getByRole("button", { name: "Kommentar senden", exact: true }).click();
  await expect(form).toHaveCount(0);
  await expect(page.locator(".inline-comment-mark")).toHaveText("Dienstag", { timeout: 15_000 });
  await page.keyboard.press("Escape");
  await open(page, doc);
  await expect(section.locator(".comment").filter({ hasText: "Wer holt die Lieferung ab?" })).toHaveCount(1);
  await expect(section).not.toContainText("Welcher Dienstag genau?");
  await expect(section.getByRole("group", { name: /^Textkommentar zu/ })).toHaveCount(0);
  // Only in the margin (wide windows): not again below the document, no
  // "Textkommentare (1)" there. Phones have no margin: the button stays.
  const below = page.getByRole("button", { name: /^Textkommentare \(/ });
  if (info.project.name === "mobile") await expect(below).toHaveText(/Textkommentare \(1\)/, { timeout: 15_000 });
  else {
    await expect(page.locator(".comment-margin-card").filter({ hasText: "Welcher Dienstag genau?" })).toHaveCount(1, { timeout: 15_000 });
    await expect(below).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Textkommentare", exact: true })).toHaveCount(0);
    // The margin setting off: the panel below the document again.
    await command({ action: "profile.commentMargin", commentMargin: false });
    await open(page, doc);
    await expect(below).toHaveText(/Textkommentare \(1\)/, { timeout: 15_000 });
    await expect(page.locator(".comment-margin-card")).toHaveCount(0);
    await command({ action: "profile.commentMargin", commentMargin: true });
    await open(page, doc);
    await expect(page.locator(".comment-margin-card")).toHaveCount(1, { timeout: 15_000 });
  }

  // All threads, the filters and resolved ones on request; a thread's reply
  // field only after "Antworten".
  await section.getByRole("button", { name: "Alle Kommentare und Filter", exact: true }).click();
  await expect(section.getByRole("button", { name: "Kommentare filtern" })).toBeVisible();
  const thread = section.getByRole("group", { name: "Textkommentar zu „Dienstag“" });
  await expect(thread).toContainText("Welcher Dienstag genau?", { timeout: 15_000 });
  const reply = thread.getByRole("textbox", { name: "Antwort", exact: true });
  await expect(reply).toHaveCount(0);
  await thread.getByRole("button", { name: "Antworten", exact: true }).click();
  await expect(reply).toBeFocused();
  // The reply is the one editor open (the page's field stays a plain
  // line until used), and no toolbar shows.
  await expect(section.locator(".comment-input")).toHaveCount(1);
  await expect(section.getByRole("toolbar")).toHaveCount(0);
  await page.screenshot({ path: `test-results/page-layout-options/all-${info.project.name}.png` });
  await section.getByRole("button", { name: "Alle Kommentare und Filter", exact: true }).click();
  await expect(section.getByRole("button", { name: "Kommentare filtern" })).toHaveCount(0);
  // The speech bubble in the header opens the same overview (#1332).
  await page.locator(".comments-button").click();
  await expect(section.getByRole("button", { name: "Kommentare filtern" })).toBeVisible();
  await expect(section.getByRole("group", { name: "Textkommentar zu „Dienstag“" })).toBeVisible({ timeout: 15_000 });
  await expect(section.getByRole("button", { name: "Alle Kommentare und Filter", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});
