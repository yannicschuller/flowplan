import { test, expect } from "@playwright/test";

// #2093: a calendar with "Farbe nach" shows its entries in the colours of the
// chosen property's options, in the app and in a shared calendar. Days in 2031.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.use({ timezoneId: "Europe/Berlin" });

test("calendar entries take the colour of their option", async ({ page, browser }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Familie ${info.project.name} ${Date.now()}`, kind: "database" });
  const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "date", name: "Datum", type: "date" },
      { id: "who", name: "Wer", type: "select", options: ["Anna", "Ben"], optionColors: { Anna: "pink", Ben: "green" } },
    ],
    views: [{ id: "cal", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "date", calendar: { mode: "month", timeZone: "Europe/Berlin" } }],
  });
  for (const [title, date, who] of [["Zahnarzt", "2031-03-12T08:00:00Z", "Anna"], ["Training", "2031-03-12", "Ben"], ["Handwerker", "2031-03-12", null]])
    await command({ action: "row.create", pageId: p.id, cells: { title, date, ...(who ? { who } : {}) } });
  await page.clock.setFixedTime(new Date("2031-03-12T10:00:00+01:00"));
  await page.goto(`/#page=${p.id}`);
  const chip = (name: string) => page.locator(".calendar-day .calendar-chip", { hasText: name }).first();
  await expect(chip("Zahnarzt")).toBeVisible();
  await expect(page.locator(".calendar-option")).toHaveCount(0);

  await page.getByTitle("Ansicht und Eigenschaften", { exact: true }).first().click();
  const settings = page.getByRole("dialog", { name: "Ansicht konfigurieren", exact: true });
  const general = settings.getByRole("tab", { name: "Allgemein" });
  if (await general.isVisible()) await general.click();
  await settings.getByLabel("Farbe nach", { exact: true }).selectOption({ label: "Wer" });
  await expect.poll(async () => (await read()).database.views[0].calendar.colorField).toBe("who");
  await settings.getByRole("button", { name: /Schließen/ }).first().click();
  await expect(settings).toBeHidden();

  await expect(chip("Zahnarzt")).toHaveClass(/calendar-option opt-pink/);
  await expect(chip("Training")).toHaveClass(/calendar-option opt-green/);
  await expect(chip("Handwerker")).not.toHaveClass(/calendar-option/);
  // The option's name is in the tooltip.
  await expect(chip("Zahnarzt").getByRole("button").first()).toHaveAttribute("title", /Wer: Anna$/);

  // Another setting of the calendar keeps the colours.
  const toggle = page.getByRole("button", { name: "Kalenderoptionen", exact: true });
  if (await toggle.isVisible()) await toggle.click();
  await page.getByLabel("Kalender: Ansicht", { exact: true }).selectOption("week");
  await expect(page.locator(".calendar-time-event", { hasText: "Zahnarzt" }).first()).toHaveClass(/calendar-option opt-pink/);
  expect((await read()).database.views[0].calendar).toMatchObject({ mode: "week", colorField: "who" });
  // The week overview fills a timed entry too: on phones it has no other sign of its colour.
  if (!(await page.getByLabel("Kalender: Ansicht", { exact: true }).isVisible())) await toggle.click();
  await page.getByLabel("Kalender: Ansicht", { exact: true }).selectOption("overview");
  const timed = page.locator(".calendar-overview .calendar-chip.timed", { hasText: "Zahnarzt" }).first();
  await expect(timed).toHaveClass(/calendar-option opt-pink/);
  expect(await timed.evaluate((el) => getComputedStyle(el).backgroundImage)).toContain("gradient");

  // Shared: the same colours.
  const link = await command({ action: "share.create", pageId: p.id, role: "viewer", includeChildren: false, name: "Familie" });
  const visitor = await browser.newContext({ locale: "de-DE" });
  try {
    const guest = await visitor.newPage();
    await guest.goto(`${origin}/share/${link.token}?month=2031-03`);
    await expect(guest.locator(".public-calendar-entry", { hasText: "Zahnarzt" }).first()).toHaveClass(/calendar-option opt-pink/);
    await expect(guest.locator(".public-calendar-entry", { hasText: "Handwerker" }).first()).not.toHaveClass(/calendar-option/);
  } finally {
    await visitor.close();
  }
  expect(errors).toEqual([]);
  await command({ action: "page.delete", pageId: p.id });
});
