import { test, expect, type Page } from "@playwright/test";
import { blockMenuLevel, closeBlockMenu } from "./block-menu";

// "Erledigte löschen" / "Delete checked items" (#1052): next to the bulk
// actions of #309 in the block handle menu and the right-click menu. Only
// the checked tasks of that one checklist go (open subtasks of a checked
// one move up), after a question with the count, in one undo step; greyed
// out when nothing is checked, not offered on a locked page.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const item = (text: string, checked: boolean, attrs = "", sub = "") =>
  `<li data-type="taskItem" data-checked="${checked}"${attrs}><p>${text}</p>${sub ? `<ul data-type="taskList">${sub}</ul>` : ""}</li>`;
const HTML =
  "<p>Einkauf</p>" +
  '<ul data-type="taskList">' +
  item("Milch", true) +
  item("Koffer", true, "", item("Socken", true) + item("Hemden", false)) +
  item("Brot", false) +
  item("Eier", true, ' data-status="cancelled"') +
  "</ul><p>Sonst</p>" +
  '<ul data-type="taskList">' +
  item("Anderes", true) +
  "</ul><p>Ende</p>";
const ALL = ["Milch", "Koffer", "Socken", "Hemden", "Brot", "Eier", "Anderes"];

type Command = (data: Record<string, unknown>) => Promise<{ id: string }>;
async function setup(page: Page): Promise<{ command: Command; pageId: string }> {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command: Command = async (data) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const host = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title: `Einkauf ${Date.now()}` });
  const { htmlState } = await import("../../lib/document-server");
  const generation = (await (await page.request.get(`/api/pages/${host.id}`)).json()).generation;
  await command({ action: "document.sync", pageId: host.id, generation, update: Buffer.from(htmlState(HTML)).toString("base64") });
  await page.addInitScript(() => {
    const hide = () => {
      const style = document.createElement("style");
      style.textContent = "nextjs-portal { display: none !important; }";
      document.head.append(style);
    };
    if (document.head) hide();
    else document.addEventListener("DOMContentLoaded", hide);
  });
  await open(page, host.id);
  return { command, pageId: host.id };
}
async function open(page: Page, pageId: string) {
  await page.goto(`/#page=${pageId}`);
  const welcome = page.getByRole("dialog", { name: "Willkommen bei Flowplan" });
  await welcome.waitFor({ timeout: 3000 }).then(() => page.keyboard.press("Escape"), () => {});
  await expect(page.getByLabel("Dokumentinhalt", { exact: true }).getByText("Ende")).toBeVisible({ timeout: 30_000 });
}
// The tasks still there, in document order, "  " per level.
const outline = (page: Page) =>
  page.getByLabel("Dokumentinhalt", { exact: true }).evaluate((root) => {
    const out: string[] = [];
    for (const li of root.querySelectorAll<HTMLElement>("li[data-checked]")) {
      let depth = 0;
      for (let up = li.parentElement?.closest("li[data-checked]"); up && root.contains(up); up = up.parentElement?.closest("li[data-checked]")) depth++;
      out.push("  ".repeat(depth) + (li.querySelector(":scope > div > p")?.textContent || ""));
    }
    return out;
  });
async function openHandleMenu(page: Page, text: string, mobile: boolean) {
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const handle = page.getByRole("button", { name: new RegExp(`^Blockaktionen: .* · ${text}`) });
  if (mobile) {
    await editor.getByText(text, { exact: true }).tap();
    await handle.tap();
  } else {
    await editor.getByText(text, { exact: true }).hover();
    await handle.click();
  }
}
const tapOrClick = (mobile: boolean) => (locator: import("@playwright/test").Locator) => (mobile ? locator.tap() : locator.click());
const undo = async (page: Page, mobile: boolean) => {
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  await tapOrClick(mobile)(editor.getByText("Ende", { exact: true }));
  await tapOrClick(mobile)(page.getByRole("toolbar", { name: "Textformatierung" }).getByRole("button", { name: "Rückgängig" }));
};
const BEFORE = ["Milch", "Koffer", "  Socken", "  Hemden", "Brot", "Eier", "Anderes"];
const AFTER = ["Hemden", "Brot", "Anderes"];

