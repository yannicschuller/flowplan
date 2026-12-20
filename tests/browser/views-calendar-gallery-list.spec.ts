import { test, expect, type Page } from "@playwright/test";
import { openView } from "./database-controls";

test.use({ timezoneId: "UTC" });
test.describe.configure({ timeout: 150_000 });

// One database with a calendar, a grouped gallery, a list and a board.
async function fixture(page: Page, project: string, multi = false) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const created = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Ansichten ${project} ${Date.now()}`,
    kind: "database",
  });
  const pageId: string = created.id;
  const read = async () => (await page.request.get(`/api/pages/${pageId}`)).json();
  const month = new Date().toISOString().slice(0, 7);
  const grouping = multi ? { groupBy: "team", subGroupBy: "prio", groupLevels: ["status"] } : {};
  await command({
    action: "database.update",
    pageId,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: multi ? "multiselect" : "select", options: ["Offen", "Erledigt"] },
      { id: "team", name: "Team", type: "select", options: ["West"] },
      { id: "prio", name: "Prio", type: "select", options: ["Hoch"] },
      { id: "start", name: "Beginn", type: "date" },
      { id: "end", name: "Ende", type: "date" },
    ],
    views: [
      { id: "cal", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "start", endDateField: "end", calendar: { mode: "month", timeZone: "UTC" } },
      { id: "gal", name: "Galerie", type: "gallery", filters: [], sorts: [], groupBy: "status" },
      { id: "list", name: "Liste", type: "list", filters: [], sorts: [], ...grouping },
      { id: "board", name: "Board", type: "board", filters: [], sorts: [], groupBy: "status", ...grouping },
    ],
  });
  await command({ action: "row.create", pageId, cells: { title: "Workshop", team: "West", prio: "Hoch", status: multi ? ["Offen", "Erledigt"] : "Offen", start: `${month}-10`, end: `${month}-12` } });
  await command({ action: "row.create", pageId, cells: { title: "Abnahme", status: multi ? ["Erledigt"] : "Erledigt", start: `${month}-20` } });
  return { pageId, month, read, command, cleanup: () => command({ action: "page.delete", pageId }) };
}

test("calendar: a bar over several days, + on a day and Termin bearbeiten from the record menu", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The month's + and right-click are for a mouse.");
  const f = await fixture(page, info.project.name);
  try {
    await page.goto(`/#page=${f.pageId}`);
    await expect(page.locator(".calendar-view")).toBeVisible({ timeout: 60_000 });
    // Three days, one bar: the title only where it starts.
    const chips = page.locator(".calendar-chip.calendar-span").filter({ has: page.locator(".calendar-event", { hasText: "Workshop" }) });
    await expect(chips).toHaveCount(3);
    await expect(page.locator(`.calendar-day[data-day="${f.month}-11"] .calendar-chip.continues`)).toHaveCount(1);
    // The day's + creates a record on that day.
    const day = page.locator(`.calendar-day[data-day="${f.month}-15"]`);
    await day.hover();
    await day.getByRole("button", { name: /^Neuer Eintrag am / }).click();
    await expect
      .poll(async () => (await f.read()).rows.filter((r: { cells: { start?: string } }) => r.cells.start === `${f.month}-15`).length)
      .toBe(1);
    await page.keyboard.press("Escape");
    // Right-click → Termin bearbeiten … opens the date dialog.
    await page.locator(`.calendar-day[data-day="${f.month}-20"] .calendar-event`, { hasText: "Abnahme" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Termin bearbeiten …" }).click();
    await expect(page.getByRole("dialog", { name: "Termin bearbeiten" })).toBeVisible();
  } finally {
    await f.cleanup();
  }
});

