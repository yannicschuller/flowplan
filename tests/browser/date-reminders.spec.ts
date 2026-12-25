import { z } from "zod";
import { test, expect, type Page, type TestInfo } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, testInfo: TestInfo) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", {
      headers: { origin },
      data,
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const p = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Reminders ${testInfo.project.name} ${Date.now()}`,
    kind: "database",
  });
  const read = async () =>
    (await page.request.get(`/api/pages/${p.id}`)).json();
  const initial = await read();
  await command({
    action: "database.update",
    pageId: p.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "due", name: "Fällig", type: "date" },
      { id: "day", name: "Tag", type: "date" },
    ],
    views: [
      { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] },
    ],
  });
  return { command, read, p };
}

test("date reminders are chosen per entry and persist", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, read, p } = await setup(page, testInfo);
  const soon = new Date(Date.now() + 3 * 3600000)
    .toISOString()
    .replace(/\.\d+Z$/, "Z");
  const row = await command({
    action: "row.create",
    pageId: p.id,
    cells: { title: "Planung", due: soon },
  });
  await page.goto(`/#page=${p.id}&row=${row.id}`);
  const dialog = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await expect(dialog).toBeVisible();
  // On a phone the reminder is a row of the date's own sheet.
  const mobile = testInfo.project.name === "mobile";
  const dateSheet = async (name: string) => {
    if (!mobile) return;
    if (await page.getByRole("button", { name: "Fertig" }).count()) {
      await page.getByRole("button", { name: "Fertig" }).click();
      await expect(page.getByRole("button", { name: "Fertig" })).toHaveCount(0);
    }
    await dialog.getByRole("button", { name: new RegExp(`^${name}: .*, ändern$`) }).click();
  };
  await dateSheet("Fällig");
  const timed = page.getByLabel("Erinnerung für Fällig", { exact: true });
  await expect(timed).toHaveValue("");
  // Empty date properties offer no reminder.
  await expect(
    dialog.getByLabel("Erinnerung für Tag", { exact: true }),
  ).toHaveCount(0);
  await timed.selectOption({ label: "30 Minuten vorher" });
  await expect
    .poll(async () => (await read()).reminders)
    .toEqual([
      expect.objectContaining({ rowId: row.id, fieldId: "due", offset: 30 }),
    ]);
  await expect(page.getByText(/^Erinnerung am /)).toBeVisible();
  await page.screenshot({
    path: `test-results/date-reminders-verification/${testInfo.project.name}-dialog.png`,
  });
  // The record itself stays unchanged.
  expect((await read()).rows[0].version).toBe(row.version ?? 1);

  // All-day values offer day-based choices at 09:00.
  await command({
    action: "row.update",
    pageId: p.id,
    rowId: row.id,
    version: (await read()).rows[0].version,
    cells: { title: "Planung", due: soon, day: "2031-05-20" },
  });
  await page.reload();
  await dateSheet("Tag");
  const day = page.getByLabel("Erinnerung für Tag", { exact: true });
  await expect(day.locator("option")).toHaveText([
    "Keine Erinnerung",
    "Am Tag des Termins (09:00)",
    "1 Tag vorher (09:00)",
    "2 Tage vorher (09:00)",
    "1 Woche vorher (09:00)",
  ]);
  await day.selectOption({ label: "1 Tag vorher (09:00)" });
  await expect.poll(async () => (await read()).reminders.length).toBe(2);
  await page.reload();
  await dateSheet("Fällig");
  await expect(timed).toHaveValue("30");
  await dateSheet("Tag");
  await expect(day).toHaveValue("1440");
  await day.selectOption({ label: "Keine Erinnerung" });
  await expect.poll(async () => (await read()).reminders.length).toBe(1);

  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});

test("a changed date reminder reaches the inbox", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "One run of the server worker is enough.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, read, p } = await setup(page, testInfo);
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
  // A reminder 30 minutes ahead of an entry three hours away.
  const row = await command({
    action: "row.create",
    pageId: p.id,
    cells: { title: "Planung", due: iso(Date.now() + 3 * 3600000) },
  });
  await page.goto(`/#page=${p.id}&row=${row.id}`);
  const dialog = page.getByRole("dialog", { name: "Eintrag", exact: true });
  const timed = dialog.getByLabel("Erinnerung für Fällig", { exact: true });
  await timed.selectOption({ label: "30 Minuten vorher" });
  await expect
    .poll(async () => (await read()).reminders)
    .toEqual([expect.objectContaining({ rowId: row.id, fieldId: "due", offset: 30 })]);
  // The entry moves to a few seconds from now: 30 minutes ahead of it has
  // passed, so only the changed reminder, "at the event", can go out.
  const current = (await read()).rows[0];
  await command({
    action: "row.update",
    pageId: p.id,
    rowId: row.id,
    version: current.version,
    cells: { ...current.cells, due: iso(Date.now() + 5000) },
  });
  await page.reload();
  await timed.selectOption({ label: "Zum Zeitpunkt des Termins" });
  await expect
    .poll(async () => (await read()).reminders)
    .toEqual([expect.objectContaining({ rowId: row.id, fieldId: "due", offset: 0 })]);
  // End to end: the server worker (a round every 30 s,
  // modules/databases/date-reminders.ts) files it in the inbox.
  await expect
    .poll(
      async () =>
        z.array(z.looseObject({ body: z.string(), row_id: z.string().nullable() })).parse((await (await page.request.get("/api/bootstrap")).json())
          .notifications),
      { timeout: 40_000, intervals: [1000] },
    )
    .toContainEqual(
      expect.objectContaining({
        row_id: row.id,
        body: expect.stringMatching(/^Erinnerung: „Planung“ – Fällig: /),
      }),
    );
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
