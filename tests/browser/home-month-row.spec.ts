import { test, expect, type Page } from "@playwright/test";

// Two displays of the start page (#1495, components/home/widgets.tsx): the
// Agenda widget as a month (a grid with today and marked days, paging, a
// picked day's events below, the keyboard) and "Recently edited" as one
// row of cards that scrolls sideways with arrows that show only when there
// is more. The browser's clock is fixed in March 2031 and the events are
// real records of a calendar view in that month – nothing depends on
// today's date.

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
test.use({ timezoneId: "Europe/Berlin" });
const NOW = new Date("2031-03-12T10:00:00+01:00");
const created: string[] = [];
let workspaceId = "";

async function command(page: Page, data: Record<string, unknown>) {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), await response.text()).toBeTruthy();
  return await response.json();
}

async function setUp(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await command(page, { action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  workspaceId = boot.workspace.id;
  const spaceId = boot.spaces[0].id;
  const tag = Math.random().toString(36).slice(2, 7);
  // A calendar with entries in March and April 2031.
  const calendar = (await command(page, { action: "page.create", workspaceId, spaceId, kind: "database", title: `Monatskalender ${tag}` })).id as string;
  created.push(calendar);
  const first = await (await page.request.get(`/api/pages/${calendar}`)).json();
  await command(page, {
    action: "database.update",
    pageId: calendar,
    version: first.database.version,
    fields: [
      { id: "title", name: "Titel", type: "text" },
      { id: "when", name: "Wann", type: "date" },
    ],
    views: [{ id: "cal", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "when" }],
  });
  for (const [title, when] of [
    ["Kick-off", "2031-03-03"],
    ["Review", "2031-03-03"],
    ["Offsite", "2031-03-20"],
    ["Aprilscherz", "2031-04-01"],
  ])
    await command(page, { action: "row.create", pageId: calendar, cells: { title, when } });
  // Enough pages for a row longer than the screen.
  for (let i = 1; i <= 10; i++) created.push((await command(page, { action: "page.create", workspaceId, spaceId, title: `Zeile ${tag} ${i}` })).id);
  await command(page, {
    action: "home.save",
    workspaceId,
    layout: {
      version: 1,
      widgets: [
        { id: "row", kind: "recent", size: "full", config: { mode: "edited", style: "row", max: 24 } },
        { id: "month", kind: "calendar", size: "m", config: { display: "month", sources: [{ pageId: calendar, viewId: "cal" }], tasks: false } },
      ],
      appearance: { header: { type: "none", value: "", position: 50 }, density: "comfortable", background: "none", icon: "", width: "normal" },
    },
  });
  await page.clock.setFixedTime(NOW);
}

test.afterEach(async ({ page }) => {
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.weekNumbers", weekNumbers: false } });
  for (const pageId of created.splice(0)) await page.request.post("/api/command", { headers: { origin }, data: { action: "page.delete", pageId } });
  if (workspaceId)
    for (let i = 0; i < 2; i++) await page.request.post("/api/command", { headers: { origin }, data: { action: "home.reset", workspaceId, scope: "personal" } });
});

test("agenda as a month: today, marks, a picked day, paging and the keyboard", async ({ page }, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setUp(page);
  await page.goto("/#home");
  const widget = page.locator('[data-widget-id="month"]');
  const grid = widget.getByRole("table", { name: "März 2031" });
  await expect(grid).toBeVisible();
  // Today stands out and shows first; days with entries say how many.
  await expect(grid.locator('[aria-current="date"]')).toHaveAttribute("data-date", "2031-03-12");
  await expect(widget.locator(".home-month-list")).toContainText("An diesem Tag keine Termine.");
  const third = grid.getByRole("button", { name: /3\. März.*2 Termine/ });
  await expect(third).toBeVisible();
  await expect(widget.locator("td.marked")).toHaveCount(2);
  await third.click();
  await expect(third).toHaveAttribute("aria-pressed", "true");
  await expect(widget.locator(".home-month-list")).toContainText("Kick-off");
  await expect(widget.locator(".home-month-list")).toContainText("Review");
  // The dot of a picked day stands below its circle, not on it.
  const below = await widget.locator("td.marked.picked").evaluate((cell) => {
    const dot = getComputedStyle(cell, "::after");
    return cell.getBoundingClientRect().bottom - parseFloat(dot.bottom) - parseFloat(dot.height) - cell.querySelector("button > span")!.getBoundingClientRect().bottom;
  });
  expect(below).toBeGreaterThan(0.5);
  // The keyboard: the arrows move the day, Enter picks it.
  await third.focus();
  await page.keyboard.press("ArrowDown");
  await expect(grid.locator('[data-date="2031-03-10"]')).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(grid.locator('[data-date="2031-03-11"]')).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(grid.locator('[data-date="2031-03-11"]')).toHaveAttribute("aria-pressed", "true");
  await expect(widget.locator(".home-month-list")).toContainText("An diesem Tag keine Termine.");
  // The next month, asked for by the widget itself; back with "Heute".
  await widget.getByRole("button", { name: "Nächster Monat" }).click();
  const april = widget.getByRole("table", { name: "April 2031" });
  await expect(april).toBeVisible();
  await expect(widget.locator(".home-month-list")).toContainText("Wähle einen Tag");
  await april.getByRole("button", { name: /1\. April.*1 Termin/ }).click();
  await expect(widget.locator(".home-month-list")).toContainText("Aprilscherz");
  await widget.getByRole("button", { name: "Heute", exact: true }).click();
  await expect(grid).toBeVisible();
  // An entry opens its record, as in the list: over the start page, on a phone in its database.
  await widget.locator('[data-date="2031-03-20"]').click();
  await widget.locator(".home-month-list").getByRole("button", { name: /Offsite/ }).click();
  if (info.project.name !== "mobile") {
    await expect(page.locator(".record-dialog")).toBeVisible();
    expect(await page.evaluate(() => location.hash)).toBe("#home");
  } else {
    await expect.poll(() => page.evaluate(() => location.hash)).toContain("row=");
    await page.goto("/#home");
    await expect(page.locator(".home-month-grid")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  }
  expect(errors).toEqual([]);
});

test("recently edited as a row: one line that scrolls sideways, arrows only when there is more", async ({ page }, info) => {
  test.setTimeout(90_000);
  await setUp(page);
  await page.goto("/#home");
  const row = page.locator('[data-widget-id="row"] .recent-row');
  const track = row.locator(".recent-row-track");
  await expect(track.locator(".recent-card").first()).toBeVisible();
  expect(await track.locator(".recent-card").count()).toBeGreaterThan(10);
  // One line: every card on the same top.
  const tops = await track.locator(".recent-card").evaluateAll((cards) => new Set(cards.map((c) => Math.round(c.getBoundingClientRect().top))).size);
  expect(tops).toBe(1);
  const left = row.getByRole("button", { name: "Nach links scrollen" });
  const right = row.getByRole("button", { name: "Nach rechts scrollen" });
  await expect(left).toBeHidden();
  await expect(right).toBeVisible();
  await right.click();
  await expect.poll(() => track.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await expect(left).toBeVisible();
  // It stops with a card beside the soft edge (48 px) and the arrow, not under
  // them: after the arrow, which glides there, and wherever it is scrolled to.
  const firstCard = () =>
    track.evaluate((el) => {
      const from = el.getBoundingClientRect().left;
      return Math.round(Math.min(...[...el.querySelectorAll(".recent-card")].map((c) => c.getBoundingClientRect().left - from).filter((x) => x >= 0)));
    });
  await expect.poll(firstCard).toBe(48);
  await track.evaluate((el) => el.scrollTo({ left: 200 }));
  await expect.poll(firstCard).toBe(48);
  // At the end: no arrow to the right.
  await track.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
  await expect(right).toBeHidden();
  if (info.project.name === "mobile")
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});

test("agenda as a month: the week numbers of the personal switch (#1904)", async ({ page }) => {
  test.setTimeout(90_000);
  await setUp(page);
  await command(page, { action: "profile.weekNumbers", weekNumbers: true });
  await page.goto("/#home");
  const grid = page.locator('[data-widget-id="month"]').getByRole("table", { name: "März 2031" });
  await expect(grid.getByRole("rowheader")).toHaveText(["9", "10", "11", "12", "13", "14"]);
  await expect(grid.getByRole("rowheader", { name: "KW 9", exact: true })).toBeVisible();
  // The days keep their room: nothing runs out of the widget.
  expect(await grid.evaluate((el) => el.scrollWidth <= el.parentElement!.clientWidth + 1)).toBe(true);
});
