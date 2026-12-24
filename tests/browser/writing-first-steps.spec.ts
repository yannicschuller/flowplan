import { test, expect, type Page } from "@playwright/test";
import { z } from "zod";
import type { JsonValue } from "../../modules/shared/json-value";

// The first minutes of writing: "Neue Seite" to the text without losing a
// key, one floating menu at a time, and a database made right in the page.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const made = z.object({ id: z.string() });
const listed = z.object({ pages: z.array(z.object({ id: z.string(), title: z.string(), kind: z.string(), parent_id: z.string().nullable() })) });
async function start(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, JsonValue>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const read = async (id: string) => (await page.request.get(`/api/pages/${id}`)).json();
  const document = async (title: string, html?: string) => {
    const { id } = made.parse(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "document", title }));
    if (html) {
      const { htmlState } = await import("../../modules/document-model/document-server");
      await command({ action: "document.sync", pageId: id, generation: (await read(id)).generation, update: Buffer.from(htmlState(html)).toString("base64") });
    }
    return id;
  };
  return { boot, command, read, document };
}
const content = (page: Page) => page.getByLabel("Dokumentinhalt", { exact: true });
const title = (page: Page) => page.getByRole("textbox", { name: "Seitentitel", exact: true });
async function newPage(page: Page) {
  await page.goto("about:blank");
  await page.goto("/#new");
  const dialog = page.getByRole("dialog", { name: "Neue Seite" });
  await expect(dialog.getByLabel("Name", { exact: true })).toBeVisible({ timeout: 30_000 });
  return dialog;
}

test("after the name, typing goes on in the text; without a name, in the title", async ({ page }) => {
  await start(page);
  const name = `Einkauf ${Date.now()}`;
  let dialog = await newPage(page);
  await dialog.getByLabel("Name", { exact: true }).fill(name);
  await dialog.getByLabel("Name", { exact: true }).press("Enter");
  // No waiting: the page is still being made.
  await page.keyboard.type("Milch und Brot");
  await expect(content(page).locator("p").first()).toHaveText("Milch und Brot", { timeout: 30_000 });
  await expect(title(page)).toHaveValue(name);
  await expect(content(page)).toBeFocused();
  await page.keyboard.type(", Eier");
  await expect(content(page).locator("p").first()).toHaveText("Milch und Brot, Eier");

  dialog = await newPage(page);
  await dialog.getByLabel("Name", { exact: true }).press("Enter");
  await page.keyboard.type("Reise");
  await expect(title(page)).toHaveValue("Reise", { timeout: 30_000 });
  await expect(title(page)).toBeFocused();
});

test("a named database has the caret at the end of its title", async ({ page }) => {
  await start(page);
  const dialog = await newPage(page);
  await dialog.getByRole("radio", { name: "Datenbank", exact: true }).click();
  await dialog.getByLabel("Name", { exact: true }).fill("Aufgaben");
  await dialog.getByLabel("Name", { exact: true }).press("Enter");
  await expect(title(page)).toBeFocused({ timeout: 30_000 });
  await page.keyboard.type(" 2");
  await expect(title(page)).toHaveValue("Aufgaben 2");
});

