import { test, expect, type Page } from "@playwright/test";

// The week overview (#1900) and the week numbers (#1904) of a database's
// calendar, stored in its view. The clock is fixed on a Wednesday in 2031.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.use({ timezoneId: "Europe/Berlin" });

async function start(page: Page, title: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "date", name: "Datum", type: "date" },
    ],
    views: [{ id: "cal", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "date", calendar: { mode: "month", timeZone: "Europe/Berlin" } }],
  });
  const add = (name: string, date: string) => command({ action: "row.create", pageId: p.id, cells: { title: name, date } });
  await add("Abendessen", "2031-03-12T18:00:00Z");
  await add("Frühstück", "2031-03-12T07:00:00Z");
  await add("Messe", "2031-03-12");
  await add("Montag danach", "2031-03-17");
  await page.clock.setFixedTime(new Date("2031-03-12T10:00:00+01:00"));
  await page.goto(`/#page=${p.id}`);
  await page.locator(".calendar-nav").first().waitFor();
  const toggle = page.getByRole("button", { name: "Kalenderoptionen", exact: true });
  if (await toggle.isVisible()) await toggle.click();
  return { read, done: () => command({ action: "page.delete", pageId: p.id }) };
}

test("the week overview: whole days first, then by time, and a new record on a day", async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { read, done } = await start(page, `Wochenübersicht ${info.project.name} ${Date.now()}`);
  await page.getByLabel("Kalender: Ansicht", { exact: true }).selectOption({ label: "Wochenübersicht" });
  const cells = page.locator(".calendar-overview-day");
  const phone = info.project.name === "mobile";
  // A phone's two columns end with the next week's first day.
  await expect(cells).toHaveCount(phone ? 8 : 7);
  await expect(cells.first()).toHaveAttribute("data-day", "2031-03-10");
  if (phone) {
    await expect(cells.last()).toHaveAttribute("data-day", "2031-03-17");
    await expect(cells.last()).toContainText("Montag danach");
    const [a, b, c] = await Promise.all([0, 1, 2].map((i) => cells.nth(i).boundingBox()));
    expect(Math.abs(a!.y - b!.y)).toBeLessThan(2);
    expect(c!.y).toBeGreaterThan(a!.y + a!.height - 2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  }
  const wednesday = page.locator('.calendar-overview-day[data-day="2031-03-12"]');
  await expect(wednesday.locator(".calendar-event")).toHaveText([/Messe/, /08:00\s*Frühstück/, /19:00\s*Abendessen/]);
  await expect(wednesday.locator(".calendar-chip").first()).toHaveClass(/whole-day/);
  // Kept as a week for clients that do not know the overview.
  await expect.poll(async () => (await read()).database.views[0].calendar).toMatchObject({ mode: "week", overview: true });
  // "+" makes a record on its day.
  await page.locator('.calendar-overview-day[data-day="2031-03-13"]').getByRole("button", { name: "Neuer Eintrag am Donnerstag, 13. März" }).click();
  await expect.poll(async () => (await read()).database.rows.filter((r: { cells: { date?: string } }) => r.cells.date === "2031-03-13").length).toBe(1);
  expect(errors).toEqual([]);
  await done();
});

test("week numbers: off at first, by the view's week start, in month, week and overview", async ({ page }, info) => {
  test.setTimeout(90_000);
  const { read, done } = await start(page, `Kalenderwochen ${info.project.name} ${Date.now()}`);
  const numbers = page.locator(".calendar-grid .calendar-week-number");
  await expect(page.locator(".calendar-grid .calendar-day").first()).toBeVisible();
  await expect(numbers).toHaveCount(0);
  await page.getByLabel("Kalender: Kalenderwochen anzeigen", { exact: true }).check();
  await expect(numbers).toHaveText(["KW", /9$/, /10$/, /11$/, /12$/, /13$/, /14$/]);
  await expect.poll(async () => (await read()).database.views[0].calendar.weekNumbers).toBe(true);
  // From Sunday the week with 1 January is week 1; by ISO 1 January 2027, a Friday, is still in week 53.
  const date = page.getByLabel("Kalender: Datum", { exact: true });
  await date.fill("2027-01-01");
  await expect(numbers.nth(1)).toHaveText(/53$/);
  await page.getByLabel("Kalender: Wochenbeginn", { exact: true }).selectOption("sunday");
  await expect(numbers.nth(1)).toHaveText(/\b1$/);
  await page.getByLabel("Kalender: Wochenbeginn", { exact: true }).selectOption("monday");
  await expect(numbers.nth(1)).toHaveText(/53$/);
  await date.fill("2031-03-12");
  for (const layout of ["week", "overview"]) {
    await page.getByLabel("Kalender: Ansicht", { exact: true }).selectOption(layout);
    await expect(page.locator(".calendar-week-label")).toHaveText("KW 11");
  }
  if (info.project.name === "mobile") await expect(page.locator(".calendar-overview-day.next-week")).toContainText("KW 12");
  await page.getByLabel("Kalender: Kalenderwochen anzeigen", { exact: true }).uncheck();
  await expect(page.locator(".calendar-week-label")).toHaveCount(0);
  await expect.poll(async () => (await read()).database.views[0].calendar.weekNumbers).toBeUndefined();
  await done();
});
