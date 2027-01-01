import { test, expect } from "@playwright/test";

test("touch devices move whole-day calendar entries with a drag handle", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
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
    title: `Kalender ${testInfo.project.name} ${Date.now()}`,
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
      { id: "date", name: "Datum", type: "date" },
    ],
    views: [
      {
        id: "cal",
        name: "Kalender",
        type: "calendar",
        filters: [],
        sorts: [],
        dateField: "date",
      },
    ],
  });
  const today = new Date().toISOString();
  const month = today.slice(0, 7);
  // A phone's month lists the entries of today below the grid at first:
  // the entry and the day it moves to are days other than today (a day
  // apart from it, whatever the browser's time zone).
  const near = Math.abs(Number(today.slice(8, 10)) - 11) <= 2;
  const entryDay = `${month}-${near ? "20" : "10"}`,
    moveDay = `${month}-${near ? "22" : "12"}`;
  await command({
    action: "row.create",
    pageId: p.id,
    cells: { title: "Workshop", date: entryDay },
  });
  await page.goto(`/#page=${p.id}`);
  const handle = page.getByRole("button", { name: "Workshop verschieben" });
  if (testInfo.project.name !== "mobile") {
    // Mouse users drag the entry itself; the handle is only shown for touch.
    await expect(handle).toBeHidden();
    // A tablet in portrait (#1569): the week fits, and the entry is its name
    // over the width of its day, with nothing beside it.
    await page.setViewportSize({ width: 820, height: 1180 });
    const chip = page.locator(".calendar-grid .calendar-event").filter({ hasText: "Workshop" });
    await expect(chip).toBeVisible();
    await expect.poll(() => page.locator(".calendar-scroll").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    await expect(page.getByRole("button", { name: "Termin für Workshop bearbeiten" })).toBeHidden();
    expect(await chip.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    return command({ action: "page.delete", pageId: p.id });
  }
  // A phone's month (#346): all seven days fit the screen, the entry is a
  // small bar in its day; a tap on the day lists its entries below the
  // grid, readable, with the handle and the date button beside the title.
  const scroll = page.locator(".calendar-scroll");
  expect(await scroll.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  await expect(page.locator(".calendar-grid .weekday")).toHaveCount(7);
  await expect(handle).toHaveCount(0);
  await page.locator(`.calendar-day[data-day="${entryDay}"] > button`).click();
  const agenda = page.locator(".calendar-agenda");
  const event = agenda.locator(".calendar-agenda-event").filter({ hasText: "Workshop" });
  await expect(event).toBeVisible();
  expect(await event.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  for (const control of [handle, page.getByRole("button", { name: "Termin für Workshop bearbeiten" })]) {
    const box = (await control.boundingBox())!,
      title = (await event.boundingBox())!;
    expect(box.x).toBeGreaterThan(title.x + title.width - 1);
    expect(Math.abs(box.y + box.height / 2 - (title.y + title.height / 2))).toBeLessThan(4);
  }
  const target = page.locator(`.calendar-day[data-day="${moveDay}"]`);
  await target.scrollIntoViewIfNeeded();
  await handle.scrollIntoViewIfNeeded();
  const from = (await handle.boundingBox())!,
    to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 8,
  });
  await expect(target).toHaveClass(/touch-target/);
  await page.mouse.up();
  await expect
    .poll(async () => (await read()).rows[0].cells.date)
    .toBe(moveDay);
  await page.screenshot({
    path: `test-results/calendar-touch-verification/mobile-month.png`,
  });
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});

