import { test, expect, type CDPSession, type Page } from "@playwright/test";
import { phoneNewRecord } from "./database-controls";

// #992 Databases on phones: a table view shows cards (title and up to four
// properties); a tap opens the record full screen with "1 von 3", a swipe
// goes to the next record; a swipe to the right completes a card (undo in
// the toast); quick add; a long press selects; groups fold and stay folded;
// filters in a sheet and as removable chips. Desktop keeps its table.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function fixture(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  // The cards, not the table the other specs see (playwright.config.ts).
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
      localStorage.removeItem("flowplan-phone-table");
    } catch {}
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const read = async (id: string) => (await page.request.get(`/api/pages/${id}`)).json();
  const database = async (view: Record<string, unknown> = {}, more: Record<string, unknown>[] = []) => {
    const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Aufgaben ${Date.now()}`, kind: "database" });
    const { database } = await read(p.id);
    await command({
      action: "database.update",
      pageId: p.id,
      version: database.version,
      fields: [
        { id: "title", name: "Name", type: "text" },
        { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt"] },
        { id: "due", name: "Fällig", type: "date" },
        { id: "done", name: "Erledigt", type: "checkbox" },
        { id: "notes", name: "Notiz", type: "text" },
      ],
      views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], ...view }, ...more],
    });
    const ids: string[] = [];
    for (const [title, status] of [
      ["Angebot schreiben", "Offen"],
      ["Rechnung prüfen", "In Arbeit"],
      ["Team einladen", "Offen"],
    ])
      ids.push((await command({ action: "row.create", pageId: p.id, cells: { title, status, due: "2026-12-10", notes: "lang" } })).id);
    return { id: p.id as string, rows: ids };
  };
  const cells = async (db: string, row: string) => ((await read(db)).rows as { id: string; cells: Record<string, unknown> }[]).find((r) => r.id === row)?.cells;
  return { command, database, read, cells };
}

// A one-finger swipe, as the touch screen sends it.
async function swipe(cdp: CDPSession, page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let i = 1; i <= 12; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + ((to.x - from.x) * i) / 12, y: from.y + ((to.y - from.y) * i) / 12 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(300);
}
async function longPress(cdp: CDPSession, page: Page, at: { x: number; y: number }) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
  await page.waitForTimeout(800);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(200);
}
const card = (page: Page, title: string) => page.locator(".phone-card-wrap").filter({ has: page.locator(".phone-card-title", { hasText: title }) });
async function middle(page: Page, title: string) {
  const box = (await card(page, title).locator(".phone-card").boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test("desktop keeps the table", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Desktop only.");
  const { database } = await fixture(page);
  const db = await database();
  await page.goto(`/#page=${db.id}`);
  await expect(page.getByRole("grid")).toBeVisible();
  await expect(page.locator(".phone-cards, .phone-tools")).toHaveCount(0);
});

test("cards with their chips; 'Tabelle' shows the real table and back", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { database } = await fixture(page);
  const db = await database();
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".phone-card")).toHaveCount(3);
  await expect(page.getByRole("grid")).toHaveCount(0);
  // Status and due date as chips (the checkbox is empty everywhere, the note is not a chip kind).
  const first = card(page, "Angebot schreiben");
  await expect(first.locator(".phone-card-chip")).toHaveCount(2);
  await expect(first.locator(".phone-card-chips")).toContainText("Offen");
  await page.getByRole("button", { name: "Als Tabelle zeigen" }).tap();
  await expect(page.getByRole("grid")).toBeVisible();
  await page.getByRole("button", { name: "Als Karten zeigen" }).tap();
  await expect(page.locator(".phone-card")).toHaveCount(3);
  expect(errors).toEqual([]);
});

