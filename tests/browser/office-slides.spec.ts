import { readFileSync } from "node:fs";
import { test, expect, type Browser, type Locator, type Page } from "@playwright/test";
import { movesWithArrows } from "./bar-keys";

// The presentation editor (#1664): a presentation made in a folder opens in
// Flowplan's own editor, takes a title and a second slide, keeps both after a
// reload, somebody else sees and changes it at the same time, and presenting
// shows the slides without the notes.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const room = (tab: Page) => tab.locator(".os-room");
const title = (tab: Page) => room(tab).locator('.os-el[data-el]').first();
const editor = (tab: Page) => tab.getByRole("textbox", { name: "Text der Folie" });

async function ready(tab: Page) {
  await expect(room(tab).locator(".os-slide")).toBeVisible({ timeout: 30_000 });
}
async function write(tab: Page, into: Locator, text: string) {
  await into.click();
  // An empty title opens with the first click, a written one with the second
  // (into the frame that then lies over it).
  if (!(await editor(tab).isVisible())) await into.click({ force: true });
  await expect(editor(tab)).toBeFocused();
  await tab.keyboard.press("End");
  await tab.keyboard.type(text);
  await tab.keyboard.press("Escape");
}
// The same account in a browser of its own.
async function visitor(browser: Browser, page: Page) {
  const context = await browser.newContext({ baseURL: origin, locale: "de-DE", viewport: page.viewportSize() });
  await context.request.post("/api/auth/demo", { headers: { origin } });
  return await context.newPage();
}

test("a presentation: made in a folder, written by two people, presented", async ({ page, browser }, info) => {
  test.setTimeout(120_000);
  page.context().setDefaultTimeout(15_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "folder", title: `Folien ${info.project.name}${Date.now()}` });
  const errors: string[] = [];
  page.context().on("weberror", (e) => errors.push(e.error().message));
  const outside: string[] = [];
  page.context().on("request", (r) => {
    if (/^https?:/.test(r.url()) && !r.url().startsWith(origin)) outside.push(r.url());
  });

  await page.goto(`/#page=${id}`);
  await page.getByRole("button", { name: "Neue Office-Datei" }).click();
  await page.getByRole("menuitem", { name: "Präsentation" }).click();
  await page.getByRole("dialog").getByRole("textbox").fill("Planung");
  await page.getByRole("dialog").getByRole("button", { name: "Erstellen" }).click();
  // It opens in the area next to the sidebar.
  const tab = page;
  await expect(tab).toHaveURL(/#office\//);
  await expect(tab.getByRole("heading", { name: "Planung.pptx" })).toBeVisible();
  await ready(tab);

  await write(tab, title(tab), "Unser Plan");
  await tab.getByRole("button", { name: "Neue Folie" }).click();
  await tab.getByRole("menuitem", { name: "Titel und Inhalt" }).click();
  await expect(tab.locator(".os-slide-button")).toHaveCount(2);
  await write(tab, title(tab), "Zweite Folie");
  await tab.getByLabel("Notizen zu dieser Folie").fill("Nur für mich");
  await tab.screenshot({ path: `test-results/office-slides/editor-${info.project.name}.png` });
  expect(await tab.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(tab.getByText("Gespeichert", { exact: true })).toBeAttached({ timeout: 30_000 });

  await tab.reload();
  await ready(tab);
  await expect(room(tab)).toContainText("Unser Plan");
  await tab.locator(".os-slide-button").nth(1).click();
  await expect(room(tab)).toContainText("Zweite Folie");
  await expect(tab.getByLabel("Notizen zu dieser Folie")).toHaveValue("Nur für mich");

  // Somebody else has it open too: each sees what the other writes.
  const other = await visitor(browser, page);
  await other.goto(tab.url());
  await ready(other);
  await expect(room(other)).toContainText("Unser Plan");
  await write(other, title(other), " für alle");
  await tab.locator(".os-slide-button").first().click();
  await expect(room(tab)).toContainText("Unser Plan für alle");
  await other.context().close();

  await tab.getByRole("button", { name: "Präsentieren", exact: true }).click();
  const show = tab.locator(".os-present");
  await expect(show).toContainText("Unser Plan für alle");
  await tab.keyboard.press("ArrowRight");
  await expect(show).toContainText("Zweite Folie");
  await expect(show).not.toContainText("Nur für mich");
  await tab.keyboard.press("Escape");
  await expect(show).toHaveCount(0);

  expect(errors).toEqual([]);
  expect(outside).toEqual([]);
  await command({ action: "page.delete", pageId: id });
});

// A presentation of its own, open in the editor.
async function made(page: Page, name: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "folder", title: `${name} ${Date.now()}` });
  const file = await page.request.post("/api/office/new", { headers: { origin }, data: { pageId: id, kind: "slides", name } });
  expect(file.ok(), await file.text()).toBe(true);
  await page.goto(`/#office/${(await file.json()).id}`);
  await ready(page);
  return { tidy: () => command({ action: "page.delete", pageId: id }), folder: id as string };
}
async function twoSlides(tab: Page) {
  await write(tab, title(tab), "Erste Folie");
  await tab.getByLabel("Notizen zu dieser Folie").fill("Alle begrüßen");
  await tab.getByRole("button", { name: "Neue Folie" }).click();
  await tab.getByRole("menuitem", { name: "Titel und Inhalt" }).click();
  await write(tab, title(tab), "Zweite Folie");
  await tab.locator(".os-slide-button").first().click();
  await expect(room(tab)).toContainText("Erste Folie");
}

