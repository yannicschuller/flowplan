import { test, expect, type Page } from "@playwright/test";

// Vocabularies (#1799): switched on in the database's ⋯ menu, its terms are
// marked in a document and on a whiteboard; hovering (desktop) or tapping
// (phone) opens the card with the explanation; a selection becomes a new
// term; the personal setting hides the marks. The document itself never
// changes.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, name: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (title: string, kind: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind })).id as string;
  const db = await create(`Glossar ${name}`, "database");
  const { database } = await (await page.request.get(`/api/pages/${db}`)).json();
  await command({
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Begriff", type: "text" },
      { id: "definition", name: "Definition", type: "text" },
      { id: "aliases", name: "Aliasse", type: "aliases" },
    ],
    views: database.views,
  });
  // A word of its own per run: other runs share the demo workspace.
  const term = `Quarzflug${name.replace(/\W/g, "")}`;
  const row = (await command({ action: "row.create", pageId: db, cells: { title: term, definition: "Ein **leises** Verfahren", aliases: [`${term}en`] } })).id as string;
  const doc = await create(`Vokabular Text ${name}`, "document");
  const { htmlState } = await import("../../lib/document-server");
  const generation = (await (await page.request.get(`/api/pages/${doc}`)).json()).generation;
  await command({
    action: "document.sync",
    pageId: doc,
    generation,
    update: Buffer.from(htmlState(`<p>Heute beginnt ${term} im Labor.</p><p>Später Nebelkern hier.</p>`)).toString("base64"),
  });
  return { db, doc, row, term, command, create };
}