// #1605, #1606: the other views have the table's tools too, and the bottom
// bar's "+" is the only one: a record on a database, a page elsewhere.
test("every view has the compact tools; one + that makes a record", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { database, read } = await fixture(page);
  const others = [
    { id: "board", name: "Brett", type: "board", groupBy: "status", filters: [], sorts: [] },
    { id: "list", name: "Liste", type: "list", filters: [], sorts: [] },
    { id: "calendar", name: "Kalender", type: "calendar", dateField: "due", filters: [], sorts: [] },
    { id: "timeline", name: "Zeitstrahl", type: "timeline", dateField: "due", filters: [], sorts: [] },
    { id: "gallery", name: "Galerie", type: "gallery", filters: [], sorts: [] },
  ];
  const db = await database({}, others);
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".phone-card")).toHaveCount(3);
  const row = page.getByRole("toolbar", { name: "Werkzeuge der Ansicht" });
  const height = Math.round((await row.boundingBox())!.height);
  for (const view of others) {
    const chip = page.locator(".phone-view-chips").getByRole("button", { name: view.name, exact: true });
    await chip.tap();
    await expect(chip).toHaveAttribute("aria-current", "true");
    await expect(row.locator(".phone-tool").first()).toHaveText("Suchen");
    expect(Math.round((await row.boundingBox())!.height), view.name).toBe(height);
    await expect(row.getByRole("button", { name: /^Als (Tabelle|Karten) zeigen$/ })).toHaveCount(0);
    await expect(page.locator(".database-tabs, .database-toolbar")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Neu", exact: true })).toHaveCount(0);
    await expect(phoneNewRecord(page), view.name).toHaveCount(1);
  }
  await phoneNewRecord(page).tap();
  const sheet = page.getByRole("dialog", { name: "Neuer Eintrag" });
  await sheet.getByLabel("Name", { exact: true }).fill("Aus einer anderen Ansicht");
  await sheet.getByRole("button", { name: "Speichern", exact: true }).tap();
  await expect(sheet).toHaveCount(0);
  await expect.poll(async () => ((await read(db.id)).rows as { cells: Record<string, unknown> }[]).some((r) => r.cells.title === "Aus einer anderen Ansicht")).toBe(true);
  // Away from the database the same "+" makes a page again.
  const bar = page.locator(".mobile-tab-bar");
  await bar.getByRole("button", { name: "Startseite", exact: true }).tap();
  await expect(bar.getByRole("button", { name: "Neue Seite", exact: true })).toBeVisible();
  await expect(phoneNewRecord(page)).toHaveCount(0);
});

// #1601: the cards had an empty state of their own above the shared one.
test("an empty table shows one empty state", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { database } = await fixture(page);
  const db = await database({ filters: [{ field: "title", op: "eq", value: "Gibt es nicht" }] });
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".database-empty")).toHaveCount(1);
  await expect(page.locator(".phone-cards p")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Filter entfernen", exact: true })).toHaveCount(1);
});

// #1602: a title of several lines was centred by the button's own rules,
// and the checklist's box sat above the middle of its line.
test("titles of the list and the checklist start on the left", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { database, command } = await fixture(page);
  const db = await database({}, [
    { id: "list", name: "Liste", type: "list", filters: [], sorts: [] },
    { id: "check", name: "Haken", type: "checklist", filters: [], sorts: [] },
  ]);
  await command({ action: "row.create", pageId: db.id, cells: { title: "Ein langer Titel, der auf dem Handy mehr als eine Zeile braucht, damit man die Ausrichtung sieht" } });
  await page.goto(`/#page=${db.id}`);
  const lefts = (selector: string) => page.locator(selector).evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
  await page.locator(".phone-view-chips").getByRole("button", { name: "Liste", exact: true }).tap();
  await expect(page.locator(".record-list-item")).toHaveCount(4);
  const list = await lefts(".record-list-title");
  expect(list).toHaveLength(4);
  expect(new Set(list).size).toBe(1);
  await page.locator(".phone-view-chips").getByRole("button", { name: "Haken", exact: true }).tap();
  await expect(page.locator(".checklist-title-text")).toHaveCount(4);
  expect(new Set(await lefts(".checklist-title-text")).size).toBe(1);
  // The box and the title share their middle.
  const off = await page.locator(".checklist-item").first().evaluate((li) => {
    const middle = (s: string) => {
      const r = li.querySelector(s)!.getBoundingClientRect();
      return r.top + r.height / 2;
    };
    return Math.abs(middle("input") - middle(".checklist-title"));
  });
  expect(off).toBeLessThanOrEqual(2);
});

