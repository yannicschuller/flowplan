// Where the focus goes around a dialog (components/dialog-focus.ts): back to
// what opened it when it closes – by key or mouse, from a button or a menu
// entry, with or without animations –, to the place before it when the opener
// is gone, and never behind a full-screen dialog while that is open.
import { test, expect, type Page } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signedIn(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const create = async (kind: string, title: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind, ...(kind === "database" ? { databaseKind: "empty" } : {}) })).id as string;
  return { command, create };
}
// The focus, as a test's message can show it.
const focused = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return !el || el === document.body ? "nothing" : el.getAttribute("aria-label") || el.textContent?.trim() || el.tagName;
  });

for (const motion of ["no-preference", "reduce"] as const)
  test(`a dialog gives the focus back to the button that opened it (motion: ${motion})`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "keyboard focus");
    await page.emulateMedia({ reducedMotion: motion });
    const { create } = await signedIn(page);
    await page.goto(`/#page=${await create("database", `Dialogtest ${Date.now()}`)}`);
    const button = page.getByRole("button", { name: "Ansicht und Eigenschaften", exact: true }).first();
    const dialog = page.getByRole("dialog");
    await expect(button).toBeVisible({ timeout: 20_000 });
    // By key, with Escape and with the dialog's own button.
    await button.focus();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Schließen", exact: true }).first().click();
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
    // By mouse.
    await page.mouse.move(0, 0);
    await button.click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
  });

test("a dialog opened from a menu entry gives the focus back to the menu's button", async ({ page }) => {
  const { create } = await signedIn(page);
  await page.goto(`/#page=${await create("document", `Dialogtest ${Date.now()}`)}`);
  const button = page.getByRole("button", { name: "Seitenaktionen", exact: true });
  await expect(button).toBeVisible({ timeout: 20_000 });
  await button.click();
  await page.getByRole("menuitem", { name: "Umbenennen …", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("textbox").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(button).toBeFocused();
});

// Its field has the focus before the dialog watches over it; the menu that
// closes after that used to take it away, behind the open dialog.
for (const how of ["click", "Enter"] as const)
  test(`a dialog with a field opened from a sub-menu keeps the focus in the field (${how})`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "the sub-menu of a computer");
    const { create } = await signedIn(page);
    await page.goto(`/#page=${await create("document", `Dialogtest ${Date.now()}`)}`);
    const button = page.getByRole("button", { name: "Seitenaktionen", exact: true });
    await expect(button).toBeVisible({ timeout: 20_000 });
    await button.focus();
    await page.keyboard.press("Enter");
    const more = page.getByRole("menuitem", { name: "Mehr", exact: true });
    await more.focus();
    await page.keyboard.press("ArrowRight");
    const entry = page.getByRole("menuitem", { name: "Als Vorlage speichern …", exact: true });
    await expect(entry).toBeVisible();
    await entry.focus();
    await (how === "Enter" ? page.keyboard.press("Enter") : entry.click());
    const dialog = page.getByRole("dialog", { name: "Vorlage speichern" });
    await expect(dialog).toBeVisible();
    // The menu has gone and given its focus away.
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.waitForTimeout(400);
    await page.keyboard.type("Besprechung");
    await expect(dialog.getByRole("textbox", { name: "Name" })).toHaveValue("Besprechung");
    await page.keyboard.press("Escape");
  });

// A space's and a row's menu open at the pointer and hang on a hidden point.
test("a dialog from a menu that opens at the pointer gives the focus back to its button", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the sidebar's menu");
  await signedIn(page);
  await page.goto("/#home");
  const button = page.getByRole("button", { name: /^Bereich .* verwalten$/ }).first();
  for (const how of ["click", "Enter"] as const) {
    await button.focus();
    await (how === "Enter" ? page.keyboard.press("Enter") : button.click());
    const more = page.getByRole("menuitem", { name: "Mehr", exact: true });
    await more.focus();
    await page.keyboard.press("ArrowRight");
    await page.getByRole("menuitem", { name: "Als Markdown exportieren …", exact: true }).press("Enter");
    const dialog = page.getByRole("dialog", { name: "Bereich exportieren" });
    await expect(dialog).toBeVisible();
    // The closed menu looks a frame later whether the focus got lost.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(button, how).toBeFocused();
  }
});

