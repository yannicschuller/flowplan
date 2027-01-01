import { test, expect, type Page } from "@playwright/test";
import { menuLevel } from "./page-top-bar";
import { withTaskFilters } from "./my-tasks-filters";

// Design review (vote feedback): the date range of "Meine Aufgaben" as a
// list of choices, "Gruppieren" in one tap, the page menu in sections,
// formatted footnotes and a drawn cover.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function signIn(page: Page) {
  if (process.env.TEST_ADMIN_EMAIL)
    await page.request.post("/api/auth/password", { headers: { origin }, data: { email: process.env.TEST_ADMIN_EMAIL, password: process.env.TEST_ADMIN_PASSWORD } });
  else await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const create = async (title: string, kind: "document" | "database") =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `${title} ${Date.now()}`, kind })).id as string;
  return { command, create };
}

// Since #612 the date range sits in "Filter" (a panel, on phones a sheet)
// as one of its choice groups; the line below it explains the choice.
test("my tasks: the date range is a choice in Filter, explained below it", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signIn(page);
  await page.goto("/#tasks");
  await withTaskFilters(page, async (filters) => {
    const range = filters.getByRole("radiogroup", { name: "Fälligkeit" });
    await expect(range.getByRole("radio")).toHaveCount(6);
    await expect(range.getByRole("radio", { name: "Beliebig" })).toBeChecked();
    await expect(filters.locator("#my-tasks-range-hint")).toHaveText("Mit und ohne Datum");
    // The six choices wrap inside the panel instead of widening it.
    const panel = (await filters.boundingBox())!;
    for (const label of await range.locator("label").all()) {
      const box = (await label.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(panel.x - 1);
      expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width + 1);
    }
    await range.locator("label", { hasText: "Überfällig" }).click();
    await expect(range.getByRole("radio", { name: "Überfällig" })).toBeChecked();
    await expect(filters.locator("#my-tasks-range-hint")).toHaveText("Fällig vor heute und noch offen");
  });
  // The choice shows as a chip below the row and is kept.
  await expect(page.getByRole("group", { name: "Gesetzte Filter" }).getByRole("button")).toHaveText(["Fällig: Überfällig"]);
  await expect(page.getByRole("button", { name: "Filter, 1 gesetzt" })).toBeVisible();
  await withTaskFilters(page, (filters) => expect(filters.getByRole("radiogroup", { name: "Fälligkeit" }).getByRole("radio", { name: "Überfällig" })).toBeChecked());
  expect(errors).toEqual([]);
});