test("weekly repeating entries show occurrences that open the original record", async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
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
    title: `Serie ${testInfo.project.name} ${Date.now()}`,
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
      { id: "date", name: "Datum", type: "date" },
    ],
    views: [
      {
        id: "cal",
        name: "Kalender",
        type: "calendar",
        filters: [],
        sorts: [],
        dateField: "date",
      },
    ],
  });
  const month = new Date().toISOString().slice(0, 7);
  const row = await command({
    action: "row.create",
    pageId: p.id,
    cells: { title: "Jour fixe", date: `${month}-03` },
  });
  await page.goto(`/#page=${p.id}&row=${row.id}`);
  const entry = page.getByRole("dialog", { name: /^Eintrag „/ });
  // No recurrence row while none is set: it is added from the date's panel
  // and opens with its controls (#519, #521).
  await expect(entry.getByRole("button", { name: "Wiederholung: Keine, ändern" })).toHaveCount(0);
  await entry.getByRole("button", { name: /^Datum: .+, ändern$/ }).click();
  await page.getByRole("button", { name: "Wiederholung", exact: true }).click();
  // The rule's select, in its panel: a popover inside the record on
  // desktop, a sheet of its own (not inside "Eintrag") on phones. Not the
  // page's "Wiederholung": once the saved rule reaches the calendar, each
  // occurrence's ↻ is labelled so as well.
  const panel = page.getByRole("dialog", { name: "Wiederholung ändern", exact: true });
  const recurrence = panel.getByLabel("Wiederholung", { exact: true });
  await recurrence.selectOption("weekly");
  await expect
    .poll(async () => (await read()).rows[0].recurrence)
    .toContain('"weekly"');
  // The select shows the choice. Not a count of the page's "Wöchentlich":
  // once the saved rule is back it stands three times (the record's value
  // behind the panel, the select, the rule's summary in the panel), so
  // counting one only passed in the moment before the update arrived.
  await expect(recurrence).toHaveValue("weekly");
  await expect(
    panel
      .locator(".fp-select", { has: page.getByLabel("Wiederholung", { exact: true }) })
      .locator(".fp-select-value"),
  ).toHaveText("Wöchentlich");
  await page.keyboard.press("Escape");
  await expect(entry.getByRole("button", { name: /^Wiederholung: .+, ändern$/ })).toHaveAccessibleName("Wiederholung: Wöchentlich, ändern");
  // No "Wiederkehrende Aufgabe" here: the database has no done rule (#521).
  await expect(entry.getByText("Wiederkehrende Aufgabe")).toHaveCount(0);
  await entry.getByRole("button", { name: "Schließen", exact: true }).click();
  for (const day of ["03", "10", "17", "24"])
    await expect(
      page
        .locator(`.calendar-day[data-day="${month}-${day}"] .calendar-event`)
        .filter({ hasText: "Jour fixe" }),
    ).toBeVisible();
  const occurrence = page.locator(
    `.calendar-day[data-day="${month}-17"] .calendar-chip.occurrence`,
  );
  // Occurrences cannot be moved: no drag handle (#100: no native drag).
  await expect(occurrence.locator(".calendar-drag")).toHaveCount(0);
  await page.screenshot({
    path: `test-results/calendar-touch-verification/${testInfo.project.name}-series.png`,
  });
  await occurrence.locator(".calendar-event").click();
  await expect(entry).toBeVisible();
  expect(page.url()).toContain(`row=${row.id}`);
  // Skipping one occurrence removes it from the calendar.
  await entry.getByRole("button", { name: /^Wiederholung: .+, ändern$/ }).click();
  const skip = page.getByLabel("Termin auslassen am");
  if (testInfo.project.name === "desktop") {
    // Typed, the date counts once it is complete: after the 2 of 2050 the
    // field already reports the year 2. (10 October reads alike in every
    // order of day and month.)
    await skip.focus();
    await page.keyboard.type("10102050");
    expect((await read()).rows[0].recurrence).not.toContain("0002-10-10");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await read()).rows[0].recurrence)
      .toContain("2050-10-10");
    expect((await read()).rows[0].recurrence).not.toContain("0002-10-10");
    // The record knows it too, before the next one is left out.
    await expect(page.getByRole("button", { name: "2050-10-10 wieder einplanen" })).toBeVisible();
  }
  await skip.fill(`${month}-17`);
  await expect
    .poll(async () => (await read()).rows[0].recurrence)
    .toContain(`${month}-17`);
  await page.keyboard.press("Escape");
  await entry.getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(
    page.locator(`.calendar-day[data-day="${month}-17"] .calendar-event`),
  ).toHaveCount(0);
  await expect(
    page.locator(`.calendar-day[data-day="${month}-24"] .calendar-event`),
  ).toHaveCount(1);
  // "Only this occurrence" turns it into an own record.
  await page
    .locator(
      `.calendar-day[data-day="${month}-24"] .calendar-chip.occurrence .calendar-event`,
    )
    .click();
  await expect(entry.locator(".occurrence-banner")).toContainText(
    "aus einer Serie",
  );
  await entry
    .getByRole("button", { name: "Nur diesen Termin bearbeiten", exact: true })
    .click();
  await expect.poll(async () => (await read()).rows.length).toBe(2);
  const detached = (await read()).rows.find(
    (r: { id: string }) => r.id !== row.id,
  );
  expect(detached.cells.date).toBe(`${month}-24`);
  expect(detached.recurrence).toBe("");
  await expect(page).toHaveURL(new RegExp(`row=${detached.id}`));
  await expect(entry.locator(".occurrence-banner")).toHaveCount(0);
  await entry.getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(
    page.locator(
      `.calendar-day[data-day="${month}-24"] .calendar-chip:not(.occurrence) .calendar-event`,
    ),
  ).toHaveCount(1);
  await expect(
    page.locator(
      `.calendar-day[data-day="${month}-24"] .calendar-chip.occurrence`,
    ),
  ).toHaveCount(0);
  // Splitting the series at the 10th: later dates continue in a new record.
  await page
    .locator(
      `.calendar-day[data-day="${month}-10"] .calendar-chip.occurrence .calendar-event`,
    )
    .click();
  await entry
    .getByRole("button", { name: "Diesen und alle folgenden", exact: true })
    .click();
  await expect.poll(async () => (await read()).rows.length).toBe(3);
  const series = (await read()).rows.find(
    (r: { id: string }) => r.id === row.id,
  );
  // Only the first date remains before the split, so no rule is left.
  expect(series.recurrence).toBe("");
  const continued = (await read()).rows.find(
    (r: { cells: { date: string } }) => r.cells.date === `${month}-10`,
  );
  expect(JSON.parse(continued.recurrence).freq).toBe("weekly");
  await expect(page).toHaveURL(new RegExp(`row=${continued.id}`));
  await entry.getByRole("button", { name: "Schließen", exact: true }).click();
  await expect(
    page.locator(
      `.calendar-day[data-day="${month}-10"] .calendar-chip:not(.occurrence) .calendar-event`,
    ),
  ).toHaveCount(1);
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