// #1013: one look on the phone – the table keeps the cards' view chips and
// tool row (no "Karten | Tabelle" above, no desktop tabs or chips), and
// "Auf dem Handy zeigen" lists one property per line.
test("cards and table show the same view chips and tools; the phone fields as one line each", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { database } = await fixture(page);
  const db = await database();
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".phone-card")).toHaveCount(3);
  const row = page.getByRole("toolbar", { name: "Werkzeuge der Ansicht" });
  const tools = async () => ({
    views: await page.locator(".phone-view-chips").getByRole("button").allTextContents(),
    tools: await row.locator(".phone-tool").allTextContents(),
    height: Math.round((await row.boundingBox())!.height),
  });
  const cards = await tools();
  expect(cards.tools).toEqual(["Suchen", "Filter", "Sortieren", "Gruppieren"]);
  await row.getByRole("button", { name: "Als Tabelle zeigen" }).tap();
  await expect(page.getByRole("grid")).toBeVisible();
  // One row in both, and none of the desktop's tabs, chips or "Neu".
  expect(await tools()).toEqual(cards);
  await expect(page.locator(".database-tabs, .database-toolbar, .phone-layout-switch")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Neu", exact: true })).toHaveCount(0);
  await expect(phoneNewRecord(page)).toBeVisible();
  await expect(row.getByRole("button", { name: "Als Tabelle zeigen" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Als Karten zeigen" })).toBeVisible();
  // "Auf dem Handy zeigen": box, icon and name on one line, each row a target.
  await row.getByRole("button", { name: "Ansicht und Eigenschaften" }).tap();
  const labels = page.locator(".phone-fields-list label");
  await expect(labels).not.toHaveCount(0);
  for (const label of await labels.all()) {
    // The row and its parts at one moment (the sheet may still move).
    const m = await label.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const mid = (selector: string) => {
        const b = el.querySelector(selector)!.getBoundingClientRect();
        return b.top + b.height / 2;
      };
      return { height: box.height, input: mid("input"), svg: mid("svg"), span: mid("span"), left: el.querySelector("input")!.getBoundingClientRect().left - box.left };
    });
    // Rounded: Chromium lays the row out at sub-pixel heights (39.9999).
    expect(Math.round(m.height)).toBeGreaterThanOrEqual(40);
    expect(m.height).toBeLessThan(56);
    expect(Math.abs(m.input - m.svg)).toBeLessThan(4);
    expect(Math.abs(m.input - m.span)).toBeLessThan(4);
    // Left-aligned: the box at the row's start.
    expect(m.left).toBeLessThan(4);
  }
});

test("a tap opens the record full screen; a swipe and the arrows go to the next one", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { database } = await fixture(page);
  const db = await database();
  await page.goto(`/#page=${db.id}`);
  await card(page, "Angebot schreiben").locator(".phone-card-main").tap();
  const dialog = page.getByRole("dialog", { name: /^Eintrag „/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(".phone-record-position")).toHaveText("1 von 3");
  // Full screen, not a sheet.
  const box = (await dialog.boundingBox())!;
  expect(box.width).toBeGreaterThan(380);
  const cdp = await page.context().newCDPSession(page);
  const pager = (await dialog.locator(".phone-record-pager").boundingBox())!;
  await swipe(cdp, page, { x: 330, y: pager.y + 200 }, { x: 40, y: pager.y + 205 });
  await expect(dialog.locator(".phone-record-position")).toHaveText("2 von 3");
  await expect(dialog.locator(".row-detail > h2")).toContainText("Rechnung prüfen");
  await dialog.getByRole("button", { name: "Nächster Eintrag" }).tap();
  await expect(dialog.locator(".phone-record-position")).toHaveText("3 von 3");
  await expect(dialog.getByRole("button", { name: "Nächster Eintrag" })).toBeDisabled();
  // A property opens its editor as a bottom sheet.
  await dialog.getByRole("button", { name: /^Notiz: lang, ändern/ }).tap();
  await expect(page.getByRole("dialog", { name: "Notiz" })).toBeVisible();
});

