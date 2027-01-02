import { test, expect, type Page } from "@playwright/test";
import { switchOn } from "./workspace-modules";

// The sidebar's Calendar tab, "agenda first" (components/sidebar-calendar.tsx):
// a week strip with today marked and dots on days with entries, one agenda of
// the next days (events and meetings merged, a running meeting with "Jetzt
// beitreten"), a strip day without entries shown on its own, the month
// behind the title (remembered on the device), the footer links, and the
// quiet empty line. The browser's clock is fixed on a Wednesday in 2031 and
// both requests are answered here – nothing depends on today's date.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.use({ timezoneId: "Europe/Berlin" });
let restore: (() => Promise<void>) | null = null;
test.afterEach(async ({ page }) => {
  await restore?.();
  restore = null;
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.weekNumbers", weekNumbers: false } });
  await page.evaluate(() => localStorage.removeItem("flowplan.sidebar-calendar-month")).catch(() => {});
});

const NOW = new Date("2031-03-12T10:00:00+01:00");
const at = (local: string) => Date.parse(`${local}+01:00`);
const meeting = (id: string, title: string, start: string, minutes: number, extra: Record<string, unknown> = {}) => ({
  id,
  title,
  start: at(start),
  end: at(start) + minutes * 60_000,
  timeZone: "Europe/Berlin",
  status: "scheduled",
  series: false,
  response: "accepted",
  organizer: true,
  people: 3,
  call: false,
  callRunning: false,
  ...extra,
});

async function answer(page: Page, empty = false) {
  const items = empty
    ? []
    : [
        { type: "event", title: "Zahnarzt", day: "2031-03-12", start: "2031-03-12T14:00:00Z", end: "2031-03-12T15:00:00Z", timed: true, calendar: "Privat", color: "#ff9500", url: "#home" },
        { type: "event", title: "Feiertag planen", day: "2031-03-12", start: "2031-03-12", end: "2031-03-12", timed: false, calendar: "Team" },
        { type: "event", title: "Mittagessen mit Sam", day: "2031-03-13", start: "2031-03-13T11:30:00Z", end: "2031-03-13T12:30:00Z", timed: true, calendar: "Privat", url: "#home" },
        { type: "event", title: "Workshop", day: "2031-03-17", start: "2031-03-17T08:00:00Z", end: "2031-03-17T11:00:00Z", timed: true, calendar: "Team", url: "#home" },
      ];
  await page.route("**/api/home/data", (route) => {
    const body = route.request().postDataJSON() as { widgets?: { id: string }[] } | null;
    const widget = body?.widgets?.find((w) => w.id === "sidebar-agenda" || w.id === "sidebar-day");
    if (!widget) return route.continue();
    return route.fulfill({ json: { widgets: [{ id: widget.id, ok: true, data: { items: widget.id === "sidebar-agenda" ? items : [], calendars: 2, total: items.length } }] } });
  });
  const meetings = empty
    ? []
    : [
        meeting("00000000-0000-4000-8000-00000000aa01", "Design-Review", "2031-03-12T09:45:00", 45, { call: true, callRunning: true }),
        meeting("00000000-0000-4000-8000-00000000aa02", "Sprintplanung", "2031-03-13T09:00:00", 60),
      ];
  await page.route("**/api/scheduling/meetings?*", (route) => route.fulfill({ json: { meetings } }));
}

async function openTab(page: Page, empty = false, phone = false) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabs", sidebarTabs: true } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, boot.workspace.id as string, ["scheduling", "calls"]);
  await page.clock.setFixedTime(NOW);
  await answer(page, empty);
  await page.goto("/#home");
  await page.evaluate(() => localStorage.removeItem("flowplan.sidebar-calendar-month"));
  const sidebar = page.locator("aside.sidebar");
  if (phone) {
    await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen" }).click();
    await expect(page.locator(".nav-open .sidebar")).toBeVisible();
  }
  await sidebar.getByRole("tablist", { name: "Seitenleiste" }).getByRole("tab", { name: /^Kalender/ }).click();
  return sidebar.locator("#sidebar-panel-calendar");
}

