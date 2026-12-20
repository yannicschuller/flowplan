import { test, expect, type Page } from "@playwright/test";

// #869: a record without a valid period gets one by pointer – its title
// dragged from the outline onto the timeline, or drawn (or clicked) in its
// own empty lane – with a ghost bar snapped to the grid. Scheduled bars
// keep their gestures; readers and phones keep the date dialog only.

const DAY = 86400000;
const key = (day: number) => new Date(day * DAY).toISOString().slice(0, 10);
// The first of this month as the app sees it (the browser's local date):
// where a month-scale timeline without a saved range opens
// (initialLeft in modules/database-model/timeline-scale.ts).
const monthStartDay = () => {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), 1) / DAY;
};

async function fixture(page: Page, name: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const p = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: name });
  const read = async () => (await page.request.get(`/api/pages/${p.id}`)).json();
  await command({
    action: "database.update",
    pageId: p.id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "start", name: "Beginn", type: "date", noTime: true },
      { id: "end", name: "Ende", type: "date", noTime: true },
    ],
    views: [
      {
        id: "timeline",
        name: "Plan",
        type: "timeline",
        filters: [],
        sorts: [],
        dateField: "start",
        endDateField: "end",
        timeline: { scale: "month", showWeekends: true },
      },
    ],
  });
  // The records' days counted from the left edge of what the timeline
  // shows when it opens, so every slot the gestures aim at (up to first +
  // 10) is in view: counted from today they left the visible ~28 days of
  // the 1440 px window from the 18th of a month on.
  const first = monthStartDay() + 2;
  const row = (title: string, start = "", end = "") => command({ action: "row.create", pageId: p.id, cells: { title, start, end } });
  const plan = await row("Plan", key(first), key(first + 1));
  const a = await row("Offen A"),
    b = await row("Offen B"),
    c = await row("Offen C"),
    d = await row("Offen D");
  const period = async (id: string) => {
    const r = (await read()).rows.find((x: { id: string }) => x.id === id);
    return `${r.cells.start || ""}..${r.cells.end || ""}`;
  };
  return { page: p, read, period, first, rows: { plan, a, b, c, d } };
}