test("the handle menu deletes the checked items of one checklist after a question, one undo brings them back (#1052)", async ({ page }, info) => {
  const mobile = info.project.name === "mobile";
  const press = tapOrClick(mobile);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setup(page);
  expect(await outline(page)).toEqual(BEFORE);

  // Cancelling the question changes nothing.
  await openHandleMenu(page, "Brot", mobile);
  await blockMenuLevel(page);
  await press(page.getByRole("menuitem", { name: "Erledigte löschen", exact: true }));
  const question = page.getByRole("alertdialog");
  // Milch, Koffer, Socken and Eier; Hemden is open and stays.
  await expect(question).toContainText("4 erledigte Aufgaben löschen?");
  await expect(question).toContainText("Offene Unteraufgaben bleiben");
  await page.keyboard.press("Escape");
  await expect(question).toHaveCount(0);
  await closeBlockMenu(page);
  expect(await outline(page)).toEqual(BEFORE);

  await openHandleMenu(page, "Brot", mobile);
  await blockMenuLevel(page);
  await press(page.getByRole("menuitem", { name: "Erledigte löschen", exact: true }));
  await press(page.getByRole("alertdialog").getByRole("button", { name: "Löschen" }));
  // The other checklist keeps its checked task; Hemden moved up.
  await expect.poll(() => outline(page)).toEqual(AFTER);

  // Nothing checked left in it: greyed out.
  await openHandleMenu(page, "Brot", mobile);
  await blockMenuLevel(page);
  await expect(page.getByRole("menuitem", { name: "Erledigte löschen", exact: true })).toBeDisabled();
  await closeBlockMenu(page);

  await undo(page, mobile);
  await expect.poll(() => outline(page)).toEqual(BEFORE);

  // Not offered for a block without tasks.
  await openHandleMenu(page, "Einkauf", mobile);
  await expect(page.getByRole("menuitem", { name: "Umwandeln in …" })).toBeVisible();
  await blockMenuLevel(page);
  await expect(page.getByRole("menuitem", { name: "Kopieren", exact: true })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Erledigte löschen", exact: true })).toHaveCount(0);
  await closeBlockMenu(page);
  expect(errors).toEqual([]);
});

test("right click on a task: the same entry in the text menu (#1052)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "right click: desktop");
  await setup(page);
  const editor = page.getByLabel("Dokumentinhalt", { exact: true });
  const menu = page.getByRole("menu", { name: "Textmenü" });
  await editor.getByText("Hemden", { exact: true }).click({ button: "right" });
  await menu.getByRole("menuitem", { name: "Erledigte löschen" }).click();
  await expect(page.getByRole("alertdialog")).toContainText("4 erledigte Aufgaben löschen?");
  await page.getByRole("alertdialog").getByRole("button", { name: "Löschen" }).click();
  await expect.poll(() => outline(page)).toEqual(AFTER);
  await editor.getByText("Brot", { exact: true }).click({ button: "right" });
  await expect(menu.getByRole("menuitem", { name: "Erledigte löschen" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await editor.getByText("Ende", { exact: true }).click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => outline(page)).toEqual(BEFORE);
  // Not on plain text.
  await editor.getByText("Einkauf", { exact: true }).click({ button: "right" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Erledigte löschen" })).toHaveCount(0);
});

test("a locked page offers neither menu (#1052)", async ({ page }, info) => {
  const { command, pageId } = await setup(page);
  await command({ action: "page.update", pageId, patch: { locked: true } });
  await open(page, pageId);
  await expect(page.getByRole("button", { name: /^Blockaktionen:/ })).toHaveCount(0);
  if (info.project.name === "desktop") {
    await page.getByLabel("Dokumentinhalt", { exact: true }).getByText("Brot", { exact: true }).click({ button: "right" });
    await expect(page.getByRole("menuitem", { name: "Erledigte löschen" })).toHaveCount(0);
  }
  expect(await outline(page)).toEqual(BEFORE);
});