test("calendar tab: week strip, one agenda, a running meeting, a day on its own, the month", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same panel slides out on phones (gallery scenes).");
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const panel = await openTab(page);

  // The strip: seven days of this week, today marked, dots as labels.
  const week = panel.getByRole("group", { name: "Woche" });
  await expect(week.getByRole("button")).toHaveCount(7);
  const today = week.locator('[aria-current="date"]');
  await expect(today).toHaveAccessibleName(/Mittwoch, 12\. März, mit Terminen/);
  await expect(today).toHaveAttribute("aria-pressed", "true");
  await expect(panel.locator(".skeleton")).toHaveCount(0);

  // One agenda: today, tomorrow and a later day, all-day first, then by time.
  const agenda = panel.getByRole("region", { name: "Agenda" });
  await expect(agenda.getByRole("heading", { name: /^Heute · / })).toBeVisible();
  await expect(agenda.getByRole("heading", { name: /^Morgen · / })).toBeVisible();
  const todayList = agenda.getByRole("list").first();
  await expect(todayList.getByRole("listitem")).toHaveText([/Ganztägig.*Feiertag planen/, /Design-Review.*Läuft/, /Zahnarzt/]);
  await expect(agenda.getByRole("button", { name: "Jetzt beitreten" })).toHaveCount(1);
  // A device calendar's own colour (#1737); the others keep their tone.
  await expect(todayList.getByRole("listitem").filter({ hasText: "Zahnarzt" }).locator(".sidebar-agenda-bar")).toHaveAttribute("style", /#ff9500/);
  await expect(agenda.getByText("Sprintplanung")).toBeVisible();
  await expect(agenda.getByText("Workshop")).toBeVisible();
  // The old separate list and its sentence are gone.
  await expect(panel.getByRole("heading", { name: "Meetings", exact: true })).toHaveCount(0);
  await expect(panel.getByText("Keine Meetings in den nächsten 7 Tagen.")).toHaveCount(0);

  // A day with entries: picked, the agenda stays.
  await week.getByRole("button", { name: /Donnerstag, 13\. März/ }).click();
  await expect(week.getByRole("button", { name: /Donnerstag, 13\. März/ })).toHaveAttribute("aria-pressed", "true");
  await expect(agenda).toBeVisible();
  // A day without entries: shown on its own, back to today.
  await week.getByRole("button", { name: /Samstag, 15\. März/ }).click();
  await expect(panel.getByText("An diesem Tag keine Termine.")).toBeVisible();
  await panel.getByRole("button", { name: "Zurück zu heute" }).click();
  await expect(agenda).toBeVisible();

  // The keyboard: one day in the tab order, the arrows move it.
  await today.focus();
  await page.keyboard.press("ArrowRight");
  await expect(week.getByRole("button", { name: /Donnerstag, 13\. März/ })).toBeFocused();

  // The next week, then back with "Heute".
  await panel.getByRole("button", { name: "Nächste Woche" }).click();
  await expect(week.locator('[aria-current="date"]')).toHaveCount(0);
  await panel.getByRole("button", { name: "Heute", exact: true }).click();
  await expect(week.locator('[aria-current="date"]')).toHaveCount(1);

  // The month behind the title, remembered on this device.
  const title = panel.getByRole("button", { name: /März 2031/ });
  await expect(title).toHaveAttribute("aria-expanded", "false");
  await title.click();
  await expect(panel.getByRole("table")).toBeVisible();
  await expect(panel.getByRole("table").locator('[aria-current="date"]')).toHaveCount(1);
  await page.reload();
  await page.locator("aside.sidebar").getByRole("tablist", { name: "Seitenleiste" }).getByRole("tab", { name: /^Kalender/ }).click();
  await expect(panel.getByRole("table")).toBeVisible();
  await panel.getByRole("button", { name: /März 2031/ }).click();
  await expect(panel.getByRole("group", { name: "Woche" })).toBeVisible();

  // The footer: all meetings, and connecting a calendar opens the settings.
  await expect(panel.getByRole("link", { name: "Alle Meetings" })).toBeVisible();
  await panel.getByRole("link", { name: "Kalender verbinden" }).click();
  await expect.poll(() => new URL(page.url()).hash).toMatch(/^#settings\/connections/);
  expect(errors).toEqual([]);
});

test("calendar tab: the titles start in one line with a 12-hour clock too", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Once is enough.");
  test.setTimeout(60_000);
  const clock = (value: string) => page.request.post("/api/command", { headers: { origin }, data: { action: "profile.clock", clock: value } });
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await clock("12");
  try {
    const panel = await openTab(page);
    const times = panel.locator(".sidebar-event-time").filter({ hasText: /^\d/ });
    await expect(times.filter({ hasText: "12:30" })).toHaveCount(1);
    const ends = await times.evaluateAll((all) => all.map((el) => Math.round(el.getBoundingClientRect().right)));
    expect(ends.length).toBeGreaterThan(2);
    expect(new Set(ends).size, ends.join(", ")).toBe(1);
  } finally {
    await clock("auto");
  }
});

test("calendar tab: one quiet line when nothing is planned", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Once is enough.");
  test.setTimeout(60_000);
  const panel = await openTab(page, true);
  await expect(panel.getByText("Nichts geplant in den nächsten 7 Tagen.")).toBeVisible();
  await expect(panel.locator(".skeleton")).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Jetzt beitreten" })).toHaveCount(0);
});

