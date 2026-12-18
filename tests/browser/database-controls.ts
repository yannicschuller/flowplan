import { expect, type Locator, type Page } from "@playwright/test";

// A database's controls on both screens. On phones a table view shows the
// phone tools (#1013, modules/databases/ui/database-phone.tsx): view chips instead of
// the tabs, one row of tools (Suchen, Filter, Sortieren, Gruppieren) whose
// sheets replace the toolbar's chips, and the round "+" instead of "Neu" –
// the table's own "Neue Zeile" stays. Other views keep the desktop's tabs
// and toolbar on phones too. The specs run with the real table on phones
// (playwright.config.ts).

// The views' tabs, or on a phone's table view its view chips: find a view
// in it by name, as before in `.database-tabs`.
export const viewTabs = (page: Page) => page.locator(".database-tabs, .phone-view-chips");

// The phone tools' row (only on a table view on a phone).
export const phoneToolRow = (page: Page) => page.getByRole("toolbar", { name: "Werkzeuge der Ansicht" });

// Whether the database shows the phone tools: waits until the database
// shows either kind of controls.
export async function showsPhoneTools(page: Page) {
  await expect(page.locator(".database-tabs, .phone-tool-row").first()).toBeVisible({ timeout: 30_000 });
  return (await page.locator(".phone-tool-row").count()) > 0;
}

// "Neu" in the toolbar; with the phone tools the table's "Neue Zeile" –
// both create a record and open it.
export async function newRecordButton(page: Page) {
  return (await showsPhoneTools(page))
    ? page.locator(".data-table").getByRole("button", { name: "Neue Zeile", exact: true })
    : page.getByRole("button", { name: "Neu", exact: true }).first();
}

// Searches the view: the toolbar's "Suchen" chip opens the field; with the
// phone tools the search sheet takes the text and closes with "Fertig".
export async function searchView(page: Page, text: string) {
  if (await showsPhoneTools(page)) {
    await phoneToolRow(page).locator(".phone-tool").first().click();
    const sheet = page.getByRole("dialog", { name: "Suchen" });
    await sheet.getByPlaceholder("Suchen …", { exact: true }).fill(text);
    await sheet.getByRole("button", { name: "Fertig", exact: true }).click();
    await expect(sheet).toHaveCount(0);
    return;
  }
  const field = page.getByPlaceholder("Suchen …", { exact: true });
  if (!(await field.isVisible())) await page.locator("button.toolbar-chip", { hasText: "Suchen" }).first().click();
  await expect(field).toBeVisible();
  await field.fill(text);
}

// Opens the advanced filter ("Filter bearbeiten"): from the toolbar's
// "Filtern" chip, with the phone tools from the filter sheet.
export async function openAdvancedFilter(page: Page) {
  if (await showsPhoneTools(page)) {
    await phoneToolRow(page).getByRole("button", { name: "Filter", exact: true }).click();
    // "Erweitert …" while nested groups filter the view, else the link below the conditions.
    await page.getByRole("dialog", { name: "Filter" }).getByRole("button", { name: /^Erweitert(er Filter mit Gruppen)? …$/ }).click();
  } else {
    await page.getByRole("button", { name: /^Filtern/ }).first().click();
    await page.getByRole("button", { name: "Erweitert …", exact: true }).first().click();
  }
}

