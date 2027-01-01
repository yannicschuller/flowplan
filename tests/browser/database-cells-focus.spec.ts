import { test, expect, type Locator, type Page } from "@playwright/test";

// Database fixes of #710–#719: the title cannot be hidden, a table cell's
// editor takes the focus and closes cleanly, the file upload in a cell is a
// keyboard button, an empty view shows one notice with a real "Add your
// first record" button, the grouped table's group headers stay in view
// while it scrolls sideways, and My tasks colours a record's status like the
// table.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, name: string, fields: Record<string, unknown>[], views?: Record<string, unknown>[], kind?: string) {
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Willkommen bei Flowplan" }), (intro) =>
    intro.getByRole("button", { name: "Überspringen" }).click(),
  );
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const db = (await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `${name} ${Date.now()}`,
    kind: "database",
    ...(kind ? { databaseKind: kind } : {}),
  })) as { id: string };
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields,
    views: views ?? [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const rows = async () => (await read()).rows as { id: string; cells: Record<string, unknown> }[];
  return { boot, db, command, read, rows };
}

test("a table cell's editor takes the focus, Escape and leaving close it (#711)", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Cell clicks with a pointer on wide screens; the record panel is tested elsewhere.");
  const { db, command, rows } = await setup(page, "Zellen 711", [
    { id: "title", name: "Name", type: "text" },
    { id: "amount", name: "Menge", type: "number" },
    { id: "note", name: "Notiz", type: "text" },
  ]);
  await command({ action: "row.create", pageId: db.id, cells: { title: "Äpfel", amount: 2 } });
  await page.goto(`/#page=${db.id}`);
  const row = page.locator(".data-table tbody tr[data-row-id]").first();
  await expect(row).toBeVisible({ timeout: 30_000 });

  // Opened: focused at once, typing lands in it; Escape drops it.
  await row.locator("td").nth(2).click();
  const amount = row.getByRole("textbox", { name: "Menge" });
  await expect(amount).toBeFocused();
  await page.keyboard.type("9");
  await page.keyboard.press("Escape");
  await expect(amount).toBeHidden();
  await expect(row.locator("td").nth(2)).toBeFocused();
  await expect(row.locator("td").nth(2)).toHaveText("2");
  await page.waitForTimeout(400);
  expect((await rows())[0].cells.amount).toBe(2);

  // Left without a change: the editor closes, nothing saved.
  await row.locator("td").nth(2).click();
  await expect(amount).toBeFocused();
  await amount.evaluate((el) => (el as HTMLInputElement).blur());
  await expect(amount).toBeHidden();
  await expect(row.locator("td").nth(2)).toHaveText("2");

  // A text cell: left without a change closes, with a change saves.
  await row.locator("td").nth(3).click();
  const note = row.getByRole("textbox", { name: "Notiz" });
  await expect(note).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(note).toBeHidden();
  await row.locator("td").nth(3).click();
  await expect(note).toBeFocused();
  await page.keyboard.type("frisch");
  await page.keyboard.press("Tab");
  await expect(note).toBeHidden();
  await expect.poll(async () => (await rows())[0].cells.note, { timeout: 10_000 }).toBe("frisch");
});