test("presenting with the notes: a second window on a computer, below the slide on a phone", async ({ page, isMobile }) => {
  test.setTimeout(90_000);
  const { tidy } = await made(page, "Referentenansicht");
  await twoSlides(page);
  const show = page.locator(".os-present"),
    count = show.locator(".os-present-bar > span");
  const beside = page.getByRole("button", { name: "Mit Referentenansicht präsentieren" });
  if (isMobile) {
    await expect(beside).toHaveCount(0);
    await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
    await expect(show).not.toContainText("Alle begrüßen");
    await show.getByRole("button", { name: "Notizen" }).click();
    await expect(show.getByRole("region", { name: "Notizen" })).toContainText("Alle begrüßen");
    await show.getByRole("button", { name: "Präsentation beenden" }).click();
    return void (await tidy());
  }
  const [view] = await Promise.all([page.context().waitForEvent("page"), beside.click()]);
  await expect(view.getByRole("region", { name: "Aktuelle Folie" })).toContainText("Erste Folie", { timeout: 20_000 });
  await expect(view.getByRole("region", { name: "Nächste Folie" })).toContainText("Zweite Folie");
  await expect(view.getByRole("region", { name: "Notizen" })).toContainText("Alle begrüßen");
  await expect(show).not.toContainText("Alle begrüßen");
  // Both ways.
  await view.getByRole("button", { name: "Weiter" }).click();
  await expect(count).toHaveText("2 / 2");
  await page.keyboard.press("ArrowLeft");
  await expect(view.getByText("Folie 1 von 2")).toBeVisible();
  await view.getByRole("button", { name: "Zeit zurücksetzen" }).click();
  await expect(view.getByRole("timer")).toHaveText(/^00:0\d$/);
  await Promise.all([view.waitForEvent("close"), view.getByRole("button", { name: "Beenden" }).click()]);
  await expect(show).toHaveCount(0);

  // No second window: it says so, and the presentation runs.
  await page.evaluate(() => void (window.open = () => null));
  await beside.click();
  await expect(show.getByRole("alert")).toContainText("Erlaube Pop-ups", { timeout: 10_000 });
  await show.getByRole("button", { name: "Ohne weitermachen" }).click();
  await page.keyboard.press("ArrowRight");
  await expect(count).toHaveText("2 / 2");
  await page.keyboard.press("Escape");
  await expect(show).toHaveCount(0);
  await tidy();
});

