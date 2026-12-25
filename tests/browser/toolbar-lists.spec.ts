import { fixedToolbarTest } from "./fixed-toolbar";
import { expect, type Locator, type Page } from "@playwright/test";
import { wholeBar } from "./phone-bar";

// #785: lists and indentation in the formatting toolbar – on a phone the
// toolbar is the only way to them (no Tab key, no text menu). One "Liste"
// button with a menu of the three lists (the task list button of its own
// moved into it), its icon the list at the caret; "Einrücken" and
// "Ausrücken" right after it, always (what Tab / Shift+Tab do at the caret:
// a list item nests, the first item moves its whole list in, text takes a
// block indent), disabled where nothing would move – the toolbar keeps its
// layout in and out of lists.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function openDocument(page: Page, html: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Listen ${Date.now()}`, kind: "document" });
  const { htmlState } = await import("../../modules/document-model/document-server");
  const generation = (await (await page.request.get(`/api/pages/${doc.id}`)).json()).generation;
  await command({ action: "document.sync", pageId: doc.id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  await page.goto(`/#page=${doc.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(editor.locator("p").first()).toBeVisible({ timeout: 30_000 });
  return { command, doc, editor };
}

// Every button on the bar, on a phone too (its own default is short).
fixedToolbarTest.afterEach(({ page }) => wholeBar(page, false));

fixedToolbarTest("one list button with a menu, indent and outdent next to it (#785)", async ({ page }, info) => {
  const touch = info.project.name === "mobile";
  const press = (target: Locator) => (touch ? target.tap() : target.click());
  const { command, doc, editor } = await openDocument(page, "<p>Eins</p><p>Zwei</p><p>Danach</p>");
  try {
    await wholeBar(page, true);
    if (touch) await page.reload();
    await press(editor.locator("p", { hasText: "Eins" }));
    const bar = page.getByRole("toolbar", { name: "Textformatierung" });
    const list = bar.getByRole("button", { name: /^Liste/ });
    const indent = bar.getByRole("button", { name: "Einrücken" });
    const outdent = bar.getByRole("button", { name: "Ausrücken" });
    await expect(list).toBeVisible();
    await expect(list).toHaveAttribute("aria-label", "Liste");
    await expect(list).toHaveAttribute("aria-haspopup", "menu");
    // The task list is in the menu, not a button of its own; indent and
    // outdent in text too (a block indent), right after the list button.
    await expect(bar.getByRole("button", { name: "Aufgabenliste", exact: true })).toHaveCount(0);
    await expect(indent).toBeEnabled();
    await expect(outdent).toBeDisabled();
    const names = () => bar.evaluate((el) => [...el.children].map((c) => c.getAttribute("aria-label") || c.getAttribute("title") || ""));
    const atList = (all: string[]) => all.slice(all.findIndex((n) => n.startsWith("Liste")), all.findIndex((n) => n.startsWith("Liste")) + 3);
    expect(atList(await names())).toEqual(["Liste", "Einrücken", "Ausrücken"]);
    const outside = (await names()).length;

    // The menu: the three lists, with their keys on a desktop.
    const menu = page.getByRole("menu", { name: "Liste" });
    const choose = async (name: string) => {
      await list.evaluate((el) => el.scrollIntoView({ block: "nearest", inline: "center" }));
      await press(list);
      await expect(menu).toBeVisible();
      await press(menu.getByRole("menuitemradio", { name }));
      await expect(menu).toHaveCount(0);
    };
    await press(list);
    await expect(menu.getByRole("menuitemradio")).toHaveText([/Aufzählung/, /Nummerierte Liste/, /Aufgabenliste/]);
    await expect(menu.getByRole("menuitemradio", { checked: true })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);

    // A bulleted list: the button shows it, nothing else moves.
    await choose("Aufzählung");
    await expect(editor.locator("ul:not([data-type]) > li", { hasText: "Eins" })).toHaveCount(1);
    await expect(list).toHaveAttribute("aria-label", "Liste: Aufzählung");
    await expect(indent).toBeVisible();
    await expect(outdent).toBeVisible();
    // The first item has nothing to nest into: the whole list moves in from
    // the margin, and back out.
    await expect(indent).toBeEnabled();
    await expect(outdent).toBeEnabled();
    await press(indent);
    await expect(editor.locator("ul:not([data-type])")).toHaveAttribute("data-indent", "1");
    await expect(editor.locator("ul:not([data-type]) > li", { hasText: "Eins" })).toHaveCount(1);
    await press(outdent);
    await expect(editor.locator("ul:not([data-type])")).not.toHaveAttribute("data-indent", /./);
    await expect(editor.locator("ul:not([data-type]) > li", { hasText: "Eins" })).toHaveCount(1);
    // Right after the list button, as outside the list.
    expect(atList(await names())).toEqual(["Liste: Aufzählung", "Einrücken", "Ausrücken"]);
    expect((await names()).length).toBe(outside);

    // "Zwei" into the list too, then nested under "Eins" and back.
    await press(editor.locator("p", { hasText: "Zwei" }));
    await expect(indent).toBeEnabled();
    await expect(outdent).toBeDisabled();
    await choose("Aufzählung");
    await expect(editor.locator("ul:not([data-type]) > li")).toHaveCount(2);
    await expect(indent).toBeEnabled();
    await press(indent);
    await expect(editor.locator("li li", { hasText: "Zwei" })).toHaveCount(1);
    await expect(indent).toBeDisabled();
    await press(outdent);
    await expect(editor.locator("li li")).toHaveCount(0);
    await expect(editor.locator("ul:not([data-type]) > li")).toHaveCount(2);

    // Another kind of list: numbered, then tasks; the button follows.
    await choose("Nummerierte Liste");
    await expect(editor.locator("ol > li", { hasText: "Zwei" })).toHaveCount(1);
    await expect(list).toHaveAttribute("aria-label", "Liste: Nummerierte Liste");
    await press(list);
    await expect(menu.getByRole("menuitemradio", { name: "Nummerierte Liste" })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await choose("Aufgabenliste");
    await expect(editor.locator('ul[data-type="taskList"] > li', { hasText: "Zwei" })).toHaveCount(1);
    await expect(list).toHaveAttribute("aria-label", "Liste: Aufgabenliste");
    await expect(indent).toBeVisible();
    // The first task: the task list moves in and back; the second still nests.
    const tasks = editor.locator('ul[data-type="taskList"]').first();
    await press(editor.locator("li", { hasText: "Eins" }).locator("p"));
    await expect(indent).toBeEnabled();
    await press(indent);
    await expect(tasks).toHaveAttribute("data-indent", "1");
    await press(outdent);
    await expect(tasks).not.toHaveAttribute("data-indent", /./);
    await press(editor.locator("li", { hasText: "Zwei" }).locator("p"));
    await press(indent);
    await expect(editor.locator("li li", { hasText: "Zwei" })).toHaveCount(1);
    await press(outdent);
    await expect(editor.locator("li li")).toHaveCount(0);
    // The list at the caret chosen again: back to text.
    await choose("Aufgabenliste");
    await expect(editor.locator("li", { hasText: "Zwei" })).toHaveCount(0);
    await expect(editor.locator('ul[data-type="taskList"] > li', { hasText: "Eins" })).toHaveCount(1);
    await expect(list).toHaveAttribute("aria-label", "Liste");
    await expect(indent).toBeVisible();

    // Out of the list: the buttons stay, indenting the paragraph.
    await press(editor.locator("p", { hasText: "Danach" }));
    await expect(outdent).toBeDisabled();
    await press(indent);
    await expect(editor.locator("p", { hasText: "Danach" })).toHaveAttribute("data-indent", "1");
    await press(outdent);
    await expect(editor.locator("p", { hasText: "Danach" })).not.toHaveAttribute("data-indent", /./);
    expect((await names()).length).toBe(outside);

    if (!touch) {
      // The keys open the menu; arrows and Enter choose.
      await list.focus();
      await page.keyboard.press("Enter");
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("menuitemradio", { name: /Aufzählung/ })).toContainText(/⇧|Shift/);
      // Opened with a key, the first entry has the focus.
      await expect(menu.getByRole("menuitemradio", { name: /Aufzählung/ })).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(menu.getByRole("menuitemradio", { name: /Nummerierte Liste/ })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(menu).toHaveCount(0);
      await expect(editor.locator("ol > li", { hasText: "Danach" })).toHaveCount(1);
    }
  } finally {
    await Promise.allSettled([command({ action: "page.delete", pageId: doc.id })]);
  }
});