test("text menu and block menu are never open together", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The block handles of a mouse.");
  const f = await start(page);
  await page.goto(`/#page=${await f.document(`Menüs ${Date.now()}`, "<p>Oben</p><p>Alpha Bravo Charlie</p><p>Ende</p>")}`);
  const line = content(page).getByText("Alpha Bravo Charlie", { exact: true });
  const textMenu = page.locator(".text-menu");
  const blockMenu = page.getByRole("searchbox", { name: "Aktionen und Blocktypen suchen" });
  // The text menu first, then the handle.
  // On the first word: the middle of the paragraph is past its text.
  await line.dblclick({ position: { x: 12, y: 10 } });
  await expect(textMenu).toBeVisible();
  await page.getByRole("button", { name: /^Blockaktionen: [^·]+ · Alpha Bravo Charlie$/ }).click();
  await expect(blockMenu).toBeVisible();
  await expect(textMenu).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(blockMenu).toHaveCount(0);
  // The other way round: a right click opens the text menu.
  await page.getByRole("button", { name: /^Blockaktionen: [^·]+ · Alpha Bravo Charlie$/ }).click();
  await expect(blockMenu).toBeVisible();
  // (Escape leaves the block chosen; a click elsewhere drops that.)
  await page.keyboard.press("Escape");
  await content(page).getByText("Ende", { exact: true }).click();
  await line.click({ button: "right", position: { x: 12, y: 10 } });
  await expect(textMenu).toBeVisible();
  await expect(blockMenu).toHaveCount(0);
  // "/" by keyboard: the selection is gone and with it the text menu.
  await page.keyboard.press("Escape");
  await line.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" /");
  await expect(page.locator(".slash-menu")).toBeVisible();
  await expect(textMenu).toHaveCount(0);
});

test("/kanban makes a database in the page, its title first", async ({ page }) => {
  const f = await start(page);
  const id = await f.document(`Projekt ${Date.now()}`, "<p>Plan</p>");
  await page.goto(`/#page=${id}`);
  await content(page).getByText("Plan", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/kanban");
  await expect(page.locator(".slash-menu").getByRole("option", { selected: true })).toContainText("Datenbank als Board");
  await page.keyboard.press("Enter");
  // Typed at once: into the title, not into the text.
  await page.keyboard.type("Sprint");
  const block = page.locator(".linked-database");
  await expect(block).toHaveCount(1, { timeout: 30_000 });
  await expect(block.getByRole("textbox", { name: "Titel der Datenbank" })).toHaveValue("Sprint");
  await page.keyboard.press("Enter");
  await expect(block.locator(".linked-database-header")).toContainText("Sprint");
  await page.keyboard.type("Danach");
  await expect(content(page).locator(":scope > p").last()).toHaveText("Danach");
  const pages = async () => listed.parse(await (await page.request.get("/api/bootstrap")).json()).pages.filter((p) => p.parent_id === id);
  await expect.poll(async () => (await pages()).map((p) => [p.kind, p.title])).toEqual([["database", "Sprint"]]);
  // The page itself stayed open.
  expect(page.url()).toContain(id);
  await expect(block.getByText("Nicht begonnen").first()).toBeVisible({ timeout: 30_000 });
});

test("\"Datenbank verknüpfen\" creates a new one as well; offline the menu says why not", async ({ page, context }, info) => {
  test.skip(info.project.name !== "desktop", "Same flow on phones.");
  const f = await start(page);
  await page.goto(`/#page=${await f.document(`Verknüpfen ${Date.now()}`, "<p>Plan</p>")}`);
  await content(page).getByText("Plan", { exact: true }).click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/db");
  await expect(page.locator(".slash-menu").getByRole("option", { selected: true })).toContainText("Verknüpfte Datenbank");
  await page.keyboard.press("Enter");
  const picker = page.getByRole("dialog", { name: "Datenbank verknüpfen", exact: true });
  await picker.getByRole("group", { name: "Neu erstellen" }).getByRole("button", { name: "Kalender", exact: true }).click();
  await expect(picker).toHaveCount(0);
  const name = page.getByRole("textbox", { name: "Titel der Datenbank" });
  await expect(name).toBeFocused({ timeout: 30_000 });
  await page.keyboard.type("Termine");
  await page.keyboard.press("Enter");
  await expect(page.locator(".linked-database-header")).toContainText("Termine");
  await expect(content(page)).toBeFocused();

  await context.setOffline(true);
  await page.keyboard.type("/kanban");
  await expect(page.locator(".slash-menu").getByRole("option").first()).toHaveAttribute("aria-disabled", "true");
  await expect(page.locator(".slash-menu").getByRole("option").first()).toContainText("braucht eine Verbindung");
  await context.setOffline(false);
});