test("terms are marked, explained, added from a selection and hidden again", async ({ page }, info) => {
  const phone = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { db, doc, row, term, command, create } = await setup(page, `${info.project.name} ${Date.now()}`);

  // Switched on in the database's ⋯ menu.
  await page.goto(`/#page=${db}`);
  await page.getByRole("button", { name: "Weitere Werkzeuge" }).click();
  await page.getByRole("menuitem", { name: /^Vokabular/ }).click();
  const settings = page.getByRole("dialog", { name: /^Vokabular ·/ });
  await settings.getByRole("switch", { name: "Diese Datenbank ist ein Vokabular" }).click();
  await settings.getByRole("radio", { name: "Gestrichelte Linie" }).click();
  await expect.poll(async () => (await (await page.request.get(`/api/pages/${db}`)).json()).database.settings?.vocabulary?.style).toBe("dashed");

  // Marked in the document, which stays as it is.
  await page.goto(`/#page=${doc}`);
  await page.reload();
  const editor = page.locator(".split-primary .ProseMirror").first();
  const mark = editor.locator(`[data-vocabulary="${db}:${row}"]`);
  await expect(mark).toHaveText(term, { timeout: 30_000 });
  await expect(mark).toHaveClass(/vocabulary-dashed/);
  // No style attribute (strict CSP).
  expect(await mark.getAttribute("style")).toBeNull();

  // The card: hover on a desktop, a tap on a phone.
  const card = page.locator(".vocabulary-preview");
  if (phone) await mark.tap();
  else await mark.hover();
  await expect(card).toBeVisible();
  await expect(card.locator("strong").first()).toHaveText(term);
  await expect(card.getByText(`${term}en`)).toBeVisible();
  await expect(card.locator(".vocabulary-preview-text strong")).toHaveText("leises");
  const box = (await card.boundingBox())!;
  const view = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(view.width);
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  // A selection becomes a term.
  const word = editor.locator("p", { hasText: "Nebelkern" });
  await word.evaluate((p) => {
    const text = p.firstChild as Text;
    const at = text.data.indexOf("Nebelkern");
    const range = document.createRange();
    range.setStart(text, at);
    range.setEnd(text, at + 9);
    (p.closest(".ProseMirror") as HTMLElement).focus();
    const selection = getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  if (phone) {
    // The menu of a selection made by touch is the system's: a long press
    // opens the app's (tests/browser/text-menu-mobile.spec.ts). Here the
    // entry's own event, as the menu sends it.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("flowplan:vocabulary-add", { detail: { text: "Nebelkern" } })));
  } else {
    // On the selected word, or the right click selects elsewhere.
    const at = await page.evaluate(() => {
      const r = getSelection()!.getRangeAt(0).getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    await page.mouse.click(at.x, at.y, { button: "right" });
    await page.getByRole("menuitem", { name: "Zum Vokabular hinzufügen" }).click();
  }
  const dialog = page.getByRole("dialog", { name: "Zum Vokabular hinzufügen" });
  await expect(dialog.getByLabel("Begriff")).toHaveValue("Nebelkern");
  const choice = dialog.locator("select");
  if (await choice.count()) await choice.selectOption(db);
  await dialog.getByLabel("Erklärung (optional)").fill("Der Kern im Nebel");
  await dialog.getByRole("button", { name: "Hinzufügen", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(editor.locator("[data-vocabulary]", { hasText: "Nebelkern" })).toBeVisible({ timeout: 30_000 });
  const rows = (await (await page.request.get(`/api/pages/${db}`)).json()).rows as { cells: Record<string, unknown> }[];
  expect(rows.find((r) => r.cells.title === "Nebelkern")?.cells.definition).toBe("Der Kern im Nebel");

  // The stored document knows nothing of the marks.
  const stored = JSON.stringify(await (await page.request.get(`/api/pages/${doc}`)).json());
  expect(stored).not.toContain("data-vocabulary");

  // On a whiteboard, the same marks.
  const board = await create(`Vokabular Board ${info.project.name}`, "whiteboard");
  const Y = await import("yjs");
  const data = await (await page.request.get(`/api/pages/${board}`)).json();
  const y = new Y.Doc();
  Y.applyUpdate(y, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(y);
  y.getMap("items").set("note", new Y.Map<unknown>(Object.entries({ type: "sticky", x: 0, y: 0, w: 220, h: 220, z: 1, text: `Wer macht ${term}?` })));
  await command({ action: "whiteboard.sync", pageId: board, generation: data.whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(y, before)).toString("base64") });
  await page.goto(`/#page=${board}`);
  await expect(page.locator('[data-item="note"] [data-vocabulary]')).toHaveText(term, { timeout: 30_000 });

  // Hidden for this person only.
  await command({ action: "profile.vocabularyMarks", vocabularyMarks: false });
  await page.goto(`/#page=${doc}`);
  await page.reload();
  await expect(editor).toContainText(term);
  await page.waitForResponse((r) => r.url().includes("/api/vocabulary?"), { timeout: 5_000 }).catch(() => {});
  await expect(editor.locator("[data-vocabulary]")).toHaveCount(0);
  await command({ action: "profile.vocabularyMarks", vocabularyMarks: true });
  // Other runs and specs in this workspace: no vocabulary left behind.
  await command({ action: "database.settings", pageId: db, settings: { vocabulary: null } });
  expect(errors).toEqual([]);
});

// #1876: a page link in the card opened a new window: its stored
// target="_blank" took effect.
test("a page link in the explanation opens here, an external one in a new tab", async ({ page }, info) => {
  const phone = info.project.name === "mobile";
  const { db, doc, row, term, command, create } = await setup(page, `Link ${info.project.name} ${Date.now()}`);
  const goal = await create(`Vokabular Ziel ${info.project.name}`, "document");
  const { htmlState } = await import("../../lib/document-server");
  const { generation } = await (await page.request.get(`/api/pages/${db}/rows/${row}`)).json();
  await command({
    action: "row.document.sync",
    pageId: db,
    rowId: row,
    generation,
    update: Buffer.from(htmlState(`<p>Mehr auf <a href="/#page=${goal}">Zielseite</a> und <a href="https://example.com/">Extern</a></p>`)).toString("base64"),
  });
  await command({ action: "database.settings", pageId: db, settings: { vocabulary: { style: "dotted" } } });
  let popups = 0;
  page.context().on("page", () => popups++);
  await page.goto(`/#page=${doc}`);
  await page.reload();
  const mark = page.locator(`.split-primary .ProseMirror [data-vocabulary="${db}:${row}"]`).first();
  const card = page.locator(".vocabulary-preview");
  const show = async () => {
    await expect(mark).toBeVisible({ timeout: 30_000 });
    if (phone) await mark.tap();
    else await mark.hover();
    await expect(card.getByRole("link", { name: "Extern" })).toBeVisible();
  };
  await show();
  const link = card.locator(`a[href="/#page=${goal}"]`);
  await expect(link).toHaveAttribute("target", "_blank");
  await link.click();
  await expect(page).toHaveURL(new RegExp(`#page=${goal}$`));
  await expect(card).toHaveCount(0);
  expect(popups).toBe(0);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#page=${doc}$`));
  await show();
  const external = page.waitForEvent("popup");
  await card.getByRole("link", { name: "Extern" }).click();
  expect(await external).toBeTruthy();
  await command({ action: "database.settings", pageId: db, settings: { vocabulary: null } });
});

// #1965: one switch per vocabulary, off at first.
test("with an -s at the end: switched on in the dialog, marked and found by name", async ({ page }, info) => {
  const { db, doc, row, term, command } = await setup(page, `Mehrzahl ${info.project.name} ${Date.now()}`);
  const { htmlState } = await import("../../lib/document-server");
  const { generation } = await (await page.request.get(`/api/pages/${doc}`)).json();
  await command({ action: "document.sync", pageId: doc, generation, update: Buffer.from(htmlState(`<p>Zwei ${term}s im Labor.</p>`)).toString("base64") });
  await command({ action: "database.settings", pageId: db, settings: { vocabulary: { style: "dotted" } } });
  const stored = async () => (await (await page.request.get(`/api/pages/${db}`)).json()).database.settings?.vocabulary;
  const editor = page.locator(".split-primary .ProseMirror").first();
  const mark = editor.locator(`[data-vocabulary="${db}:${row}"]`);

  // Only the name itself.
  await page.goto(`/#page=${doc}`);
  await page.reload();
  await expect(editor).toContainText(`${term}s`);
  await expect(mark).toHaveText([term], { timeout: 30_000 });

  await page.goto(`/#page=${db}`);
  await page.getByRole("button", { name: "Weitere Werkzeuge" }).click();
  await page.getByRole("menuitem", { name: /^Vokabular/ }).click();
  const plural = page.getByRole("dialog", { name: /^Vokabular ·/ }).getByRole("switch", { name: "Auch mit -s am Ende markieren" });
  await expect(plural).not.toBeChecked();
  await plural.click();
  await expect.poll(stored).toEqual({ style: "dotted", plural: true });
  await expect(plural).toBeChecked();

  await page.goto(`/#page=${doc}`);
  await page.reload();
  await expect.poll(async () => (await mark.allTextContents()).sort(), { timeout: 30_000 }).toEqual([term, `${term}s`]);
  // "Zum Vokabular hinzufügen" with this form opens the term.
  await page.evaluate((text) => window.dispatchEvent(new CustomEvent("flowplan:vocabulary-add", { detail: { text } })), `${term}s`);
  // Beside the text or in its place: the address names the vocabulary.
  await expect(page).toHaveURL(new RegExp(db));
  await expect(page.getByRole("dialog", { name: "Zum Vokabular hinzufügen" })).toHaveCount(0);
  await command({ action: "database.settings", pageId: db, settings: { vocabulary: null } });
});

// #1879: chosen in the same dialog; each page follows its own space.
test("only in chosen spaces: marked there, not elsewhere", async ({ page }, info) => {
  const { db, doc, row, term, command } = await setup(page, `Bereich ${info.project.name} ${Date.now()}`);
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const name = `Vertrieb ${info.project.name} ${Date.now()}`;
  const space = (await command({ action: "space.create", workspaceId: boot.workspace.id, name })).id as string;
  const other = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: space, title: "Vertriebstext", kind: "document" })).id as string;
  const { htmlState } = await import("../../lib/document-server");
  const { generation } = await (await page.request.get(`/api/pages/${other}`)).json();
  await command({ action: "document.sync", pageId: other, generation, update: Buffer.from(htmlState(`<p>Auch hier ${term}.</p>`)).toString("base64") });
  await command({ action: "database.settings", pageId: db, settings: { vocabulary: { style: "dotted" } } });
  const stored = async () => (await (await page.request.get(`/api/pages/${db}`)).json()).database.settings?.vocabulary?.spaces;

  await page.goto(`/#page=${db}`);
  await page.reload();
  await page.getByRole("button", { name: "Weitere Werkzeuge" }).click();
  await page.getByRole("menuitem", { name: /^Vokabular/ }).click();
  const settings = page.getByRole("dialog", { name: /^Vokabular ·/ });
  await expect(settings.getByRole("radio", { name: "Im ganzen Arbeitsbereich" })).toBeChecked();
  await settings.getByRole("radio", { name: "Nur in ausgewählten Bereichen" }).check();
  // The database's own space first.
  await expect.poll(stored).toEqual([boot.spaces[0].id]);
  await settings.getByRole("checkbox", { name, exact: true }).check();
  await expect.poll(stored).toEqual([boot.spaces[0].id, space]);
  await settings.getByRole("checkbox", { name: boot.spaces[0].name, exact: true }).uncheck();
  await expect.poll(stored).toEqual([space]);
  // The last one cannot go: asked for another, nothing saved.
  await settings.getByRole("checkbox", { name, exact: true }).click();
  await expect(settings.getByText("Wähle mindestens einen Bereich.")).toBeVisible();
  expect(await stored()).toEqual([space]);

  const mark = page.locator(`.split-primary .ProseMirror [data-vocabulary="${db}:${row}"]`);
  await page.goto(`/#page=${other}`);
  await page.reload();
  await expect(mark).toHaveText(term, { timeout: 30_000 });
  // The terms are loaded: the other space's page shows none.
  await page.goto(`/#page=${doc}`);
  await expect(page.locator(".split-primary .ProseMirror").first()).toContainText(term);
  await expect(mark).toHaveCount(0);
  // Moved there, it does.
  await command({ action: "page.move", pageId: doc, spaceId: space, parentId: null });
  await expect(mark).toHaveText(term, { timeout: 30_000 });
  await command({ action: "database.settings", pageId: db, settings: { vocabulary: null } });
});