test("dragging an undated record onto the timeline, drawing and clicking in its lane schedule it; bars still move", async ({ page }, info) => {
  test.skip(info.project.name === "mobile", "Mouse gestures; phones keep the date dialog (below).");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.emulateMedia({ colorScheme: "dark" });
  const f = await fixture(page, `Planen per Zeiger ${Date.now()}`);
  await page.goto(`/#page=${f.page.id}`);
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  const line = (id: string) => timeline.locator(`[data-row-id="${id}"]`);
  await expect(timeline.locator(".timeline-entry")).toHaveCount(5);
  const planBar = line(f.rows.plan.id).locator(".timeline-range");
  await expect(planBar).toBeVisible();
  const dw = await timeline.locator(".timeline-grid").evaluate((el) => parseFloat(el.style.getPropertyValue("--timeline-day")));
  expect(dw).toBe(32);
  // The middle of a day's column, from Plan's bar (it starts on `first`).
  const bar = (await planBar.boundingBox())!;
  const x = (day: number) => bar.x + (day - f.first + 0.5) * dw;
  const middle = async (id: string) => {
    const box = (await line(id).locator(".timeline-lane").boundingBox())!;
    return box.y + box.height / 2;
  };

  // Without a valid period: the button still opens the dialog and says
  // the row can be dragged.
  const unscheduled = line(f.rows.a.id).getByRole("button", { name: "Ohne gültigen Zeitraum", exact: true });
  await expect(unscheduled).toHaveAccessibleDescription("oder die Zeile auf die Timeline ziehen");
  await unscheduled.click();
  const dialog = page.getByRole("dialog", { name: "Zeitraum bearbeiten", exact: true });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
  await expect(dialog).toHaveCount(0);

  // 1. A's title dragged into Plan's lane: a ghost there, snapped to the
  // day; dropped, A gets that day – Plan stays where it is.
  const title = line(f.rows.a.id).locator(".timeline-name");
  await expect(title).toHaveClass(/is-placeable/);
  const t = (await title.boundingBox())!;
  const planY = await middle(f.rows.plan.id);
  await page.mouse.move(t.x + 20, t.y + t.height / 2);
  await page.mouse.down();
  await page.mouse.move(x(f.first + 5) - 8, planY, { steps: 8 });
  await page.mouse.move(x(f.first + 5), planY, { steps: 2 });
  const ghost = line(f.rows.plan.id).locator(".timeline-ghost");
  await expect(ghost).toHaveAttribute("data-start", key(f.first + 5));
  await expect(ghost).toHaveAttribute("data-end", key(f.first + 5));
  await expect(ghost).toContainText("Offen A");
  // The axis marks the day.
  await expect(timeline.locator(".timeline-axis-highlight")).toBeVisible();
  await timeline.screenshot({ path: info.outputPath("timeline-schedule-ghost-dark.png"), animations: "disabled" });
  await page.mouse.up();
  await expect.poll(() => f.period(f.rows.a.id)).toBe(`${key(f.first + 5)}..${key(f.first + 5)}`);
  expect(await f.period(f.rows.plan.id)).toBe(`${key(f.first)}..${key(f.first + 1)}`);
  await expect(timeline.locator(".timeline-ghost")).toHaveCount(0);
  await expect(line(f.rows.a.id).locator(".timeline-range")).toBeVisible();
  // Scheduled now: its title opens the record again, its lane is closed.
  await expect(line(f.rows.a.id).locator(".timeline-name")).not.toHaveClass(/is-placeable/);
  await expect(line(f.rows.a.id).locator(".timeline-lane")).not.toHaveClass(/is-open/);

  // 2. Drawn in B's own lane from day +3 to day +6.
  const bY = await middle(f.rows.b.id);
  await page.mouse.move(x(f.first + 3), bY);
  await page.mouse.down();
  await page.mouse.move(x(f.first + 6), bY, { steps: 8 });
  const drawn = line(f.rows.b.id).locator(".timeline-ghost");
  await expect(drawn).toHaveAttribute("data-start", key(f.first + 3));
  await expect(drawn).toHaveAttribute("data-end", key(f.first + 6));
  await page.mouse.up();
  await expect.poll(() => f.period(f.rows.b.id)).toBe(`${key(f.first + 3)}..${key(f.first + 6)}`);
  await expect(line(f.rows.b.id).locator(".timeline-range")).toBeVisible();

  // 3. A click in C's lane: the hovered day shows, the click sets it.
  const cY = await middle(f.rows.c.id);
  await page.mouse.move(x(f.first + 8), cY);
  await expect(line(f.rows.c.id).locator(".timeline-ghost.is-hint")).toHaveAttribute("data-start", key(f.first + 8));
  await page.mouse.click(x(f.first + 8), cY);
  await expect.poll(() => f.period(f.rows.c.id)).toBe(`${key(f.first + 8)}..${key(f.first + 8)}`);

  // 4. A scheduled bar still moves as before (once the last change is in).
  await expect(line(f.rows.plan.id).locator(".timeline-range-body")).toHaveAttribute("aria-disabled", "false");
  await page.mouse.move(bar.x + 20, bar.y + bar.height / 2);
  await page.mouse.down();
  await page.mouse.move(bar.x + 20 + 2 * dw, bar.y + bar.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(() => f.period(f.rows.plan.id)).toBe(`${key(f.first + 2)}..${key(f.first + 3)}`);

  // Escape while dragging puts everything back.
  await expect(line(f.rows.plan.id).locator(".timeline-range-body")).toHaveAttribute("aria-disabled", "false");
  const dTitle = line(f.rows.d.id).locator(".timeline-name"),
    dt = (await dTitle.boundingBox())!;
  await page.mouse.move(dt.x + 20, dt.y + dt.height / 2);
  await page.mouse.down();
  await page.mouse.move(x(f.first + 10), await middle(f.rows.d.id), { steps: 8 });
  await expect(line(f.rows.d.id).locator(".timeline-ghost")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(timeline.locator(".timeline-ghost:not(.is-hint)")).toHaveCount(0);
  expect(await f.period(f.rows.d.id)).toBe("..");
  expect(errors).toEqual([]);
});

test("readers and read-only date properties cannot schedule by pointer; phones keep the dialog", async ({ page }, info) => {
  const mobile = info.project.name === "mobile";
  const f = await fixture(page, `Planen nur lesen ${info.project.name} ${Date.now()}`);
  await page.goto(`/#page=${f.page.id}`);
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  const line = (id: string) => timeline.locator(`[data-row-id="${id}"]`);
  const lane = line(f.rows.a.id).locator(".timeline-lane");
  const unscheduled = line(f.rows.a.id).getByRole("button", { name: "Ohne gültigen Zeitraum", exact: true });
  await expect(unscheduled).toBeEnabled();

  if (mobile) {
    // By touch the title scrolls: a swipe from it onto the timeline
    // schedules nothing, a tap in the lane neither; the dialog does.
    const title = line(f.rows.a.id).locator(".timeline-name");
    const t = (await title.boundingBox())!,
      box = (await lane.boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
    await touch("touchStart", t.x + 20, t.y + t.height / 2);
    for (let i = 1; i <= 6; i++) await touch("touchMove", t.x + 20 + i * 30, box.y + box.height / 2);
    await touch("touchEnd", 0, 0);
    await page.touchscreen.tap(page.viewportSize()!.width - 40, box.y + box.height / 2);
    await cdp.detach();
    await page.waitForTimeout(300);
    expect(await f.period(f.rows.a.id)).toBe("..");
    await unscheduled.click();
    const dialog = page.getByRole("dialog", { name: "Zeitraum bearbeiten", exact: true });
    await dialog.getByLabel("Beginn", { exact: true }).fill(key(f.first + 4));
    await dialog.getByRole("button", { name: "Zeitraum speichern", exact: true }).click();
    await expect.poll(() => f.period(f.rows.a.id)).toBe(`${key(f.first + 4)}..`);
    return;
  }

  // A date property this person may not change: no gesture.
  // The page itself, also with the app's ?rows=… (modules/database-model/ui/page-rows.ts).
  const pageAnswer = (url: URL) => url.pathname === `/api/pages/${f.page.id}`;
  await page.route(pageAnswer, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), readOnlyFields: ["end"] } });
  });
  await page.reload();
  await expect(line(f.rows.plan.id).locator(".timeline-range")).toBeVisible();
  await expect(lane).not.toHaveClass(/is-open/);
  await expect(line(f.rows.a.id).locator(".timeline-name")).not.toHaveClass(/is-placeable/);

  // A reader: the button is disabled, nothing drags, a click sets nothing.
  await page.unroute(pageAnswer);
  await page.route(pageAnswer, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), role: "viewer" } });
  });
  await page.reload();
  await expect(unscheduled).toBeDisabled({ timeout: 15_000 });
  await expect(lane).not.toHaveClass(/is-open/);
  const right = page.viewportSize()!.width - 80;
  const title = line(f.rows.a.id).locator(".timeline-name"),
    t = (await title.boundingBox())!,
    planLane = (await line(f.rows.plan.id).locator(".timeline-lane").boundingBox())!,
    box = (await lane.boundingBox())!;
  await page.mouse.click(right, box.y + box.height / 2);
  await page.mouse.move(t.x + 20, t.y + t.height / 2);
  await page.mouse.down();
  await page.mouse.move(right, planLane.y + planLane.height / 2, { steps: 8 });
  await expect(timeline.locator(".timeline-ghost")).toHaveCount(0);
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(await f.period(f.rows.a.id)).toBe("..");
});