// The whole table by keyboard (#2033): arrows between the cells, Enter and F2
// edit, Escape and Enter come back to the cell, the sorted column says so.
test("arrow keys reach every cell, Enter or F2 edits, the focus stays on the cell (#2033)", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "A keyboard and a table wider than the window.");
  const wide = Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, name: `Spalte ${i + 1}`, type: "text" }));
  const { db, command, rows } = await setup(
    page,
    "Pfeiltasten 2033",
    [
      { id: "title", name: "Name", type: "text" },
      { id: "amount", name: "Menge", type: "number" },
      { id: "done", name: "Geprüft", type: "checkbox" },
      { id: "twice", name: "Doppelt", type: "formula", formula: 'prop("Menge") * 2' },
      { id: "note", name: "Notiz", type: "text" },
      ...wide,
    ],
    [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [{ field: "title", direction: "desc" }, { field: "amount", direction: "asc" }], columnWidths: Object.fromEntries(wide.map((f) => [f.id, 300])) }],
  );
  await command({ action: "profile.onboarded" });
  for (const title of ["Alpha", "Beta", "Gamma"]) await command({ action: "row.create", pageId: db.id, cells: { title, amount: 2 } });
  await page.goto(`/#page=${db.id}`);
  const row = (title: string) => page.locator(".data-table tbody tr[data-row-id]", { hasText: title });
  // Selection, Name, Menge, Geprüft, Doppelt, Notiz, …
  const cell = (title: string, n: number) => row(title).locator("> td").nth(n);
  const stored = async (title: string) => (await rows()).find((r) => r.cells.title === title)!.cells;
  await expect(row("Gamma")).toBeVisible({ timeout: 30_000 });

  // Only the first sort is announced.
  await expect(page.locator(".data-table th[aria-sort]")).toHaveCount(1);
  await expect(page.locator(".data-table th[data-field-id=title]")).toHaveAttribute("aria-sort", "descending");
  // The cells are no Tab stops.
  await expect(page.locator(".data-table tbody td[tabindex='0']")).toHaveCount(0);

  // Within the row, to the next one, and up to the column's heading and back.
  const title = page.getByRole("button", { name: "Eintrag öffnen: Gamma" });
  await title.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(row("Gamma").getByRole("checkbox", { name: "Gamma auswählen" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(title).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(cell("Gamma", 2)).toBeFocused();
  expect(await cell("Gamma", 2).evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
  await page.keyboard.press("ArrowUp");
  await expect(page.locator("th[data-field-id=amount] > button")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(cell("Beta", 2)).toBeFocused();

  // Enter edits; Enter saves and comes back, ready for the next key.
  await page.keyboard.press("Enter");
  const amount = row("Beta").getByRole("textbox", { name: "Menge" });
  await expect(amount).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("7");
  await page.keyboard.press("Enter");
  await expect(amount).toBeHidden();
  await expect(cell("Beta", 2)).toBeFocused();
  await expect.poll(async () => (await stored("Beta")).amount).toBe(7);
  await expect(cell("Beta", 4)).toHaveText("14");
  await expect(cell("Beta", 2)).toBeFocused();
  // F2 edits too, arrows stay in the field, Escape drops it.
  await page.keyboard.press("F2");
  await expect(amount).toBeFocused();
  await page.keyboard.type("9");
  await page.keyboard.press("ArrowLeft");
  await expect(amount).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(cell("Beta", 2)).toBeFocused();
  await expect(cell("Beta", 2)).toHaveText("7");

  // The checkbox without a value yet: ticked with Space, unticked with Enter.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect.poll(async () => (await stored("Beta")).done).toBe(true);
  await expect(cell("Beta", 3).getByRole("checkbox")).toHaveAttribute("aria-checked", "true");
  await expect(cell("Beta", 3)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await stored("Beta")).done).toBe(false);

  // A formatted text; pressing elsewhere leaves the focus there.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  const note = row("Beta").getByRole("textbox", { name: "Notiz" });
  await expect(note).toBeFocused();
  await page.keyboard.type("frisch");
  await page.keyboard.press("Enter");
  await expect(note).toBeHidden();
  await expect(cell("Beta", 5)).toBeFocused();
  await expect.poll(async () => (await stored("Beta")).note).toBe("frisch");
  await page.keyboard.press("Enter");
  await expect(note).toBeFocused();
  await page.locator(".record-count").click();
  await expect(note).toBeHidden();
  await expect(cell("Beta", 5)).not.toBeFocused();

  // The ends of the row and the table; nothing stays below the frozen title.
  await title.focus();
  await page.keyboard.press("End");
  await expect(cell("Gamma", 11)).toBeFocused();
  await expect(cell("Gamma", 11)).toBeInViewport();
  await page.keyboard.press("ControlOrMeta+End");
  await expect(cell("Alpha", 11)).toBeFocused();
  for (let n = 10; n >= 2; n--) {
    await page.keyboard.press("ArrowLeft");
    await expect(cell("Alpha", n)).toBeFocused();
    const frozen = (await cell("Alpha", 1).boundingBox())!;
    expect((await cell("Alpha", n).boundingBox())!.x).toBeGreaterThanOrEqual(frozen.x + frozen.width - 1);
  }
  await page.keyboard.press("ControlOrMeta+Home");
  await expect(cell("Gamma", 2)).toBeFocused();
  // A computed cell does what its click does: the record opens.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: /^Eintrag „/ })).toBeVisible();
});

test("a value that moves the record to another group takes the focus along (#2033)", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "A keyboard.");
  const { db, command } = await setup(
    page,
    "Gruppen 2033",
    [{ id: "title", name: "Name", type: "text" }, { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] }, { id: "topics", name: "Themen", type: "multiselect", options: ["Rot", "Blau"] }],
    [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], groupBy: "status" }],
  );
  await command({ action: "profile.onboarded" });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Eins", status: "Offen" } });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Zwei", status: "Fertig" } });
  await page.goto(`/#page=${db.id}`);
  const one = page.getByRole("button", { name: "Eintrag öffnen: Eins" });
  await one.focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("combobox", { name: /^Status: Option/ })).toBeFocused();
  await page.keyboard.type("Fer");
  await page.keyboard.press("Enter");
  const moved = page.locator('.data-table tbody[aria-label="Gruppe Fertig"] tr[data-row-id]', { hasText: "Eins" });
  await expect(moved).toBeVisible();
  await expect(moved.locator("> td").nth(2)).toBeFocused();
  // Enter picks and the search stays open; a press elsewhere then does not
  // bring the focus back to the cell.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  const topics = page.getByRole("combobox", { name: /^Themen: Option/ });
  await expect(topics).toBeFocused();
  await page.keyboard.type("Rot");
  await page.keyboard.press("Enter");
  await expect(moved.getByRole("button", { name: "„Rot“ entfernen" })).toBeVisible();
  await expect(topics).toBeFocused();
  await page.locator(".record-count").click();
  await expect(topics).toBeHidden();
  await expect(moved.locator("> td").nth(3)).not.toBeFocused();
});