test("the date sheet: quick choices as chips, the time and the reminder in one sheet", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { database, cells } = await fixture(page);
  const db = await database();
  await page.goto(`/#page=${db.id}`);
  await card(page, "Angebot schreiben").locator(".phone-card-main").tap();
  const dialog = page.getByRole("dialog", { name: /^Eintrag „/ });
  // No separate reminder row any more: it lives in the date's sheet.
  await expect(dialog.locator(".reminder-property")).toHaveCount(0);
  await dialog.getByRole("button", { name: /^Fällig: .*, ändern$/ }).tap();
  const sheet = page.getByRole("dialog", { name: "Fällig ändern" });
  await expect(sheet).toBeVisible();
  const chips = sheet.getByRole("group", { name: "Schnellauswahl" });
  await expect(chips.getByRole("button")).toHaveText(["Heute", "Jetzt", "Morgen", "Nächste Woche", "Kein Datum"]);
  const tomorrow = await page.evaluate(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  await chips.getByRole("button", { name: "Morgen" }).tap();
  await expect.poll(async () => (await cells(db.id, db.rows[0]))?.due).toBe(tomorrow);
  await expect(chips.getByRole("button", { name: "Morgen" })).toHaveAttribute("aria-pressed", "true");
  // The time of day: a switch, then hour and minute.
  await sheet.getByRole("switch", { name: "Uhrzeit" }).tap();
  await expect.poll(async () => String((await cells(db.id, db.rows[0]))?.due)).toContain(`${tomorrow}T09:00`);
  await expect(sheet.getByRole("combobox", { name: "Fällig: Stunde" }).or(sheet.getByRole("button", { name: /Fällig: Stunde/ })).first()).toBeVisible();
  await expect(sheet.getByRole("combobox", { name: "Erinnerung für Fällig" }).or(sheet.getByRole("button", { name: /Erinnerung für Fällig/ })).first()).toBeVisible();
  // The lines between the rows are straight, also where a row is a button.
  expect(await sheet.locator(".phone-rows > *").evaluateAll((rows) => rows.filter((row) => parseFloat(getComputedStyle(row).borderTopLeftRadius) > 0).map((row) => row.textContent))).toEqual([]);
  // A day of the month, then no date at all.
  await chips.getByRole("button", { name: "Kein Datum" }).tap();
  await expect.poll(async () => (await cells(db.id, db.rows[0]))?.due ?? "").toBe("");
  await sheet.getByRole("button", { name: "Fertig" }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: /^Fällig: leer, ändern$/ })).toBeVisible();
});

test("the record's ⋯ holds the rarer actions as one sheet", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { database, read } = await fixture(page);
  const db = await database();
  await page.goto(`/#page=${db.id}`);
  await card(page, "Rechnung prüfen").locator(".phone-card-main").tap();
  const dialog = page.getByRole("dialog", { name: /^Eintrag „/ });
  await expect(dialog.locator(".phone-record-position")).toHaveText("2 von 3");
  // A compact bar: close, the pager and ⋯ – no row of icon buttons, no handles.
  await expect(dialog.locator(".modal-heading .icon-button:visible")).toHaveCount(4);
  await expect(dialog.locator(".record-property-handle")).toHaveCount(0);
  await expect(dialog.locator(".row-title-tools")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Weitere Aktionen" }).tap();
  const menu = page.getByRole("dialog", { name: "Rechnung prüfen", exact: true });
  await expect(menu).toBeVisible();
  for (const name of ["Zu Favoriten", "Link kopieren", "Teilen", "Duplizieren", "Verschieben nach …", "In den Papierkorb"])
    await expect(menu.getByRole("button", { name, exact: true })).toBeVisible();
  // What is rarer is a level of the same sheet, "Zurück" leaves it.
  await menu.getByRole("button", { name: "Mehr …", exact: true }).tap();
  const more = page.getByRole("dialog", { name: "Mehr", exact: true });
  for (const name of ["Symbol hinzufügen", "Cover hinzufügen", "Eigenschaften anordnen", "Als Markdown exportieren (.md)"])
    await expect(more.getByRole("button", { name })).toBeVisible();
  await more.getByRole("button", { name: "Zurück", exact: true }).tap();
  await expect(menu.getByRole("button", { name: "Duplizieren", exact: true })).toBeVisible();
  await menu.getByRole("button", { name: "Mehr …", exact: true }).tap();
  // Arranging the properties shows their handles, until "Fertig".
  await more.getByRole("button", { name: "Eigenschaften anordnen" }).tap();
  await expect(more).toHaveCount(0);
  await expect(dialog.locator(".record-property-handle").first()).toBeVisible();
  await dialog.locator(".phone-arrange-bar").getByRole("button", { name: "Fertig" }).tap();
  await expect(dialog.locator(".record-property-handle")).toHaveCount(0);
  // Deleting from the sheet closes the record.
  await dialog.getByRole("button", { name: "Weitere Aktionen" }).tap();
  await menu.getByRole("button", { name: "In den Papierkorb" }).tap();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".phone-card")).toHaveCount(2);
  await expect.poll(async () => ((await read(db.id)).rows as { id: string }[]).some((r) => r.id === db.rows[1])).toBe(false);
});