test("transitions: chosen for a slide, for all of them, taken back and played", async ({ page }) => {
  test.setTimeout(90_000);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const { tidy } = await made(page, "Übergänge");
  await twoSlides(page);
  const menu = page.getByRole("button", { name: "Übergang zu dieser Folie" });
  const entry = (name: string) => page.getByRole("menuitem", { name });
  // Nothing on the slide is chosen: the bar is the slide's.
  await room(page).focus();
  await page.keyboard.press("Escape");
  await menu.click();
  const kind = (name: string) => page.getByRole("menuitemradio", { name });
  await kind("Schieben").click();
  await menu.click();
  await expect(kind("Schieben")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("menuitemradio", { checked: true })).toHaveCount(1);
  await entry("Für alle Folien übernehmen").click();
  await menu.click();
  await expect(entry("Für alle Folien übernehmen")).toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);

  const screen = page.locator(".os-present .os-screen");
  const played = () =>
    page.evaluate(() => {
      const seen = ((window as unknown as { seen: string[] }).seen = [] as string[]);
      document.addEventListener("animationstart", (e) => seen.push(e.animationName));
    });
  await played();
  await page.getByRole("button", { name: "Präsentieren", exact: true }).click();
  await page.keyboard.press("ArrowRight");
  await expect(screen).toContainText("Zweite Folie");
  await expect(screen.locator(".os-layer")).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toContain("os-push-in");
  await page.keyboard.press("Escape");

  // For all in one step back; the first slide still has its own.
  await page.getByRole("button", { name: "Rückgängig" }).click();
  await page.locator(".os-slide-button").nth(1).click();
  await menu.click();
  await expect(entry("Für alle Folien übernehmen")).not.toHaveAttribute("aria-disabled", "true");
  await page.keyboard.press("Escape");
  await tidy();
});

test("a new presentation starts with a status report, chosen where it is named", async ({ page }) => {
  test.setTimeout(90_000);
  const { tidy, folder } = await made(page, "Bericht");
  await page.goto(`/#page=${folder}`);
  await page.getByRole("button", { name: "Neue Office-Datei" }).click();
  await page.getByRole("menuitem", { name: "Präsentation" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: "Leer" })).toBeChecked();
  await dialog.getByText("Statusbericht", { exact: true }).click();
  // The name goes along as long as nobody typed one.
  await expect(dialog.getByRole("textbox")).toHaveValue("Statusbericht");
  await dialog.getByRole("button", { name: "Erstellen" }).click();
  await expect(page).toHaveURL(/#office\//);
  await ready(page);
  await expect(page.locator(".os-slide-button")).toHaveCount(6);
  await expect(room(page)).toContainText("Statusbericht");
  await tidy();
});