test("Ctrl+End reaches the last record of a table drawn in steps (#2033)", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "A keyboard.");
  const { db, command } = await setup(page, "Tabellenende 2033", [{ id: "title", name: "Name", type: "text" }]);
  await command({ action: "profile.onboarded" });
  await command({ action: "rows.import", pageId: db.id, rows: Array.from({ length: 350 }, (_, i) => ({ title: `Zeile ${i + 1}` })) });
  await page.goto(`/#page=${db.id}`);
  const open = (n: number) => page.getByRole("button", { name: `Eintrag öffnen: Zeile ${n}`, exact: true });
  await open(1).focus();
  await page.keyboard.press("ControlOrMeta+End");
  await expect(open(350)).toBeFocused();
  await expect(open(350)).toBeInViewport();
  await page.keyboard.press("ControlOrMeta+Home");
  await expect(open(1)).toBeFocused();
});

test("the arrow keys go through every record of a group drawn in steps (#2081)", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "A keyboard.");
  const { db, command } = await setup(
    page,
    "Lange Gruppen 2081",
    [{ id: "title", name: "Name", type: "text" }, { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] }],
    [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], groupBy: "status" }],
  );
  await command({ action: "profile.onboarded" });
  await command({ action: "rows.import", pageId: db.id, rows: Array.from({ length: 232 }, (_, i) => ({ title: `Zeile ${i + 1}`, status: i < 230 ? "Offen" : "Fertig" })) });
  await page.goto(`/#page=${db.id}`);
  const open = (n: number) => page.getByRole("button", { name: `Eintrag öffnen: Zeile ${n}`, exact: true });
  await expect(open(100)).toBeVisible({ timeout: 30_000 });
  await expect(open(101)).toHaveCount(0);
  await open(100).focus();
  await page.keyboard.press("ArrowDown");
  await expect(open(101)).toBeFocused();
  // From below: the group's last record, not the last one drawn.
  await open(231).focus();
  await page.keyboard.press("ArrowUp");
  await expect(open(230)).toBeFocused();
  await expect(open(230)).toBeInViewport();
});