test("a swipe to the right completes a card; undo takes it back", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { database, cells } = await fixture(page);
  const db = await database();
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".phone-card")).toHaveCount(3);
  const cdp = await page.context().newCDPSession(page);
  const before = await middle(page, "Rechnung prüfen");
  // Up and down scroll, never complete.
  await swipe(cdp, page, before, { x: before.x + 30, y: before.y - 120 });
  for (const row of db.rows) expect((await cells(db.id, row))?.done ?? false).toBe(false);
  const at = await middle(page, "Rechnung prüfen");
  // From beyond the left edge, which opens the sidebar (lib/edge-swipe.ts).
  await swipe(cdp, page, { x: 90, y: at.y }, { x: 360, y: at.y + 4 });
  await expect.poll(async () => (await cells(db.id, db.rows[1]))?.done).toBe(true);
  await page.getByRole("button", { name: "Rückgängig" }).tap();
  await expect.poll(async () => (await cells(db.id, db.rows[1]))?.done ?? false).toBe(false);
  // A swipe to the left reveals More.
  await swipe(cdp, page, { x: 330, y: at.y }, { x: 60, y: at.y + 4 });
  await expect(card(page, "Rechnung prüfen").getByRole("button", { name: "Duplizieren" })).toBeVisible();
});

test("quick add: save and next, with the view's filter", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { database, read } = await fixture(page);
  const db = await database({ filters: [{ field: "status", op: "eq", value: "Offen" }] });
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".phone-card")).toHaveCount(2);
  await expect(page.locator(".phone-filter-chip")).toContainText("Status: Offen");
  await phoneNewRecord(page).tap();
  const sheet = page.getByRole("dialog", { name: "Neuer Eintrag" });
  // The title first and focused; the properties as rows with their own sheet.
  await expect(sheet.getByLabel("Name", { exact: true })).toBeFocused();
  await expect(sheet.getByRole("group", { name: "Eigenschaften" }).getByRole("button")).not.toHaveCount(0);
  await sheet.getByLabel("Name", { exact: true }).fill("Brot kaufen");
  await sheet.getByRole("button", { name: "Speichern & nächster" }).tap();
  await expect(sheet.getByRole("status")).toHaveText("1 Eintrag gespeichert");
  await expect(sheet.getByLabel("Name", { exact: true })).toHaveValue("");
  await sheet.getByLabel("Name", { exact: true }).fill("Milch holen");
  // Closing with a title typed asks first.
  await sheet.getByRole("button", { name: "Schließen", exact: true }).tap();
  await page.getByRole("alertdialog").getByRole("button", { name: "Weiter bearbeiten" }).tap();
  await expect(sheet.getByLabel("Name", { exact: true })).toHaveValue("Milch holen");
  await sheet.getByRole("button", { name: "Speichern", exact: true }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(page.locator(".phone-card")).toHaveCount(4);
  const rows = (await read(db.id)).rows as { cells: Record<string, unknown> }[];
  expect(rows.filter((r) => ["Brot kaufen", "Milch holen"].includes(String(r.cells.title))).map((r) => r.cells.status)).toEqual(["Offen", "Offen"]);
});

