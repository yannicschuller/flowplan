import { test, expect, type Page } from "@playwright/test";

// #904: "Jetzt" next to a date fills in today's date and the current time
// in the viewer's time zone, once – the value stays editable. The clock is
// fixed at 13:37:42 UTC, 14:37 in Berlin: the field shows 14:37 and the
// stored instant is that minute, seconds dropped.
test.use({ timezoneId: "Europe/Berlin" });
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const NOW = new Date("2026-12-05T13:37:42Z");

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = await command({
    action: "page.create",
    workspaceId: boot.workspace.id,
    spaceId: boot.spaces[0].id,
    title: `Jetzt ${Date.now()}`,
    kind: "database",
  });
  const read = async () => (await page.request.get(`/api/pages/${db.id}`)).json();
  const initial = await read();
  await command({
    action: "database.update",
    pageId: db.id,
    version: initial.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "start", name: "Beginn", type: "date" },
      { id: "day", name: "Tag", type: "date", noTime: true },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }],
  });
  const row = await command({ action: "row.create", pageId: db.id, cells: { title: "Check-in" } });
  const cells = async () => (await read()).rows.find((r: { id: string }) => r.id === row.id).cells;
  await page.clock.setFixedTime(NOW);
  await page.goto(`/#page=${db.id}`);
  const skip = page.getByRole("dialog").getByRole("button", { name: "Überspringen" });
  if (await skip.waitFor({ timeout: 5000 }).then(() => true, () => false)) await skip.click();
  const tr = page.locator(`tr[data-row-id="${row.id}"]`);
  await expect(tr).toBeVisible({ timeout: 30_000 });
  return { tr, cells, db, row };
}

test("#904: Jetzt fills in today and the current time in the viewer's zone, editable afterwards", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { tr, cells } = await setup(page);
  const cell = tr.locator("td").nth(2);
  if (info.project.name === "mobile") {
    // Phones open the date sheet of a record (#2063): saved at once.
    const sheet = page.getByRole("dialog", { name: "Beginn ändern", exact: true });
    const hour = sheet.getByLabel("Beginn: Stunde", { exact: true });
    const minute = sheet.getByLabel("Beginn: Minute", { exact: true });
    await cell.click();
    await sheet.getByRole("button", { name: "Jetzt: Beginn", exact: true }).click();
    await expect(hour).toHaveValue("14");
    await expect(minute).toHaveValue("37");
    await expect(sheet.getByText("Zeitzone: Europe/Berlin")).toBeVisible();
    await expect.poll(async () => (await cells()).start).toBe("2026-12-05T13:37:00Z");
    for (const chip of await sheet.locator(".phone-date-chip").all()) expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
    // Filled in once, not a timestamp: the time can be changed as usual.
    await hour.selectOption("15");
    await expect.poll(async () => (await cells()).start).toBe("2026-12-05T14:37:00Z");
    await minute.selectOption("5");
    await expect.poll(async () => (await cells()).start).toBe("2026-12-05T14:05:00Z");
    await sheet.getByRole("button", { name: "Fertig", exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(cell).toContainText("15:05");
    // A date property without time offers no "Jetzt".
    await tr.locator("td").nth(3).click();
    const day = page.getByRole("dialog", { name: "Tag ändern", exact: true });
    await expect(day.getByRole("button", { name: "Heute", exact: true })).toBeVisible();
    await expect(day.getByRole("button", { name: "Jetzt: Tag", exact: true })).toHaveCount(0);
    expect(errors).toEqual([]);
    return;
  }
  const editor = page.getByRole("dialog", { name: "Beginn", exact: true });
  const date = editor.getByLabel("Beginn", { exact: true });
  const time = editor.getByLabel("Beginn: Uhrzeit", { exact: true });
  const now = editor.getByRole("button", { name: "Jetzt: Beginn", exact: true });

  // An empty date with time: "Jetzt" sets both.
  await cell.click();
  await expect(editor).toBeVisible();
  await now.click();
  await expect(date).toHaveValue("2026-12-05");
  await expect(time).toHaveValue("14:37");
  await expect(editor.getByText("Zeitzone: Europe/Berlin")).toBeVisible();
  // It stays where it was: the button keeps its place after the click.
  await expect(now).toBeVisible();
  await page.mouse.move(0, 0);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.waitForTimeout(600); // The colours' transition.
  await page.screenshot({ path: info.outputPath(`date-now-dark-${info.project.name}.png`) });
  await page.emulateMedia({ colorScheme: "light" });
  // A click elsewhere saves: today, 14:37 Berlin = 13:37 UTC.
  await page.locator("h1, .page-title").first().click();
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => (await cells()).start).toBe("2026-12-05T13:37:00Z");
  await expect(cell).toContainText("14:37");

  // Filled in once, not a timestamp: the time can be changed as usual.
  await cell.click();
  await expect(time).toHaveValue("14:37");
  await time.fill("15:05");
  await time.press("Enter");
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => (await cells()).start).toBe("2026-12-05T14:05:00Z");

  // An earlier date with a time: "Jetzt" moves it to today and now, from
  // the keyboard too – the focus goes on to the time field, Enter saves.
  await cell.click();
  await date.fill("2026-11-03");
  await now.focus();
  await page.keyboard.press("Enter");
  await expect(date).toHaveValue("2026-12-05");
  await expect(time).toHaveValue("14:37");
  await expect(time).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(editor).toHaveCount(0);
  await expect.poll(async () => (await cells()).start).toBe("2026-12-05T13:37:00Z");

  // A date property without time offers no "Jetzt" (the date picker has "Heute").
  await tr.locator("td").nth(3).click();
  const day = page.getByRole("dialog", { name: "Tag", exact: true });
  await expect(day).toBeVisible();
  await expect(day.getByRole("button", { name: "Jetzt: Tag", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});

test("#904: Jetzt in the record's date property", async ({ page }, info) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { cells, db, row } = await setup(page);
  await page.goto(`/#page=${db.id}&row=${row.id}`);
  const record = page.getByRole("dialog", { name: /^Eintrag „/ });
  await expect(record).toBeVisible({ timeout: 30_000 });
  await record.getByRole("button", { name: "Beginn: leer, ändern", exact: true }).click();
  await page.getByRole("button", { name: "Jetzt: Beginn", exact: true }).click();
  if (info.project.name === "mobile") {
    // A phone's date sheet: month, then hour and minute.
    await expect(page.getByLabel("Beginn: Stunde", { exact: true })).toHaveValue("14");
    await expect(page.getByLabel("Beginn: Minute", { exact: true })).toHaveValue("37");
  } else {
    await expect(page.getByLabel("Beginn", { exact: true })).toHaveValue("2026-12-05");
    await expect(page.getByLabel("Beginn: Uhrzeit", { exact: true })).toHaveValue("14:37");
  }
  // Closing the record's panel saves (as with any edit there).
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await cells()).start).toBe("2026-12-05T13:37:00Z");
  await expect(record.getByRole("button", { name: /^Beginn: .*14:37.*, ändern$/ })).toBeVisible();
  expect(errors).toEqual([]);
});