test("gallery groups, the + Neu card, renaming in the list and the board's group menu", async ({ page }, info) => {
  const f = await fixture(page, info.project.name);
  try {
    await page.goto(`/#page=${f.pageId}`);
    await expect(page.locator(".calendar-view")).toBeVisible({ timeout: 60_000 });
    await openView(page, "Galerie");
    // A section per status, each ending in a new card.
    const sections = page.locator(".gallery-group");
    await expect(sections.filter({ hasText: "Offen" }).locator(".gallery-new-card")).toBeVisible();
    const done = sections.filter({ hasText: "Erledigt" });
    await done.locator(".gallery-new-card").click();
    await expect
      .poll(async () => (await f.read()).rows.filter((r: { cells: { status?: string } }) => r.cells.status === "Erledigt").length)
      .toBe(2);
    await page.keyboard.press("Escape");

    if (info.project.name !== "desktop") return;
    // The list's pencil renames in place; Escape keeps the old title.
    await openView(page, "Liste");
    const id = (await f.read()).rows.find((r: { cells: { title?: string } }) => r.cells.title === "Workshop").id;
    const row = page.locator(`.record-list-item[data-row-id="${id}"]`);
    await row.hover();
    await row.getByRole("button", { name: "Eintrag umbenennen: Workshop" }).click();
    const title = row.getByLabel("Titel des Eintrags");
    await title.fill("Verworfen");
    await title.press("Escape");
    await expect(row.getByLabel("Titel des Eintrags")).toHaveCount(0);
    await row.hover();
    await row.getByRole("button", { name: "Eintrag umbenennen: Workshop" }).click();
    await row.getByLabel("Titel des Eintrags").fill("Workshop 2");
    await row.getByLabel("Titel des Eintrags").press("Enter");
    await expect.poll(async () => (await f.read()).rows.some((r: { cells: { title?: string } }) => r.cells.title === "Workshop 2")).toBe(true);

    // The board's … menu hides the counts and colours the option.
    await openView(page, "Board");
    const column = page.getByRole("region", { name: "Gruppe Offen" });
    await expect(column).toBeVisible();
    await column.getByRole("button", { name: "Menü der Gruppe Offen" }).click();
    await page.getByRole("menuitem", { name: "Anzahl ausblenden" }).click();
    await expect.poll(async () => (await f.read()).database.views.find((v: { id: string }) => v.id === "board").groupSettings?.hideCounts).toBe(true);
    await column.getByRole("button", { name: "Menü der Gruppe Offen" }).click();
    await expect(page.getByRole("menuitem", { name: "Anzahl anzeigen" })).toBeVisible();
    await page.locator(".group-menu").getByRole("menuitemcheckbox").nth(1).click();
    await expect
      .poll(async () => (await f.read()).database.fields.find((x: { id: string }) => x.id === "status").optionColors?.Offen)
      .toBeTruthy();
    await column.getByRole("button", { name: "Menü der Gruppe Offen" }).click();
    await page.getByRole("menuitem", { name: "Gruppen bearbeiten" }).click();
    const panel = page.getByRole("complementary", { name: "Ansichtseinstellungen" });
    await expect(panel.getByRole("heading", { name: "Gruppieren", exact: true })).toBeVisible();
    await panel.getByRole("button", { name: "Schließen", exact: true }).click();
    // The column's ghost "Neue Gruppe" sits after the last column.
    await expect(page.locator(".board-add-group-ghost")).toBeVisible();
  } finally {
    await f.cleanup();
  }
});

test("a later occurrence has no date editor and a grouped record has only one rename field", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  const f = await fixture(page, info.project.name, true);
  try {
    const row = (await f.read()).rows.find((r: { cells: { title: string } }) => r.cells.title === "Abnahme");
    await f.command({ action: "row.recurrence", pageId: f.pageId, rowId: row.id, version: row.version, recurrence: { freq: "weekly", interval: 1 } });
    await page.goto(`/#page=${f.pageId}`);
    await page.locator(`.calendar-day[data-day="${f.month}-27"] .calendar-chip.occurrence .calendar-event`).click({ button: "right" });
    await expect(page.getByRole("menu", { name: "Eintrag", exact: true })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Termin bearbeiten …" })).toHaveCount(0);
    await page.getByRole("menuitem", { name: "Mehr", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: "Kopieren nach …" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "Termin entfernen" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    for (const view of ["Board", "Liste"]) {
      await openView(page, view);
      const rename = page.getByRole("button", { name: "Eintrag umbenennen: Workshop" });
      await expect(rename).toHaveCount(2);
      await rename.last().click();
      const input = page.getByLabel("Titel des Eintrags", { exact: true });
      await expect(input).toHaveCount(1);
      await expect(input).toBeFocused();
      await input.press("Escape");
    }
  } finally {
    await f.cleanup();
  }
});
