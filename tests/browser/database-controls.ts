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

// The "+" at the end of a table's header opens the type popover; a type with
// settings of its own (Relation, Rollup, Formel, ID) goes on in the property
// dialog with that type chosen, any other type adds the property at once.
export async function chooseNewPropertyType(page: Page, type: string) {
  await page.getByRole("button", { name: "Eigenschaft hinzufügen", exact: true }).first().click();
  await page.getByRole("dialog", { name: "Eigenschaft hinzufügen", exact: true }).getByRole("button", { name: type, exact: true }).click();
}

// "Neue Zeile" in a table: the new row's title is typed in place. Escape
// ends the edit and keeps the title, so the row shows as a plain row.
export async function endInlineTitle(page: Page) {
  const title = page.locator(".data-table tbody tr[data-row-id] td input:not([type=\"checkbox\"])").first();
  await expect(title).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(title).toHaveCount(0);
}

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

// Adds a view of a type: a popover at the "+" (a click adds it at once, named
// after its type), on a phone the dialog "Ansicht hinzufügen" (type and name,
// here the type's name too). `add` is the "+" button.
export async function addViewOfType(page: Page, add: Locator, label: string) {
  await add.click();
  const dialog = page.getByRole("dialog", { name: "Ansicht hinzufügen", exact: true });
  const item = page.getByRole("menuitem", { name: new RegExp(`^${label}`) });
  await expect(dialog.or(item)).toBeVisible();
  if (await item.isVisible()) {
    await item.click();
    return;
  }
  await dialog.getByLabel("Name", { exact: true }).fill(label);
  await dialog.getByRole("radio", { name: new RegExp(`^${label}`) }).check();
  await dialog.getByRole("button", { name: "Ansicht erstellen", exact: true }).click();
}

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

// A board's "Neue Gruppe": the Group chip's panel ends with the list of the
// columns and its "Neue Gruppe" row (the board's own quiet "Neue Gruppe"
// after the last column does the same).
export async function openNewBoardGroup(page: Page) {
  await page.getByRole("button", { name: /^Gruppieren/ }).first().click();
  await page.locator(".chip-popover").getByRole("button", { name: "Neue Gruppe", exact: true }).click();
}
export async function addBoardGroup(page: Page, name: string) {
  await openNewBoardGroup(page);
  await page.getByLabel("Name der neuen Gruppe").fill(name);
  await page.getByLabel("Name der neuen Gruppe").press("Enter");
  await expect(page.getByRole("region", { name: `Gruppe ${name}` })).toBeVisible();
  await closeChipPanel(page);
}
// Escape closes a toolbar chip's panel once the focus is back in it (a saved
// "Neue Gruppe" form goes away and the panel takes the focus back).
export async function closeChipPanel(page: Page) {
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest(".chip-popover"))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.locator(".chip-popover")).toHaveCount(0);
}
