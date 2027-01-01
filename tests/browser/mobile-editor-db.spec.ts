import { test, expect, type Page } from "@playwright/test";
import { phoneNewRecord } from "./database-controls";

// #1354, mobile track part 2: editing documents and databases on a phone.
// - The formatting toolbar along the bottom edge starts with what is used
//   most while writing on a phone (undo, bold, italic, link, text style,
//   task list, list – indent and outdent right after it, #785), all of
//   them on screen without scrolling the row; a layout of one's own stays
//   as chosen (tests/toolbar-layout.test.ts).
// - A table cell's date opens the date sheet of a record (#2063), not a
//   small box beside the cell, and the table ends above the round "+".
// - Quick add ticks in the hand when the record is saved (lib/haptics.ts;
//   in a browser on a phone through navigator.vibrate, recorded here).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  return { command, boot };
}

async function database(page: Page) {
  const { command, boot } = await setup(page);
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Termine ${Date.now()}`, kind: "database" });
  const { database } = await (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "due", name: "Fällig", type: "date" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  for (const title of ["Angebot schreiben", "Rechnung prüfen", "Team einladen"]) await command({ action: "row.create", pageId: p.id, cells: { title, due: "2026-12-10" } });
  return { command, id: p.id as string };
}

test("the phone's formatting bar starts with + and fits the screen", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The toolbar along the bottom edge is the phone's.");
  test.setTimeout(90_000);
  const { command, boot } = await setup(page);
  const doc = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Leiste ${Date.now()}`, kind: "document" });
  const { htmlState } = await import("../../lib/document-server");
  const generation = (await (await page.request.get(`/api/pages/${doc.id}`)).json()).generation;
  await command({ action: "document.sync", pageId: doc.id, generation, update: Buffer.from(htmlState("<p>Ein Absatz zum Formatieren.</p>")).toString("base64") });
  try {
    await page.goto(`/#page=${doc.id}`);
    const paragraph = page.getByLabel("Dokumentinhalt", { exact: true }).locator("p", { hasText: "Ein Absatz" });
    await expect(paragraph).toBeVisible({ timeout: 30_000 });
    await paragraph.tap();
    const bar = page.getByRole("toolbar", { name: "Textformatierung" });
    await expect(bar).toBeVisible();
    const first = [
      bar.getByRole("button", { name: "Block hinzufügen", exact: true }),
      bar.getByRole("button", { name: /Textstil/ }),
      bar.getByRole("button", { name: "Aufgabenliste", exact: true }),
      bar.getByRole("button", { name: /^Liste/ }),
      bar.getByRole("button", { name: /^Fett/ }),
      bar.getByRole("button", { name: /^Rückgängig/ }),
      bar.getByRole("button", { name: "Mehr Formatierung" }),
      bar.getByRole("button", { name: "Tastatur ausblenden" }),
    ];
    await expect(bar.getByRole("button")).toHaveCount(first.length);
    const width = page.viewportSize()!.width;
    let left = -1;
    for (const button of first) {
      const box = (await button.boundingBox())!;
      // In this order, from the start of the row …
      expect(box.x).toBeGreaterThan(left);
      left = box.x;
      // … each on screen without scrolling the row, 44 px for a finger.
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      expect(box.height).toBeGreaterThanOrEqual(43.5);
      expect(box.width).toBeGreaterThanOrEqual(43.5);
    }
    expect(await bar.evaluate((el) => el.scrollLeft)).toBe(0);
    expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    // The task list button turns the line into a task.
    await bar.getByRole("button", { name: "Aufgabenliste", exact: true }).tap();
    await expect(page.getByLabel("Dokumentinhalt", { exact: true }).locator('ul[data-type="taskList"] li', { hasText: "Ein Absatz" })).toBeVisible();
  } finally {
    await command({ action: "page.delete", pageId: doc.id }).catch(() => {});
  }
});