test("the file upload of a table cell works with the keyboard (#712)", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Cell clicks with a pointer on wide screens.");
  const { db, command, rows } = await setup(page, "Dateien 712", [
    { id: "title", name: "Name", type: "text" },
    { id: "files", name: "Anhänge", type: "files" },
  ]);
  await command({ action: "row.create", pageId: db.id, cells: { title: "Vertrag" } });
  await page.goto(`/#page=${db.id}`);
  const row = page.locator(".data-table tbody tr[data-row-id]").first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  // Listening for the file chooser from the start: it is caught only once
  // Playwright intercepts it.
  const chooser = page.waitForEvent("filechooser");
  await row.locator("td").nth(2).click();
  // The link field takes the focus; Shift+Tab reaches "Datei hochladen".
  await expect(row.getByRole("textbox", { name: "Anhänge: Link einfügen" })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  const upload = row.getByRole("button", { name: "Datei hochladen" });
  await expect(upload).toBeFocused();
  await page.keyboard.press("Enter");
  await (await chooser).setFiles({ name: "vertrag.txt", mimeType: "text/plain", buffer: Buffer.from("Hallo") });
  await expect.poll(async () => ((await rows())[0].cells.files as unknown[] | undefined)?.length ?? 0, { timeout: 15_000 }).toBe(1);
});

