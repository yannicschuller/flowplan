import { parsedJson } from "../../modules/shared/json-value";
import { openViewSettings } from "./database-controls";
import { z } from "zod";
import { test, expect, type Page } from "@playwright/test";
import type { Field, View } from "../../modules/shared/types";
import { createdResult } from "../helpers/created-result";

// Database fixes of #710–#719: the title cannot be hidden, a table cell's
// editor takes the focus and closes cleanly, the file upload in a cell is a
// keyboard button, an empty view shows one notice with a real "Add your
// first record" button, the grouped table's group headers stay in view
// while it scrolls sideways, and My tasks colours a record's status like the
// table.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, name: string, fields: Field[], views?: View[], kind?: string) {
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Willkommen bei K-Note" }), (intro) =>
    intro.getByRole("button", { name: "Überspringen" }).click(),
  );
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const db = createdResult(await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `${name} ${Date.now()}`,
    kind: "database",
    ...(!!kind && { databaseKind: kind }),
  }));
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  await command({
    action: "database.update",
    pageId: db.id,
    version: (await read()).database.version,
    fields,
    views: views ?? [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const rows = async () => z.array(z.looseObject({ id: z.string(), cells: z.record(z.string(), parsedJson.optional()) })).parse((await read()).rows);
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
  const amount = row.getByRole("spinbutton", { name: "Menge" });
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
  await amount.evaluate((el) => el.blur());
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
  await expect.poll(async () => z.array(z.unknown()).optional().parse((await rows())[0].cells.files)?.length ?? 0, { timeout: 15_000 }).toBe(1);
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
  // The panel's eye buttons, the phone dialog's checkboxes.
  const settings = await openViewSettings(page, "properties");
  const title = settings.getByRole("button", { name: "Name ausblenden", exact: true }).or(settings.getByRole("checkbox", { name: /^Name/ }));
  await expect(title).toBeDisabled();
  await expect(settings.getByText("Der Titel bleibt sichtbar – über ihn öffnest du einen Eintrag.")).toBeVisible();
  await expect(settings.getByRole("button", { name: "Menge ausblenden", exact: true }).or(settings.getByRole("checkbox", { name: "Menge" }))).toBeEnabled();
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
  const extra: Field[] = Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, name: `Spalte ${i + 1}`, type: "text" }));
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
  // In view: the group's toggle and the footer's "Neue Zeile".
  const inView = async (name: string | RegExp) => {
    const box = (await page.getByRole("button", { name }).first().boundingBox())!;
    return box.x >= view.x - 1 && box.x + box.width <= view.x + view.width + 1;
  };
  await expect.poll(() => inView("Gruppe Offen einklappen")).toBe(true);
  await expect.poll(() => inView("Neue Zeile")).toBe(true);
  // Without the sticky rule they scroll away (what #718 reported).
  await page.addStyleTag({ content: ".pinned-table-scroll .database-group-header, .pinned-table-scroll .table-footer-bar { position: static !important; }" });
  await expect.poll(() => inView("Gruppe Offen einklappen")).toBe(false);
  await expect.poll(() => inView("Neue Zeile")).toBe(false);
});

test("My tasks shows a record's status in its option's colour (#719)", async ({ page }, info) => {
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
  // The people's group has no class of its own (Tailwind): the row's only
  // type icon is the state's.
  await expect(row.locator(".avatar")).toHaveCount(1);
  await expect(row.locator("svg.chip-type-icon")).toHaveCount(1);
});