// Opens the view `name`: its tab or chip, or the entry of "Weitere
// Ansichten" when the tabs ran out of room (phones show every view as a
// chip).
export async function openView(page: Page, name: string) {
  const shown = viewTabs(page).getByRole("button", { name, exact: true });
  const more = viewTabs(page).getByRole("button", { name: /^(Weitere Ansichten|More views)/ });
  await expect(shown.or(more).first()).toBeVisible({ timeout: 30_000 });
  // Already open: a tap on the current view's chip would open its menu.
  if ((await shown.isVisible()) && (await shown.getAttribute("aria-current")) === "true") return;
  if (await shown.isVisible()) await shown.click();
  else {
    await more.click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
}

// "Ansicht hinzufügen": the "+" after the tabs (a title) or after the
// phone's view chips (a label).
export const addViewButton = (page: Page) => viewTabs(page).getByRole("button", { name: /^(Ansicht hinzufügen|Add view)$/ });

// The menu of the view `name` (Umbenennen, Duplizieren, Ansicht löschen …):
// the tab's right-click menu, or on a phone's table view the sheet that a
// tap on the current view's chip opens. Its entries are menu items in both.
export async function openViewMenu(page: Page, name: string) {
  const view = viewTabs(page).getByRole("button", { name, exact: true });
  if (await showsPhoneTools(page)) {
    await openView(page, name);
    await expect(view).toHaveAttribute("aria-current", "true");
    await view.click();
    const sheet = page.getByRole("dialog", { name, exact: true });
    await expect(sheet).toBeVisible();
    return sheet;
  }
  await view.click({ button: "right" });
  const menu = page.getByRole("menu", { name: "Ansicht", exact: true });
  await expect(menu).toBeVisible();
  return menu;
}

// The pages of the view settings (modules/screens/ui/view-settings-panel.tsx):
// the row of the panel's front page that opens each, and the tab of the
// phone's dialog "Ansicht konfigurieren" that holds the same settings.
const settingsPages = {
  root: { row: "", tab: "Allgemein" },
  // The pixels of each column: the panel's "Weitere Einstellungen", the dialog's Spalten tab.
  columns: { row: "Weitere Einstellungen", tab: "Spalten" },
  layout: { row: "Layout", tab: "Allgemein" },
  properties: { row: "Sichtbarkeit der Eigenschaften", tab: "Spalten" },
  filter: { row: "Filter", tab: "Allgemein" },
  sort: { row: "Sortieren", tab: "Allgemein" },
  group: { row: "Gruppieren", tab: "Allgemein" },
  date: { row: "Datum", tab: "Datum" },
  more: { row: "Weitere Einstellungen", tab: "Allgemein" },
} as const;

// Opens the view settings at `section`: on a desktop the panel docked at the
// right (its front page, then the row of the section), on a phone the dialog
// (its tab). Returns what holds the controls: the panel, or the dialog.
export async function openViewSettings(page: Page, section: keyof typeof settingsPages = "more") {
  const phone = await page.evaluate(() => window.matchMedia("(max-width: 767.98px)").matches);
  await page.getByRole("button", { name: "Ansichtseinstellungen", exact: true }).first().click();
  if (phone) {
    const dialog = page.getByRole("dialog", { name: "Ansicht konfigurieren", exact: true });
    await expect(dialog).toBeVisible();
    if (settingsPages[section].tab !== "Allgemein") await dialog.getByRole("tab", { name: settingsPages[section].tab, exact: true }).click();
    return dialog;
  }
  const panel = page.getByRole("complementary", { name: "Ansichtseinstellungen", exact: true });
  await expect(panel).toBeVisible();
  if (section !== "root") await panel.getByRole("button", { name: new RegExp(`^${settingsPages[section].row}`) }).click();
  return panel;
}

// Closes what `openViewSettings` opened (the panel's own "Schließen", the dialog's).
export async function closeViewSettings(settings: Locator) {
  await settings.getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(settings).toBeHidden();
}

// Escape closes the view settings: on the panel's pages first back to its
// front page, then the panel; the phone's dialog closes at once.
export async function escapeViewSettings(page: Page, settings: Locator) {
  for (let step = 0; step < 2 && (await settings.isVisible()); step++) await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
}

// The grouping settings: the panel's Gruppieren page on a desktop; on a phone
// the Group tool of the phone tools or the Group chip, whose dialog is "Gruppierung".
export async function openGroupSettings(page: Page) {
  const phone = await page.evaluate(() => window.matchMedia("(max-width: 767.98px)").matches);
  if (!phone) return openViewSettings(page, "group");
  await page.getByRole("button", { name: /^Gruppieren/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "Gruppierung", exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

// Another page of the view settings that are open: the panel goes back to
// its front page and opens the row, the phone's dialog changes its tab.
export async function switchViewSettings(settings: Locator, section: keyof typeof settingsPages) {
  const back = settings.getByRole("button", { name: "Zurück", exact: true });
  if ((await settings.evaluate((el) => el.tagName)) !== "ASIDE") {
    await settings.getByRole("tab", { name: settingsPages[section].tab, exact: true }).click();
    return;
  }
  if (await back.count()) await back.click();
  if (section !== "root") await settings.getByRole("button", { name: new RegExp(`^${settingsPages[section].row}`) }).click();
}

// "Exportieren" or "Importieren" of a database: a button on phones and for
// readers (no "…" menu), else an entry of the toolbar's "Weitere Werkzeuge"
// menu that opens a submenu. Its items are menu items in both.
export async function openExportMenu(page: Page, name: "Exportieren" | "Importieren" = "Exportieren") {
  const button = page.getByRole("button", { name, exact: true });
  const tools = page.getByRole("button", { name: "Weitere Werkzeuge", exact: true });
  await expect(button.or(tools).first()).toBeVisible({ timeout: 30_000 });
  if (await button.count()) {
    await button.first().click();
    return;
  }
  await tools.click();
  await page.getByRole("menuitem", { name, exact: true }).click();
}
