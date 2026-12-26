import { test, expect, type Page } from "@playwright/test";
import { z } from "zod";
import { bootstrapId } from "../helpers/bootstrap-result";
import { switchOn } from "./workspace-modules";

// "Alle Kalender" (modules/screens/ui/all-calendars.tsx, #1738): opened from the
// sidebar's Meetings tab, the entries of every calendar and the meetings in
// one month or week, each calendar shown or hidden and that remembered, a
// click opens the record; on a phone the month with the chosen day's list.
// The clock is fixed on a Wednesday in 2031 and the requests are answered
// here (tests/all-calendars.test.ts checks the server) – nothing depends on
// today's date.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.use({ timezoneId: "Europe/Berlin" });
const TEAM = "00000000-0000-4000-8000-00000000ca01",
  HOME = "00000000-0000-4000-8000-00000000ca02",
  ROW = "00000000-0000-4000-8000-00000000ce01";
const askedSchema = z.object({ from: z.string(), to: z.string(), hidden: z.array(z.string()), zone: z.string() });
type Asked = z.output<typeof askedSchema>;
let restore: (() => Promise<void>) | null = null;
test.afterEach(async () => {
  await restore?.();
  restore = null;
});

async function start(page: Page, capped = false) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.sidebarTabs", sidebarTabs: true } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  restore = await switchOn(page.request, bootstrapId(boot.workspace), ["scheduling"]);
  await page.clock.setFixedTime(new Date("2031-03-12T10:00:00+01:00"));
  const asked: Asked[] = [];
  const event = (id: string, pageId: string, title: string, start: string, end: string) => ({ id, pageId, rowId: ROW, title, start, end, timed: start.includes("T") });
  const events = [
    event("1", TEAM, "Kick-off", "2031-03-12T09:00:00Z", "2031-03-12T10:30:00Z"),
    event("2", TEAM, "Klausur", "2031-03-13", "2031-03-14"),
    event("3", HOME, "Zahnarzt", "2031-03-12T14:00:00Z", "2031-03-12T15:00:00Z"),
    event("4", HOME, "April-Termin", "2031-04-16", "2031-04-16"),
    event("5", TEAM, "Nachtschicht", "2031-03-11T21:00:00Z", "2031-03-12T05:00:00Z"),
  ];
  await page.route("**/api/home/calendars", (route) => {
    const body = askedSchema.parse(route.request().postDataJSON());
    asked.push(body);
    return route.fulfill({
      json: {
        from: body.from,
        to: body.to,
        calendars: [
          { id: TEAM, name: "Team" },
          { id: HOME, name: "Zuhause", color: "#ff9500" },
        ],
        events: events.filter((e) => !body.hidden.includes(e.pageId) && e.start.slice(0, 10) <= body.to && e.end.slice(0, 10) >= body.from),
        capped,
      },
    });
  });
  await page.route("**/api/scheduling/meetings?*", (route) =>
    route.fulfill({
      json: {
        meetings: [
          { id: "00000000-0000-4000-8000-00000000aa01", title: "Design-Review", start: Date.parse("2031-03-12T12:00:00Z"), end: Date.parse("2031-03-12T13:00:00Z"), timeZone: "Europe/Berlin", status: "scheduled", series: false, response: "accepted", organizer: true, people: 3, call: false, callRunning: false },
        ],
      },
    }),
  );
  return asked;
}