test("a presentation downloads as pictures and as pages for a PDF", async ({ page }, info) => {
  test.setTimeout(120_000);
  page.context().setDefaultTimeout(15_000);
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, parentId: null, kind: "folder", title: `Export ${info.project.name}${Date.now()}` });
  const made = await page.request.post("/api/office/new", { headers: { origin }, data: { pageId: id, kind: "slides", name: "Planung" } });
  expect(made.ok(), await made.text()).toBe(true);
  // Nothing goes to a printer.
  await page.addInitScript(() => {
    window.print = () => {};
  });
  await page.goto(`/#office/${((await made.json()) as { id: string }).id}`);
  await ready(page);
  const pick = async (item: RegExp) => {
    await page.getByRole("button", { name: "Herunterladen" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
  const file = async (item: RegExp) => {
    const download = page.waitForEvent("download", { timeout: 30_000 });
    await pick(item);
    const got = await download;
    return { name: got.suggestedFilename(), data: readFileSync((await got.path())!) };
  };

  await write(page, title(page), "Unser Plan");
  const one = await file(/^Bilder der Folien/);
  expect(one.name).toBe("Planung.png");
  expect([one.data.readUInt32BE(16), one.data.readUInt32BE(20)]).toEqual([1920, 1080]);
  await page.getByRole("button", { name: "Neue Folie" }).click();
  await page.getByRole("menuitem", { name: "Titel und Inhalt" }).click();
  await expect(page.locator(".os-slide-button")).toHaveCount(2);
  const both = await file(/^Bilder der Folien/);
  expect(both.name).toBe("Planung.zip");
  for (const name of ["Folie 1.png", "Folie 2.png"]) expect(both.data.toString("latin1")).toContain(name);
  await pick(/^PDF/);
  const leaves = page.frameLocator("iframe.print-frame").locator(".print-leaf");
  await expect(leaves).toHaveCount(2, { timeout: 30_000 });
  await expect(leaves.first()).toContainText("Unser Plan");
  await command({ action: "page.delete", pageId: id });
});

test("a slide dragged above the first one in a single move goes there", async ({ page, isMobile }) => {
  test.skip(isMobile, "The slides are dragged with the mouse; on a phone their menu moves them.");
  test.setTimeout(90_000);
  const { tidy } = await made(page, "Reihenfolge");
  await twoSlides(page);
  const slides = page.locator(".os-slide-button");
  await expect(slides.nth(1)).toHaveAccessibleName("Folie 2: Zweite Folie");
  const first = (await slides.nth(0).boundingBox())!,
    second = (await slides.nth(1).boundingBox())!;
  await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2);
  await page.mouse.down();
  // One event, and it is outside every slide already.
  await page.mouse.move(first.x + first.width / 2, first.y - 4);
  await page.mouse.up();
  await expect(slides.nth(0)).toHaveAccessibleName("Folie 1: Zweite Folie");
  await expect(slides.nth(1)).toHaveAccessibleName("Folie 2: Erste Folie");
  await tidy();
});

test("the tools and their menus with the arrow keys, which then leave the slides alone", async ({ page, isMobile }) => {
  test.skip(isMobile, "a keyboard");
  test.setTimeout(90_000);
  const { tidy } = await made(page, "Tasten");
  await twoSlides(page);
  await page.locator(".os-slide-button").first().click();
  await room(page).focus();
  await page.keyboard.press("Escape");
  const insert = page.getByRole("toolbar", { name: "Einfügen und Ansicht" });
  await movesWithArrows(insert, "Textfeld", "Bild");
  await movesWithArrows(page.getByRole("toolbar", { name: "Folie", exact: true }), "Folie duplizieren", "Folie ausblenden");

  // A table's size: to the side a column, down a row.
  await insert.getByRole("button", { name: "Tabelle" }).focus();
  await page.keyboard.press("Enter");
  const size = (rows: number, columns: number) => page.getByRole("menuitem", { name: `${rows} Zeilen, ${columns} Spalten` });
  await expect(size(1, 1)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await expect(size(2, 2)).toBeFocused();
  await page.keyboard.press("Escape");
  // In a list of entries there is nothing to the side.
  await insert.getByRole("button", { name: "Linie" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Linie" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await expect(page.locator(".os-slide-button").first()).toHaveAttribute("aria-current", /.+/);
  await tidy();
});

test("on a phone Delete slide is in view beside the scrolling tools", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Phones only.");
  test.setTimeout(90_000);
  const { tidy } = await made(page, "Folie weg");
  await twoSlides(page);
  // Nothing on the slide is chosen: the bar is the slide's.
  await room(page).focus();
  await page.keyboard.press("Escape");
  const remove = page.getByRole("button", { name: "Folie löschen", exact: true });
  await expect(remove).toBeInViewport({ ratio: 1 });
  await remove.click();
  await expect(page.locator(".os-slide-button")).toHaveCount(1);
  await tidy();
});
