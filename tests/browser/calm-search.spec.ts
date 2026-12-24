import { test, expect, type Page } from "@playwright/test";
import { z } from "zod";
import type { JsonValue } from "../../modules/shared/json-value";

// The quick search's window: its input stays where it is while the results
// change; nothing found offers a page of that name and the hits a filter
// hides; on phones it stays inside the screen and gives the page back as it
// was. K-Note's kinds are in "Filter hinzufügen", a chosen one shows as a chip.
const LOAD = 20_000;

async function setup(page: Page) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const create = async (title: string, extra: Record<string, JsonValue> = {}) =>
    z.string().parse((await command({ action: "page.create", spaceId: boot.spaces[0].id, title, kind: "document", ...extra })).id);
  return { boot, command, create };
}
const search = (page: Page) => page.getByRole("dialog", { name: "Schnellsuche", exact: true });
const input = (page: Page) => page.getByLabel("Suchen oder Befehl");
async function chooseKind(page: Page, kind: string) {
  await search(page).getByRole("button", { name: "Filter hinzufügen" }).click();
  await page.getByRole("menuitem", { name: "Typ", exact: true }).click();
  await page.getByRole("menuitemradio", { name: kind, exact: true }).click();
}

test("the input stays where it is while the results change", async ({ page }, info) => {
  const { command, create } = await setup(page);
  const tag = `Ruhig${info.project.name}${Date.now()}`;
  const ids: string[] = [];
  for (const n of [1, 2, 3, 4]) ids.push(await create(`${tag} ${n}`));
  await page.goto(`/#page=${ids[0]}`);
  await expect(page.locator(".tiptap")).toBeVisible({ timeout: LOAD });
  await page.keyboard.press("ControlOrMeta+k");
  await expect(input(page)).toBeFocused();
  // The window grows a little while it opens.
  await search(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const top = async () => Math.round((await input(page).boundingBox())!.y);
  const start = await top();
  await input(page).fill(tag);
  await expect(search(page).locator(".palette-option").filter({ hasText: tag })).toHaveCount(4, { timeout: LOAD });
  expect(await top()).toBe(start);
  await input(page).fill(`${tag}nichts`);
  await expect(search(page).getByText("Nichts gefunden.")).toBeVisible({ timeout: LOAD });
  expect(await top()).toBe(start);
  for (const id of ids) await command({ action: "page.delete", pageId: id });
});

test("nothing found: Enter creates the page; a filter that hides hits goes with one click", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, create } = await setup(page);
  const tag = `Neuland${info.project.name}${Date.now()}`;
  const open = await create(`Offen ${tag}`);
  await page.goto(`/#page=${open}`);
  await expect(page.locator(".tiptap")).toBeVisible({ timeout: LOAD });

  // The page exists, but no whiteboard of that name.
  await page.keyboard.press("ControlOrMeta+k");
  await chooseKind(page, "Whiteboards");
  await expect(search(page).getByRole("button", { name: "Typ", exact: true })).toHaveText("Typ: Whiteboards");
  await input(page).fill(tag);
  await search(page).getByRole("option", { name: /1 Treffer ohne den Filter zeigen/ }).click();
  await expect(search(page).locator(".palette-option").filter({ hasText: `Offen ${tag}` })).toHaveCount(1, { timeout: LOAD });
  await expect(search(page).getByRole("button", { name: "Typ", exact: true })).toHaveCount(0);

  // Nothing of that name at all: Enter creates and opens it.
  await input(page).fill(`Reise ${tag}x`);
  await expect(search(page).getByRole("option", { name: new RegExp(`Seite „Reise ${tag}x“ erstellen`) })).toHaveAttribute("aria-selected", "true", { timeout: LOAD });
  await input(page).press("Enter");
  await expect(search(page)).toHaveCount(0);
  await expect(page.getByLabel("Seitentitel", { exact: true })).toHaveValue(`Reise ${tag}x`, { timeout: LOAD });
  const id = new URL(page.url()).hash.match(/page=([\w-]+)/)?.[1];
  expect(id).toBeTruthy();
  // Commands and operators are no names.
  await page.keyboard.press("ControlOrMeta+k");
  for (const query of [">gibtesnicht", `title:${tag}y`]) {
    await input(page).fill(query);
    await expect(search(page).getByText("Nichts gefunden.")).toBeVisible({ timeout: LOAD });
    await expect(search(page).getByText(/^Seite „/)).toHaveCount(0);
  }
  await command({ action: "page.delete", pageId: open });
  await command({ action: "page.delete", pageId: id });
  expect(errors).toEqual([]);
});

test("phones: the window stays inside the screen, its filters in reach, the page as it was afterwards", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "the phone's search");
  const { command, create } = await setup(page);
  const id = await create(`Lang ${Date.now()}`);
  await page.goto(`/#page=${id}`);
  await expect(page.locator(".tiptap")).toBeVisible({ timeout: LOAD });
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = search(page);
  await expect(dialog).toBeVisible();
  await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const box = (await dialog.boundingBox())!;
  const screen = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(screen.width);
  expect(box.y + box.height).toBeLessThanOrEqual(screen.height);
  // What was opened last shows before anything is typed; no word about ">".
  await expect(dialog.locator("#palette-recent-today")).toBeVisible({ timeout: LOAD });
  await expect(input(page)).toHaveAttribute("placeholder", "Suchen");
  // A kind chosen in "Filter hinzufügen" shows as a chip.
  await chooseKind(page, "Dateien");
  await expect(dialog.getByRole("button", { name: "Typ", exact: true })).toBeInViewport({ ratio: 1 });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`page=${id}`));
  await command({ action: "page.delete", pageId: id });
});