test("a table cell's date opens as a sheet on a phone, and the table ends above the +", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The sheet is the phone's; desktop keeps the popover beside the cell.");
  test.setTimeout(90_000);
  const db = await database(page);
  try {
    // The real table (playwright.config.ts shows it for every view).
    await page.goto(`/#page=${db.id}`);
    const row = page.locator(".data-table tbody tr", { hasText: "Angebot schreiben" });
    await expect(row).toBeVisible({ timeout: 30_000 });
    // The only "+" is the bottom bar's: nothing lies on the table (#1606).
    await expect(phoneNewRecord(page)).toHaveCount(1);
    // The cell's right end, beside the pinned title column (calendar-time.spec.ts).
    const cell = row.locator("td:has(.date-cell)").first();
    await cell.evaluate((el) => el.scrollIntoView({ block: "center", inline: "end" }));
    const cellBox = (await cell.boundingBox())!;
    await cell.click({ position: { x: cellBox.width - 12, y: cellBox.height / 2 } });
    const sheet = page.getByRole("dialog", { name: "Fällig ändern", exact: true });
    await expect(sheet.locator(".sheet-handle")).toBeVisible();
    await expect(sheet.getByRole("group", { name: "Schnellauswahl" })).toBeVisible();
    // Along the bottom edge, as wide as the screen.
    const viewport = page.viewportSize()!;
    await expect
      .poll(async () => {
        const box = (await sheet.boundingBox())!;
        return Math.abs(box.x) <= 1 && box.width >= viewport.width - 1 && Math.abs(box.y + box.height - viewport.height) <= 2;
      })
      .toBe(true);
    // Each choice is saved at once and the sheet stays open for more.
    const due = async () => (await (await page.request.get(`/api/pages/${db.id}`)).json()).rows.find((r: { cells: { title: string } }) => r.cells.title === "Angebot schreiben").cells.due ?? "";
    await sheet.locator(".dp-day", { hasText: /^17$/ }).tap();
    await expect.poll(due).toBe("2026-12-17");
    await sheet.getByRole("switch", { name: "Uhrzeit", exact: true }).tap();
    await expect.poll(due).toContain("2026-12-17T");
    await sheet.getByRole("button", { name: "Kein Datum", exact: true }).tap();
    await expect.poll(due).toBe("");
    await sheet.getByRole("button", { name: "Schließen", exact: true }).tap();
    await expect(sheet).toHaveCount(0);
  } finally {
    await db.command({ action: "page.delete", pageId: db.id }).catch(() => {});
  }
});

test("quick add ticks in the hand when the record is saved", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "Quick add and the vibration are the phone's.");
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    try {
      localStorage.removeItem("flowplan-phone-table");
    } catch {}
    const ticks: unknown[] = [];
    (window as unknown as { __ticks: unknown[] }).__ticks = ticks;
    Object.defineProperty(navigator, "vibrate", {
      configurable: true,
      value: (pattern: unknown) => {
        ticks.push(pattern);
        return true;
      },
    });
  });
  const db = await database(page);
  try {
    await page.goto(`/#page=${db.id}`);
    await expect(page.locator(".phone-card")).toHaveCount(3, { timeout: 30_000 });
    await phoneNewRecord(page).tap();
    const sheet = page.getByRole("dialog", { name: "Neuer Eintrag" });
    await sheet.getByLabel("Name", { exact: true }).fill("Brot kaufen");
    await page.evaluate(() => ((window as unknown as { __ticks: unknown[] }).__ticks.length = 0));
    await sheet.getByRole("button", { name: "Speichern", exact: true }).tap();
    await expect(sheet).toHaveCount(0);
    await expect(page.locator(".phone-card")).toHaveCount(4);
    // The success pattern (lib/haptics.ts VIBRATION.success).
    await expect.poll(() => page.evaluate(() => (window as unknown as { __ticks: unknown[] }).__ticks)).toContainEqual([8, 60, 8]);
  } finally {
    await db.command({ action: "page.delete", pageId: db.id }).catch(() => {});
  }
});