test("a long press selects; the bar sets the status of all", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { database, cells } = await fixture(page);
  const db = await database();
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".phone-card")).toHaveCount(3);
  const cdp = await page.context().newCDPSession(page);
  await longPress(cdp, page, await middle(page, "Angebot schreiben"));
  const bar = page.getByRole("toolbar", { name: "Ausgewählte Einträge" });
  await expect(bar).toContainText("1 ausgewählt");
  // While selecting, a tap selects instead of opening.
  await card(page, "Team einladen").locator(".phone-card-main").tap();
  await expect(bar).toContainText("2 ausgewählt");
  await expect(page.getByRole("dialog", { name: /^Eintrag „/ })).toHaveCount(0);
  await bar.getByRole("button", { name: "Status" }).tap();
  const sheet = page.getByRole("dialog", { name: /^Status für 2 Einträge/ });
  await expect(sheet).toBeVisible();
  // Nothing chosen yet: applying would empty the status of both.
  await expect(sheet.getByRole("button", { name: "Übernehmen" })).toBeDisabled();
  await sheet.getByRole("combobox").or(sheet.getByRole("button", { name: /Status/ })).first().tap();
  await page.getByRole("option", { name: "Erledigt" }).first().tap();
  await sheet.getByRole("button", { name: "Übernehmen" }).tap();
  await expect(bar).toHaveCount(0);
  await expect.poll(async () => (await cells(db.id, db.rows[0]))?.status).toBe("Erledigt");
  expect((await cells(db.id, db.rows[2]))?.status).toBe("Erledigt");
  expect((await cells(db.id, db.rows[1]))?.status).toBe("In Arbeit");
});

test("groups fold with their count and stay folded", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { database } = await fixture(page);
  const db = await database({ groupBy: "status" });
  await page.goto(`/#page=${db.id}`);
  const open = page.locator(".phone-group-head button").filter({ hasText: "Offen" });
  await expect(open).toHaveAttribute("aria-expanded", "true");
  await expect(open.locator(".phone-group-count")).toHaveText("2");
  await expect(page.locator(".phone-card")).toHaveCount(3);
  await open.tap();
  await expect(open).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".phone-card")).toHaveCount(1);
  // Kept for this person on the server.
  await page.waitForTimeout(600);
  await page.reload();
  await expect(page.locator(".phone-group-head button").filter({ hasText: "Offen" })).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".phone-card")).toHaveCount(1);
});

test("the filter sheet, and an active filter removed by its chip", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { database } = await fixture(page);
  const db = await database({ filters: [{ field: "status", op: "eq", value: "Offen" }] });
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".phone-card")).toHaveCount(2);
  await page.getByRole("toolbar", { name: "Werkzeuge der Ansicht" }).getByRole("button", { name: "Filter" }).tap();
  await expect(page.getByRole("dialog", { name: "Filter" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Filter" })).toHaveCount(0);
  await page.getByRole("button", { name: "Filter „Status: Offen“ entfernen" }).tap();
  await expect(page.locator(".phone-card")).toHaveCount(3);
  await expect(page.locator(".phone-filter-chip")).toHaveCount(0);
});

test("the values of an 'is any of' filter stand below each other", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { database } = await fixture(page);
  const db = await database({ filters: [{ field: "status", op: "any_of", value: "", values: ["Offen"] }] });
  await page.goto(`/#page=${db.id}`);
  await page.getByRole("toolbar", { name: "Werkzeuge der Ansicht" }).getByRole("button", { name: "Filter" }).tap();
  const values = page.getByRole("dialog", { name: "Filter" }).getByRole("group", { name: "Filterwerte" });
  await expect(values.getByRole("checkbox", { name: "Offen" })).toBeChecked();
  const rows = await values.locator("label").evaluateAll((all) =>
    all.map((label) => {
      const row = label.getBoundingClientRect(), box = label.querySelector("input")!.getBoundingClientRect();
      return { top: row.top, bottom: row.bottom, height: row.height, box: box.width };
    }),
  );
  expect(rows.length).toBeGreaterThan(1);
  rows.forEach((row, i) => {
    expect(row.box).toBeLessThan(25);
    expect(row.height).toBeGreaterThanOrEqual(43.5);
    if (i) expect(row.top).toBeGreaterThanOrEqual(rows[i - 1].bottom - 0.5);
  });
});