test("week numbers: switched on in the settings, in the strip and the month (#1904)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same panel slides out on phones (gallery scenes).");
  test.setTimeout(90_000);
  const panel = await openTab(page);
  const week = panel.getByRole("group", { name: "Woche" });
  await expect(week.getByRole("button")).toHaveCount(7);
  await expect(week.getByText("KW")).toHaveCount(0);

  // The switch, next to the time format: saved for the person.
  await page.goto("/#settings/appearance/week-numbers");
  const toggle = page.getByRole("switch", { name: "Kalenderwochen" });
  await expect(toggle).toHaveAttribute("aria-checked", "false", { timeout: 30_000 }); // The settings load when opened.
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect.poll(async () => (await (await page.request.get("/api/bootstrap")).json()).weekNumbers).toBe(true);

  // 12 March 2031 is in ISO week 11.
  await page.goto("/#home");
  await page.reload();
  await page.locator("aside.sidebar").getByRole("tablist", { name: "Seitenleiste" }).getByRole("tab", { name: /^Kalender/ }).click();
  await expect(week.locator(".sidebar-week-number")).toHaveText(/Kalenderwoche 11/);
  await panel.getByRole("button", { name: "Nächste Woche" }).click();
  await expect(week.locator(".sidebar-week-number")).toHaveText(/Kalenderwoche 12/);
  await panel.getByRole("button", { name: "Heute", exact: true }).click();
  await panel.getByRole("button", { name: /März 2031/ }).click();
  const month = panel.getByRole("table");
  await expect(month.getByRole("rowheader")).toHaveText(["9", "10", "11", "12", "13", "14"]);
  await expect(month.getByRole("rowheader", { name: "KW 11", exact: true })).toBeVisible();
  // The keyboard stays with the days.
  await month.locator('[data-date="2031-03-10"]').focus();
  await page.keyboard.press("ArrowLeft");
  await expect(month.locator('[data-date="2031-03-09"]')).toBeFocused();
});

// #2081: how far up and down from its middle a day is hit, in px.
const heights = (buttons: Element[]) =>
  buttons.map((el) => {
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2,
      y = r.top + r.height / 2;
    const hits = (at: number) => el.contains(document.elementFromPoint(x, at));
    let up = 0,
      down = 0;
    while (up < 40 && hits(y - up - 1)) up++;
    while (down < 40 && hits(y + down + 1)) down++;
    return up + down + 1;
  });
// Slid in and opened; a running meeting's dot goes on.
const settled = (page: Page) =>
  page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished.catch(() => {}))));
// A day's dot and the circle around its number: how much of the dot lies
// outside the circle, in px, and whether both have one colour.
const dotOf = (day: Element) => {
  const circle = [...day.querySelectorAll(".sidebar-month-day > span")].find((el) => getComputedStyle(el).borderRadius === "50%")!;
  const dot = getComputedStyle(day, "::after"),
    box = day.getBoundingClientRect(),
    bottom = box.bottom - parseFloat(dot.bottom) - parseFloat(getComputedStyle(day).borderBottomWidth);
  return { clear: bottom - parseFloat(dot.height) - circle.getBoundingClientRect().bottom, same: dot.backgroundColor === getComputedStyle(circle).backgroundColor };
};
test("a finger hits 44 px of a day in the strip and the month, a mouse at least 24 px", async ({ page }, info) => {
  const phone = info.project.name === "mobile";
  const panel = await openTab(page, false, phone);
  const least = phone ? 43 : 23;
  const week = panel.getByRole("group", { name: "Woche" }).getByRole("button");
  await expect(week).toHaveCount(7);
  // The dots of the days with entries are drawn.
  await expect(panel.locator(".sidebar-week-day.marked").first()).toBeVisible();
  await settled(page);
  expect(Math.min(...(await week.evaluateAll(heights)))).toBeGreaterThanOrEqual(least);
  // Today's dot is seen: below the filled circle, not in its colour inside it.
  expect((await panel.locator(".sidebar-week-day.today.marked").evaluate(dotOf)).clear).toBeGreaterThanOrEqual(0);
  await panel.getByRole("button", { name: /März 2031/ }).click();
  const month = panel.getByRole("table").getByRole("button");
  await expect(month).toHaveCount(31);
  await settled(page);
  expect(Math.min(...(await month.evaluateAll(heights)))).toBeGreaterThanOrEqual(least);
  const today = await panel.locator(".sidebar-month-grid td.today.marked").evaluate(dotOf);
  expect(today.clear >= 0 || !today.same).toBe(true);
});