test("all calendars: month and week, one hidden and remembered, a click opens the record", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The phone has its own test below.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const asked = await start(page);
  await page.goto("/#home");
  const sidebar = page.locator("aside.sidebar");
  await sidebar.getByRole("tab", { name: /^Meetings/ }).click();
  await sidebar.getByRole("link", { name: "Alle Kalender" }).click();
  await expect.poll(() => new URL(page.url()).hash).toBe("#calendars");
  const screen = page.locator(".all-calendars");
  await expect(screen.getByRole("heading", { name: "Alle Kalender", level: 1 })).toBeVisible();

  // The month's grid only, and everything on its day.
  const day = (date: string) => screen.locator(`.calendar-day[data-day="${date}"]`);
  await expect(day("2031-03-12").getByRole("button", { name: /Kick-off/ })).toBeVisible();
  await expect(day("2031-03-12").getByRole("button", { name: /Zahnarzt/ })).toBeVisible();
  await expect(day("2031-03-12").getByRole("button", { name: /Design-Review/ })).toBeVisible();
  await expect(day("2031-03-14").getByRole("button", { name: /Klausur/ })).toBeVisible();
  expect(asked[0]).toMatchObject({ from: "2031-02-24", to: "2031-04-06", hidden: [], zone: "Europe/Berlin" });
  // In its calendar's colour.
  await expect(day("2031-03-12").locator(".calendar-chip").filter({ hasText: "Zahnarzt" })).toHaveAttribute("style", /#ff9500/);
  // Nothing to create or change here.
  await expect(screen.locator(".calendar-edit")).toHaveCount(0);
  await expect(screen.getByRole("button", { name: "Abonnieren" })).toHaveCount(0);

  // A calendar hidden: gone at once, not asked for again, and remembered.
  await screen.getByRole("checkbox", { name: "Zuhause" }).uncheck();
  await expect(screen.getByRole("button", { name: /Zahnarzt/ })).toHaveCount(0);
  await expect.poll(() => asked.at(-1)?.hidden).toEqual([HOME]);
  await screen.getByRole("checkbox", { name: "Meetings" }).uncheck();
  await expect(screen.getByRole("button", { name: /Design-Review/ })).toHaveCount(0);

  // The week: its seven days.
  await screen.getByLabel("Kalender: Ansicht", { exact: true }).selectOption("week");
  await expect(screen.locator(".calendar-hours-column")).toHaveCount(7);
  await expect(screen.locator(".calendar-time-event").filter({ hasText: "Kick-off" })).toBeVisible();
  await expect.poll(() => asked.at(-1)).toMatchObject({ from: "2031-03-10", to: "2031-03-16" });

  await page.reload();
  await expect(screen.locator(".calendar-hours-column")).toHaveCount(7);
  await expect(screen.getByRole("checkbox", { name: "Zuhause" })).not.toBeChecked();
  await expect(screen.getByRole("checkbox", { name: "Meetings" })).not.toBeChecked();
  await expect(screen.getByRole("checkbox", { name: "Team" })).toBeChecked();

  // A click opens the record.
  await screen.locator(".calendar-time-event").filter({ hasText: "Kick-off" }).locator(".calendar-time-body").click();
  await expect.poll(() => page.url()).toContain(`page=${TEAM}&row=${ROW}`);
  expect(errors).toEqual([]);
});

test("all calendars on a phone: the month with the chosen day's events, more than fit says so", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "The phone's month.");
  await start(page, true);
  await page.goto("/#calendars");
  const screen = page.locator(".all-calendars");
  // Today's list below the month; the calendars folded above it.
  const list = screen.getByRole("region", { name: /Einträge am 2031-03-12/ });
  await expect(list.getByRole("button", { name: /Nachtschicht/ })).toContainText("bis 06:00");
  await expect(list.getByRole("button", { name: /Kick-off/ })).toBeVisible();
  await expect(screen.getByRole("checkbox", { name: "Zuhause" })).toBeHidden();
  await expect(screen.getByText(/Es gibt mehr Termine, als hier Platz haben/)).toBeVisible();
  await screen.getByText(/3 von 3/).click();
  await screen.getByRole("checkbox", { name: "Team" }).uncheck();
  await expect(list.getByRole("button", { name: /Kick-off/ })).toHaveCount(0);
  await expect(list.getByRole("button", { name: /Zahnarzt/ })).toBeVisible();
  // Another day by a tap; nothing is wider than the screen.
  await screen.locator('.calendar-day[data-day="2031-03-13"] > button').first().click();
  await expect(screen.getByRole("region", { name: /2031-03-13/ })).toContainText("Keine Einträge an diesem Tag.");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
});