test("the ⋯ menu names actions; a condition without a value is no filter", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  const { database, cells } = await fixture(page);
  const db = await database();
  await page.goto(`/#page=${db.id}`);
  await card(page, "Angebot schreiben").locator(".phone-card-more").tap();
  const menu = page.getByRole("menu").last();
  // An action, not the state ("Status: …").
  await expect(menu.getByRole("menuitem", { name: /^Status: / })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: "Status ändern …" }).tap();
  const sheet = page.getByRole("dialog", { name: "Status" });
  await expect(sheet).toBeVisible();
  await sheet.getByText("In Arbeit", { exact: true }).first().tap();
  await expect.poll(async () => (await cells(db.id, db.rows[0]))?.status).toBe("In Arbeit");
  if (await sheet.count()) await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  // A condition is added and left empty: nothing stays behind.
  await page.getByRole("toolbar", { name: "Werkzeuge der Ansicht" }).getByRole("button", { name: "Filter" }).tap();
  const filter = page.getByRole("dialog", { name: "Filter" });
  await filter.getByRole("button", { name: "Bedingung hinzufügen" }).first().tap();
  await page.keyboard.press("Escape");
  await expect(filter).toHaveCount(0);
  await expect(page.locator(".phone-filter-chip")).toHaveCount(0);
  await expect(page.locator(".phone-card")).toHaveCount(3);
});

test("a record opens across the screen from every view, with previous and next", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Phones only.");
  test.setTimeout(90_000);
  const { database } = await fixture(page);
  const db = await database({}, [
    { id: "board", name: "Board", type: "board", groupBy: "status", filters: [], sorts: [], recordOpen: "side" },
    { id: "list", name: "Liste", type: "list", filters: [], sorts: [], recordOpen: "full" },
  ]);
  const record = page.locator(".record-dialog-phone");
  const wholeScreen = async () => expect((await record.boundingBox())!.width).toBe(page.viewportSize()!.width);
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".phone-card")).toHaveCount(3);
  // The board, set to open records at the side.
  await page.locator(".phone-view-chips").getByRole("button", { name: "Board", exact: true }).tap();
  await page.locator(".record-card", { hasText: "Angebot schreiben" }).tap();
  await expect(record).toBeVisible();
  await wholeScreen();
  await expect(record.locator(".phone-record-position")).toHaveText(/^\d von 3$/);
  await page.goBack();
  await expect(record).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`page=${db.id}$`));
  // The list, set to open them as a page.
  await page.locator(".phone-view-chips").getByRole("button", { name: "Liste", exact: true }).tap();
  await page.locator(".record-list-item", { hasText: "Rechnung prüfen" }).locator(".record-list-title").tap();
  await wholeScreen();
  await record.getByRole("button", { name: "Nächster Eintrag" }).tap();
  await expect(record.locator(".row-detail > h2")).toContainText("Team einladen");
  await record.getByRole("button", { name: "Schließen" }).first().tap();
  await expect(record).toHaveCount(0);

  // By a link from elsewhere: the same screen; back goes to where it was
  // opened from, "Zur Datenbank" to its database.
  await page.evaluate(() => void (location.hash = "tasks"));
  await expect(page.getByRole("heading", { name: "Meine Aufgaben" }).first()).toBeVisible({ timeout: 30_000 });
  const open = () => page.evaluate(([p, r]) => void (location.hash = `page=${p}&row=${r}`), [db.id, db.rows[1]]);
  await open();
  await expect(record).toBeVisible({ timeout: 30_000 });
  await wholeScreen();
  await page.goBack();
  await expect(page).toHaveURL(/#tasks$/);
  await open();
  await record.getByRole("button", { name: "Zur Datenbank" }).tap();
  await expect(record).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`page=${db.id}`));
});
