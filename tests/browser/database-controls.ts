import { expect, type Locator, type Page } from "@playwright/test";
import { arrived, press } from "./phone-bar";

// A database's controls on both screens. On phones every view of a database
// page shows the phone tools (#1013, #1605, components/database-phone.tsx):
// view chips instead of the tabs, one row of tools (Suchen, Filter,
// Sortieren, Gruppieren) whose sheets replace the toolbar's chips, and the
// bottom bar's "+" instead of "Neu" (#1606) – the table's own "Neuer Eintrag"
// stays. The specs run with the real table on phones (playwright.config.ts).

// The views' tabs, or on a phone its view chips: find a view
// in it by name, as before in `.database-tabs`.
export const viewTabs = (page: Page) => page.locator(".database-tabs, .phone-view-chips");

// The phone tools' row (only on a phone).
export const phoneToolRow = (page: Page) => page.getByRole("toolbar", { name: "Werkzeuge der Ansicht" });

// Whether the database shows the phone tools: waits until the database
// shows either kind of controls.
export async function showsPhoneTools(page: Page) {
  await expect(page.locator(".database-tabs, .phone-tool-row").first()).toBeVisible({ timeout: 30_000 });
  return (await page.locator(".phone-tool-row").count()) > 0;
}

// "Neu" in the toolbar; with the phone tools the table's "Neuer Eintrag" –
// both create a record and open it.
export async function newRecordButton(page: Page) {
  return (await showsPhoneTools(page))
    ? page.locator(".data-table tfoot").getByRole("button", { name: "Neuer Eintrag", exact: true })
    : page.getByRole("button", { name: "Neu", exact: true }).first();
}

// The phone's one "+" (#1606), in the bottom bar: on a database it opens
// "Neuer Eintrag" (quick add).
export const phoneNewRecord = (page: Page) => page.locator(".mobile-tab-bar").getByRole("button", { name: "Neuer Eintrag", exact: true });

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

// A database inside a page (`block`): on phones its tools are one row beside
// the tabs (#2063, components/database-phone-embed.tsx), sort, filter, group
// and properties behind "Ansicht".
export const embedTools = (block: Locator) => block.getByRole("group", { name: "Werkzeuge der Ansicht" });
export async function openEmbedTool(page: Page, block: Locator, name: RegExp) {
  await embedTools(block).getByRole("button", { name: /^Ansicht/ }).click();
  await page.getByRole("menuitem", { name }).click();
}

// The advanced filter of a database inside a page.
export async function openEmbedAdvancedFilter(page: Page, block: Locator) {
  await expect(block.locator(".database-tab-tools")).toBeVisible();
  if (await embedTools(block).count()) {
    await openEmbedTool(page, block, /^Filtern/);
    const sheet = await arrived(page.getByRole("dialog", { name: "Filter", exact: true }));
    await press(sheet.getByRole("button", { name: /^Erweitert(er Filter mit Gruppen)? …$/ }));
  } else {
    await block.getByRole("button", { name: /^Filtern/ }).click();
    await press(await arrived(block.getByRole("button", { name: "Erweitert …", exact: true })));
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
// the tab's right-click menu, or on a phone the sheet that a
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
