import { test, expect } from "@playwright/test";
import { startWriting } from "./phone-bar";

test("typing / opens a small menu at the caret; /h2 and Enter make a heading", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const created = await (
    await page.request.post("/api/command", {
      headers: { origin },
      data: {
        action: "page.create",
        workspaceId: boot.workspace.id,
        spaceId: boot.spaces[0].id,
        title: `Slash ${info.project.name} ${Date.now()}`,
        kind: "document",
      },
    })
  ).json();
  await page.goto(`/#page=${created.id}`);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await editor.click();
  const menu = page.locator(".slash-menu");

  // "/h2" + Enter: the query disappears, the line becomes a heading.
  await page.keyboard.type("/");
  await expect(menu).toBeVisible();
  await expect(page.locator(".modal, [role=dialog][aria-modal=true]")).toHaveCount(0);
  await page.keyboard.type("h2");
  await expect(menu.locator("button").first()).toContainText("Überschrift 2");
  await page.keyboard.press("Enter");
  await expect(menu).toHaveCount(0);
  await page.keyboard.type("Ziele");
  await expect(editor.locator("h2")).toHaveText("Ziele");
  await expect(editor).not.toContainText("/h2");

  // The menu is a listbox in sections: the common blocks first, always in
  // the same order, then the others in their groups. Arrow keys move across
  // the sections; Escape keeps the typed text.
  await page.keyboard.press("Enter");
  await page.keyboard.type("/");
  const list = menu.getByRole("listbox");
  await expect(list).toBeVisible();
  await expect(menu.locator(".slash-menu-heading").first()).toHaveText("Grundlagen");
  await expect(menu.locator(".slash-menu-group").first().locator("strong")).toHaveText([
    "Text", "Überschrift 1", "Überschrift 2", "Überschrift 3", "Aufzählung", "Nummerierte Liste", "Aufgabenliste", "Tabelle", "Bild oder Datei", "Seite", "Datenbank",
  ]);
  await expect(menu.getByRole("option", { selected: true })).toContainText("Einfach losschreiben");
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("option", { selected: true })).toContainText("Überschrift 1");
  await page.keyboard.press("ArrowUp");
  await expect(menu.locator('button[data-active="true"]')).toContainText("Einfach losschreiben");
  // The text keeps the focus, so the active option is announced from there;
  // nothing of it stays once the menu has closed.
  await expect(editor).toHaveAttribute("aria-controls", (await list.getAttribute("id"))!);
  await expect(editor).toHaveAttribute("aria-activedescendant", (await menu.locator('button[data-active="true"]').getAttribute("id"))!);
  await page.keyboard.type("todo");
  await page.keyboard.press("Enter");
  await expect(editor.locator('ul[data-type="taskList"]')).toHaveCount(1);
  for (const name of ["aria-controls", "aria-activedescendant", "aria-autocomplete"]) await expect(editor).not.toHaveAttribute(name, /./);
  await page.keyboard.type("Erledigen");

  // A slash inside a word closes by itself when nothing matches.
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("und/oder weiter");
  await expect(menu).toHaveCount(0);
  await expect(editor).toContainText("und/oder weiter");
  await page.keyboard.type(" /xyz");
  await expect(menu).toHaveCount(0);

  // The callout entry opens its kinds as a second level; Left goes back.
  // (No Esc before: with the menu gone it would choose the block, #237, and
  // Enter would then put the caret back at the block's start.)
  await page.keyboard.press("Enter");
  await page.keyboard.type("/callout");
  await expect(menu.getByRole("option", { selected: true })).toContainText("Callout");
  await page.keyboard.press("ArrowRight");
  await expect(menu.getByRole("listbox", { name: "Callout" })).toBeVisible();
  await expect(menu.getByRole("option")).toHaveCount(5);
  await page.keyboard.press("ArrowLeft");
  await expect(menu.getByRole("option", { selected: true })).toContainText("Callout");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(editor.locator("aside[data-callout]")).toHaveAttribute("data-callout", "tip");
  await expect(editor).not.toContainText("/callout");
  await expect(editor.locator("p", { hasText: "und/oder weiter" })).toHaveText("und/oder weiter /xyz");
  await page.keyboard.type("Tipp-Text");

  // The toolbar button opens the same menu with a search field.
  await startWriting(page);
  await page.getByRole("button", { name: "Block hinzufügen", exact: true }).click();
  await expect(menu.getByLabel("Block suchen")).toBeFocused();
  await menu.getByLabel("Block suchen").fill("trenn");
  await page.keyboard.press("Enter");
  await expect(editor.locator("hr")).toHaveCount(1);
  expect(errors).toEqual([]);
});