test("the title property cannot be hidden (#710)", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "The toolbar's chips are folded on phones.");
  const { db, command } = await setup(
    page,
    "Titel 710",
    [
      { id: "title", name: "Name", type: "text" },
      { id: "amount", name: "Menge", type: "number" },
    ],
    // Stored before it was refused: the title hidden.
    [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], hiddenFields: ["title"] }],
  );
  await command({ action: "row.create", pageId: db.id, cells: { title: "Birnen" } });
  await page.goto(`/#page=${db.id}`);
  // Shown all the same: the record still opens.
  await expect(page.getByRole("button", { name: "Eintrag öffnen: Birnen" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Eigenschaften", exact: true }).click();
  const title = page.getByRole("checkbox", { name: /^Name/ });
  await expect(title).toBeChecked();
  await expect(title).toBeDisabled();
  await expect(page.getByText("Der Titel bleibt sichtbar – über ihn öffnest du einen Eintrag.")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Menge" })).toBeEnabled();
});

test("an empty view shows one notice and a button for the first record (#717)", async ({ page }) => {
  const { db, rows } = await setup(
    page,
    "Leer 717",
    [
      { id: "title", name: "Name", type: "text" },
      { id: "start", name: "Beginn", type: "date" },
      { id: "end", name: "Ende", type: "date" },
    ],
    [
      { id: "timeline", name: "Zeitleiste", type: "timeline", filters: [], sorts: [], dateField: "start", endDateField: "end" },
      { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] },
    ],
  );
  await page.goto(`/#page=${db.id}`);
  await expect(page.getByRole("heading", { name: "Keine Einträge" })).toBeVisible({ timeout: 30_000 });
  // The timeline has no notice of its own beside it.
  await expect(page.locator(".timeline-notice")).toHaveCount(0);
  await expect(page.locator(":is(.empty-state, .ui-empty-state):visible")).toHaveCount(1);
  await page.getByRole("button", { name: "Füge deinen ersten Eintrag hinzu" }).click();
  await expect.poll(async () => (await rows()).length, { timeout: 10_000 }).toBe(1);
  await expect(page.getByRole("heading", { name: "Keine Einträge" })).toHaveCount(0);
});

test("the grouped table keeps its group headers in view while it scrolls sideways (#718)", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "One wide table is enough; phones pin the same way.");
  const extra = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, name: `Spalte ${i + 1}`, type: "text" }));
  const { db, command } = await setup(
    page,
    "Gruppen 718",
    [{ id: "title", name: "Name", type: "text" }, { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] }, ...extra],
    [
      {
        id: "table",
        name: "Tabelle",
        type: "table",
        filters: [],
        sorts: [],
        groupBy: "status",
        columnWidths: Object.fromEntries(extra.map((f) => [f.id, 300])),
      },
    ],
  );
  await command({ action: "row.create", pageId: db.id, cells: { title: "Eins", status: "Offen" } });
  await command({ action: "row.create", pageId: db.id, cells: { title: "Zwei", status: "Fertig" } });
  await page.goto(`/#page=${db.id}`);
  const toggle = page.getByRole("button", { name: "Gruppe Offen einklappen" });
  await expect(toggle).toBeVisible({ timeout: 30_000 });
  const scroller = page.locator(".pinned-table-scroll").first();
  const view = (await scroller.boundingBox())!;
  await scroller.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(1000);
  // In view: the group's toggle and the footer's "Neuer Eintrag".
  const newRecord = page.locator(".data-table tfoot").getByRole("button", { name: "Neuer Eintrag", exact: true });
  const inView = async (button: Locator) => {
    const box = (await button.boundingBox())!;
    return box.x >= view.x - 1 && box.x + box.width <= view.x + view.width + 1;
  };
  await expect.poll(() => inView(toggle)).toBe(true);
  await expect.poll(() => inView(newRecord)).toBe(true);
  // Without the sticky rule they scroll away (what #718 reported).
  await page.addStyleTag({ content: ".pinned-table-scroll .database-group-header, .pinned-table-scroll .table-footer-bar { position: static !important; }" });
  await expect.poll(() => inView(toggle)).toBe(false);
  await expect.poll(() => inView(newRecord)).toBe(false);
});

test("My tasks shows a record's status in its option's colour (#719)", async ({ page }, info) => {
  test.setTimeout(120_000);
  const stamp = `${info.project.name} ${Date.now()}`;
  const { boot, db, command, read } = await setup(page, `Status 719 ${stamp}`, [
    { id: "title", name: "Name", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["Offen", "Prüfen", "Erledigt"], optionColors: { Offen: "purple", Prüfen: "orange", Erledigt: "green" } },
    { id: "who", name: "Zuständig", type: "person" },
    { id: "due", name: "Fällig", type: "date" },
  ]);
  expect((await read()).database.fields.find((f: { id: string }) => f.id === "status").optionColors["Prüfen"]).toBe("orange");
  const title = `Prüfauftrag ${Date.now()}`;
  await command({ action: "row.create", pageId: db.id, cells: { title, status: "Prüfen", who: boot.user.id, due: "2030-01-15" } });
  await page.goto("/#tasks");
  const row = page.locator(".my-tasks-group li.my-record", { hasText: title });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const chip = row.locator(".my-record-status");
  await expect(chip).toHaveText("Prüfen");
  await expect(chip).toHaveClass(/\bopt-orange\b/);
  // The due date's icon is the app's, not an emoji.
  await expect(row.locator("svg.task-due-icon")).toHaveCount(1);
  await expect(row).not.toContainText("📅");
  // #1121: the state shows its property type's icon too; the people do not
  // (#1135): their avatars say enough.
  await expect(chip.locator('svg.chip-type-icon[aria-hidden="true"]')).toHaveCount(1);
  await expect(row.locator(".my-record-people .avatar")).toHaveCount(1);
  await expect(row.locator(".my-record-people svg.chip-type-icon")).toHaveCount(0);
});