test("a database groups with one tap on a property", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, create } = await signIn(page);
  const id = await create("Gruppen", "database");
  const read = async () => (await (await page.request.get(`/api/pages/${id}`)).json()).database;
  const database = await read();
  await command({
    action: "database.update",
    pageId: id,
    version: database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  for (const [title, status] of [["Eins", "Offen"], ["Zwei", "Erledigt"]]) await command({ action: "row.create", pageId: id, cells: { title, status } });
  await page.goto(`/#page=${id}`);
  await page.getByRole("button", { name: /^Gruppieren/ }).click();
  const panel = page.getByRole("dialog", { name: "Gruppierung", exact: true });
  await expect(panel.getByRole("radio", { name: "Keine Gruppierung", exact: true })).toBeChecked();
  // Before grouping only the choices; the options of a grouping follow.
  await expect(panel.getByLabel("Untergruppen nach", { exact: true })).toHaveCount(0);
  // The arrow keys only move, the grouping is saved for everyone: Enter chooses (#2024).
  await panel.getByRole("radio", { name: "Keine Gruppierung", exact: true }).focus();
  for (let i = 0; i < 5 && !(await panel.getByRole("radio", { name: "Status", exact: true }).evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("ArrowDown");
  await expect(panel.getByRole("radio", { name: "Status", exact: true })).toBeFocused();
  await expect(panel.getByRole("radio", { name: "Keine Gruppierung", exact: true })).toBeChecked();
  expect((await read()).views[0].groupBy || "").toBe("");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await read()).views[0].groupBy).toBe("status");
  await expect(panel.getByRole("radio", { name: "Status", exact: true })).toBeChecked();
  await expect(panel.getByRole("checkbox", { name: "Leere Gruppen ausblenden" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("rowgroup", { name: "Gruppe Offen", exact: true })).toBeVisible();
  // And back in one tap.
  await page.getByRole("button", { name: /^Gruppieren/ }).click();
  await panel.getByRole("radio", { name: "Keine Gruppierung", exact: true }).click();
  await expect.poll(async () => (await read()).views[0].groupBy || "").toBe("");
  expect(errors).toEqual([]);
});

test("the page menu is grouped in labelled sections, appearance as a submenu", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { create } = await signIn(page);
  const id = await create("Menü", "document");
  await page.goto(`/#page=${id}`);
  await page.locator(".ProseMirror").first().waitFor();
  await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
  const menu = page.getByRole("menu").last();
  // The same first entries as in the page tree's own menu.
  const first = info.project.name === "mobile" ? ["Teilen", "Lesemodus", "Umbenennen …", "Verschieben …"] : ["Zu Favoriten", "Teilen …", "Link kopieren", "Umbenennen …", "Verschieben …", "Duplizieren", "Exportieren …"];
  expect((await menu.getByRole("menuitem").allInnerTexts()).slice(0, first.length)).toEqual(first);
  // The first level ends with the trash, in sight without scrolling.
  if (info.project.name !== "mobile") expect((await menu.getByRole("menuitem").allInnerTexts()).slice(first.length)).toEqual(["Darstellung", "Mehr", "In den Papierkorb"]);
  await expect(page.getByRole("menuitem", { name: "In den Papierkorb" })).toBeInViewport({ ratio: 1 });
  await menuLevel(page);
  for (const name of ["Bearbeiten", "Teilen & Export", "Ansicht", "Verwaltung"]) await expect(menu.getByRole("group", { name, exact: true })).toBeVisible();
  await expect(menu.getByRole("group", { name: "Bearbeiten", exact: true }).getByRole("menuitem", { name: "Als Vorlage speichern …" })).toBeVisible();
  await expect(menu.getByRole("group", { name: "Teilen & Export", exact: true }).getByRole("menuitem", { name: "Drucken / PDF" })).toBeVisible();
  await expect(menu.getByRole("group", { name: "Verwaltung", exact: true }).getByRole("menuitem", { name: "Versionsverlauf" })).toBeVisible();
  if (info.project.name === "mobile") await menu.getByRole("menuitem", { name: "Zurück", exact: true }).click();
  else await page.keyboard.press("ArrowLeft");
  await expect(menu.getByRole("menuitem", { name: "In den Papierkorb" })).toBeVisible();
  if (info.project.name === "mobile") {
    // The sheet: appearance is a level of its own.
    await menuLevel(page, "Darstellung");
    await expect(menu.getByRole("menuitem", { name: "Seitensymbol ändern …" })).toBeVisible();
  } else {
    // A submenu: closed at first, opened with the right arrow.
    await expect(page.getByRole("menuitem", { name: "Seitensymbol ändern …" })).toHaveCount(0);
    const appearance = menu.getByRole("menuitem", { name: "Darstellung", exact: true });
    await appearance.focus();
    await page.keyboard.press("ArrowRight");
    const sub = page.getByRole("menu").last();
    await expect(sub.getByRole("menuitem", { name: "Seitensymbol ändern …" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(sub.getByRole("menuitem", { name: "Cover ändern …" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Cover auswählen" })).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test("footnotes take bold, italic, code and links – never HTML", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Keyboard test on the desktop.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => {
    errors.push(`dialog: ${d.message()}`);
    void d.dismiss();
  });
  const { create } = await signIn(page);
  const id = await create("Formatierte Fußnoten", "document");
  await page.goto(`/#page=${id}`);
  const editor = page.locator(".ProseMirror").first();
  await editor.click();
  await page.keyboard.type("Behauptung");
  await page.keyboard.press("Control+Alt+f");
  const dialog = page.getByRole("dialog", { name: "Fußnote einfügen" });
  await expect(dialog).toContainText("**fett**, *kursiv*, `Code` und Links");
  const note = '**Wichtig** laut *Studie* `x < y` [Seite 4](https://example.test/s4) <img src=x onerror="alert(1)">';
  await dialog.getByLabel("Text der Fußnote").fill(note);
  await dialog.getByRole("button", { name: "Einfügen" }).click();
  const marker = editor.locator("sup.footnote-ref");
  await expect(marker).toHaveAttribute("data-footnote", note);
  // The tooltip without the marks.
  await expect(marker).toHaveAttribute("title", 'Wichtig laut Studie x < y Seite 4 (https://example.test/s4) <img src=x onerror="alert(1)">');
  const item = editor.locator("section.footnotes li .footnote-text");
  await expect(item.locator("strong")).toHaveText("Wichtig");
  await expect(item.locator("em")).toHaveText("Studie");
  await expect(item.locator("code")).toHaveText("x < y");
  await expect(item.locator("a")).toHaveAttribute("href", "https://example.test/s4");
  await expect(item.locator("a")).toHaveText("Seite 4");
  await expect(item.locator("img")).toHaveCount(0);
  await expect(item).toContainText('<img src=x onerror="alert(1)">');
  expect(errors).toEqual([]);
});

test("a cover can be drawn, saved and drawn on again", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Drawn with the mouse.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { create } = await signIn(page);
  const id = await create("Gezeichnetes Cover", "document");
  await page.goto(`/#page=${id}`);
  await page.locator(".ProseMirror").first().waitFor();
  const openCovers = async () => {
    await page.getByRole("button", { name: "Seitenaktionen" }).first().click();
    await page.getByRole("menuitem", { name: "Darstellung", exact: true }).click();
    // Over to the submenu the way a hand moves.
    const item = page.getByRole("menuitem", { name: "Cover ändern …" });
    const box = (await item.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 12 });
    await item.click();
    return page.getByRole("dialog", { name: "Cover auswählen" });
  };
  let picker = await openCovers();
  await picker.getByRole("button", { name: "Zeichnen", exact: true }).click();
  const draw = page.getByRole("dialog", { name: "Cover zeichnen" });
  const save = draw.getByRole("button", { name: "Als Cover speichern" });
  await expect(save).toBeDisabled();
  const surface = draw.locator(".cover-draw-surface");
  const box = (await surface.boundingBox())!;
  // The canvas keeps the drawing's proportions (3 : 1).
  expect(Math.abs(box.width / box.height - 3)).toBeLessThan(0.1);
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x + box.width * (0.2 + i * 0.05), box.y + box.height * (0.5 + (i % 2 ? 0.2 : -0.2)), { steps: 2 });
  await page.mouse.up();
  await expect(save).toBeEnabled();
  await save.click();
  await expect(draw).toHaveCount(0);
  // The upload is chosen in the cover dialog; saving makes it the cover.
  await expect(picker.locator(".cover-preview img")).toBeVisible();
  await expect(picker.getByRole("button", { name: "Zeichnung bearbeiten" })).toBeVisible();
  await picker.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect
    .poll(async () => String((await (await page.request.get(`/api/pages/${id}`)).json()).page.cover || ""))
    .toMatch(/^\/api\/files\//);
  const cover = String((await (await page.request.get(`/api/pages/${id}`)).json()).page.cover);
  const png = await (await page.request.get(cover)).body();
  expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
  expect(png.includes(Buffer.from("iTXtflowplan-ink"))).toBe(true);
  // Opened again: the strokes are back on the canvas.
  picker = await openCovers();
  await picker.getByRole("button", { name: "Zeichnung bearbeiten" }).click();
  const again = page.getByRole("dialog", { name: "Cover-Zeichnung bearbeiten" });
  await expect(again.getByRole("button", { name: "Als Cover speichern" })).toBeEnabled();
  await expect(again.locator(".cover-draw-surface path").first()).toBeAttached();
  await again.getByRole("button", { name: "Abbrechen" }).click();
  await expect(again).toHaveCount(0);
  expect(errors).toEqual([]);
});