test("a dialog whose field has the focus from the start gives it back to the text", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "⌘K on a keyboard");
  const { create } = await signedIn(page);
  await page.goto(`/#page=${await create("document", `Dialogtest ${Date.now()}`)}`);
  const text = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(text).toBeVisible({ timeout: 20_000 });
  await text.click();
  await page.keyboard.type("Vorher");
  const search = page.getByLabel("Suchen oder Befehl");
  await expect(async () => {
    if (!(await search.isVisible())) await page.keyboard.press("ControlOrMeta+k");
    await expect(search).toBeFocused({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(text).toBeFocused();
  await page.keyboard.type(" und nachher");
  await expect(text).toContainText("Vorher und nachher");
});

test("with its opener gone, a dialog gives the focus to the place before it", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "keyboard focus");
  const { create } = await signedIn(page);
  await page.goto(`/#page=${await create("database", `Dialogtest ${Date.now()}`)}`);
  const button = page.getByRole("button", { name: "Ansicht und Eigenschaften", exact: true }).first();
  await expect(button).toBeVisible({ timeout: 20_000 });
  // Something else in the same part of the page had the focus before.
  await button.focus();
  await page.keyboard.press("Shift+Tab");
  const before = await focused(page);
  expect(before).not.toBe("nothing");
  const opener = await button.elementHandle();
  await button.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  // Gone while the dialog is open, as the row it deletes.
  await opener!.evaluate((el) => ((el as HTMLElement).style.display = "none"));
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => focused(page)).toBe(before);
});

test("Tab stays in a study session, and its button has the focus again afterwards", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "keyboard focus");
  const { create, command } = await signedIn(page);
  const pageId = await create("database", `Dialogtest ${Date.now()}`);
  const db = (await (await page.request.get(`/api/pages/${pageId}`)).json()).database;
  await command({
    action: "database.update",
    pageId,
    version: db.version,
    fields: [
      { id: "title", name: "Wort", type: "text" },
      { id: "answer", name: "Übersetzung", type: "text" },
    ],
    views: [{ id: "study", name: "Lernen", type: "study", filters: [], sorts: [], default: true }],
  });
  await command({ action: "study.settings", pageId, settings: { version: 1, front: { field: "title" }, back: { field: "answer" } } });
  await command({ action: "row.create", pageId, cells: { title: "hola", answer: "hallo" } });
  await page.goto(`/#page=${pageId}`);
  const button = page.getByRole("button", { name: "Lernen starten" });
  await expect(button).toBeVisible({ timeout: 20_000 });
  await button.focus();
  await page.keyboard.press("Enter");
  const session = page.getByRole("dialog", { name: /^Lernen: / });
  await expect(session.locator(".study-front")).toContainText("hola");
  const inside = () => session.evaluate((el) => el.contains(document.activeElement));
  const stops = new Set<string>();
  for (const key of ["Tab", "Shift+Tab"])
    for (let i = 0; i < 15; i++) {
      await page.keyboard.press(key);
      expect(await inside(), `${key} ${i + 1}: ${await focused(page)}`).toBe(true);
      stops.add(await focused(page));
    }
  // It went round, not nowhere.
  expect(stops.size).toBeGreaterThan(2);
  // A menu of the session lies outside its element and keeps the focus.
  await session.getByRole("button", { name: "Kartenaktionen" }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect.poll(() => menu.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  // Back in the session, so that its keys work at once.
  await expect.poll(inside).toBe(true);
  await page.keyboard.press("Escape");
  await expect(session).toHaveCount(0);
  await expect(button).toBeFocused();
});

test("a menu opened in the navigation while it still slides in stays open", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "the navigation as a drawer");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const { create } = await signedIn(page);
  await page.goto(`/#page=${await create("document", `Dialogtest ${Date.now()}`)}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 20_000 });
  // A slow device: the app learns that the drawer is open only after the menu.
  await page.addStyleTag({ content: ".app-shell > .sidebar { transition: transform 2.5s linear !important; }" });
  await page.getByRole("navigation", { name: "Schnellnavigation" }).getByRole("button", { name: /^Navigation öffnen/ }).click();
  const button = page.locator(".sidebar [data-space-menu]").first();
  await button.evaluate((el: HTMLElement) => el.click());
  const menu = page.getByRole("menu", { name: /^Aktionen für / });
  await expect(menu).toBeVisible();
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(0);
  await expect(page.locator(".app-shell.nav-open")).toHaveCount(1);
  // The drawer takes the focus in the frame after that, if nothing has it.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(menu).toBeVisible();
  await expect(page.locator(".menu-sheet")).toBeFocused();
});
