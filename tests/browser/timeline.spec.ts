import { test, expect, type Page, type Locator } from "@playwright/test";
import { searchView } from "./database-controls";

// The timeline's settings card (#390): opened when it is closed.
async function settings(scope: Page | Locator) {
  const button = scope.getByRole("button", { name: "Timeline-Einstellungen", exact: true }).first();
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
  return scope.getByRole("group", { name: "Timeline-Einstellungen", exact: true });
}

async function fixture(page: Page, name: string) {
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", {
      headers: { origin },
      data,
    });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const area = await command({
    action: "space.create",
    workspaceId: boot.workspace.id,
    name,
    private: true,
  });
  const create = async (kind: string, title: string) =>
    command({
      action: "page.create",
      workspaceId: boot.workspace.id,
      spaceId: area.id,
      kind,
      title,
    });
  const source = await create("database", name),
    read = async () =>
      (await page.request.get(`/api/pages/${source.id}`)).json();
  const fields = [
    { id: "title", name: "Name", type: "text" },
    { id: "start", name: "Beginn", type: "date" },
    { id: "end", name: "Ende", type: "date" },
  ];
  const views = [
    {
      id: "timeline",
      name: "Timeline",
      type: "timeline",
      filters: [],
      sorts: [],
      dateField: "start",
      endDateField: "end",
      timeline: { scale: "month", showWeekends: true },
    },
    {
      id: "calendar",
      name: "Kalender",
      type: "calendar",
      filters: [],
      sorts: [],
      dateField: "start",
      endDateField: "end",
    },
  ];
  await command({
    action: "database.update",
    pageId: source.id,
    version: 1,
    fields,
    views,
  });
  const a = await command({
    action: "row.create",
    pageId: source.id,
    cells: { title: "Plan", start: "2026-09-22", end: "2026-09-23" },
  });
  const b = await command({
    action: "row.create",
    pageId: source.id,
    cells: { title: "Ohne Termin", start: "", end: "" },
  });
  const cleanup = async () => {
    const boot = await (await page.request.get("/api/bootstrap")).json(),
      space = boot.managedSpaces.find((s: any) => s.id === area.id);
    if (space) {
      await command({
        action: "space.delete",
        spaceId: area.id,
        version: space.version,
        confirmName: name,
      });
      await command({
        action: "space.purge",
        spaceId: area.id,
        version: space.version + 1,
        confirmName: name,
      });
    }
  };
  return {
    origin,
    command,
    create,
    source,
    read,
    a,
    b,
    fields,
    views,
    cleanup,
  };
}
async function drag(page: Page, locator: Locator, dx: number, mobile: boolean) {
  await expect(locator).toBeEnabled();
  await locator.scrollIntoViewIfNeeded();
  const box = (await locator.boundingBox())!,
    x = box.x + Math.min(20, box.width / 2),
    y = box.y + box.height / 2;
  if (mobile) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y, id: 1 }],
    });
    // A bar moves by touch once it has been held (a swipe scrolls); its
    // edge handles move at once, holding does not hurt there.
    await page.waitForTimeout(500);
    for (let i = 1; i <= 6; i++)
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x: x + (dx * i) / 6, y, id: 1 }],
      });
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    await cdp.detach();
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y, { steps: 6 });
    await page.mouse.up();
  }
}
test("timeline scales persist, mouse and touch shift and resize ranges, keyboard and date dialog schedule records", async ({
  page,
}, info) => {
  const f = await fixture(
      page,
      `Timeline gestures ${info.project.name} ${Date.now()}`,
    ),
    mobile = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(`/#page=${f.source.id}`);
    const timeline = page.getByRole("region", {
      name: "Timeline",
      exact: true,
    });
    // "Gehe zu" puts the day at the left edge of the lanes (#390).
    await (await settings(timeline))
      .getByLabel("Timeline: Datum", { exact: true })
      .fill("2026-09-21");
    const row = timeline.locator(`[data-row-id="${f.a.id}"]`),
      body = row.locator(".timeline-range-body");
    await expect(body).toHaveAttribute(
      "aria-label",
      "Plan: 2026-09-22 bis 2026-09-23",
    );
    await drag(page, body, 32, mobile);
    await expect
      .poll(
        async () =>
          (await f.read()).rows.find((r: any) => r.id === f.a.id).cells,
      )
      .toMatchObject({ start: "2026-09-23", end: "2026-09-24" });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await drag(
      page,
      row.getByRole("button", { name: "Ende von Plan ziehen", exact: true }),
      32,
      mobile,
    );
    await expect(body).toHaveAttribute(
      "aria-label",
      "Plan: 2026-09-23 bis 2026-09-25",
    );
    // A dropped bar shows its new dates while they are saved; the next
    // gesture waits until the bar takes input again.
    await expect(body).toBeEnabled();
    await drag(
      page,
      row.getByRole("button", { name: "Beginn von Plan ziehen", exact: true }),
      -32,
      mobile,
    );
    await expect(body).toHaveAttribute(
      "aria-label",
      "Plan: 2026-09-22 bis 2026-09-25",
    );
    await expect(body).toBeEnabled();
    await body.focus();
    await page.keyboard.press("Alt+ArrowRight");
    await expect(body).toHaveAttribute(
      "aria-label",
      "Plan: 2026-09-23 bis 2026-09-26",
    );
    await expect(body).toBeEnabled();
    await expect(body).toBeFocused();
    await page.keyboard.press("Alt+Shift+ArrowRight");
    await expect(body).toHaveAttribute(
      "aria-label",
      "Plan: 2026-09-23 bis 2026-09-27",
    );
    const grip = row.getByRole("button", {
      name: "Ende von Plan ziehen",
      exact: true,
    });
    await expect(grip).toBeEnabled();
    await grip.focus();
    await page.keyboard.press("ArrowRight");
    await expect(body).toHaveAttribute(
      "aria-label",
      "Plan: 2026-09-23 bis 2026-09-28",
    );
    await expect(grip).toBeEnabled();
    await expect(grip).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(body).toHaveAttribute(
      "aria-label",
      "Plan: 2026-09-23 bis 2026-09-27",
    );
    await timeline
      .getByRole("button", {
        name: "Zeitraum für Ohne Termin bearbeiten",
        exact: true,
      })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Zeitraum bearbeiten",
      exact: true,
    });
    await dialog.getByLabel("Beginn", { exact: true }).fill("2026-09-21");
    await dialog.getByLabel("Ende", { exact: true }).fill("2026-09-24");
    await dialog
      .getByRole("button", { name: "Zeitraum speichern", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(
        async () =>
          (await f.read()).rows.find((r: any) => r.id === f.b.id).cells,
      )
      .toMatchObject({ start: "2026-09-21", end: "2026-09-24" });
    for (const scale of ["week", "quarter", "year", "month"]) {
      await timeline.getByLabel("Timeline: Maßstab").selectOption(scale);
      await expect
        .poll(async () => (await f.read()).database.views[0].timeline.scale)
        .toBe(scale);
    }
    await (await settings(timeline))
      .getByRole("checkbox", { name: "Wochenenden markieren", exact: true })
      .uncheck();
    await expect
      .poll(
        async () => (await f.read()).database.views[0].timeline.showWeekends,
      )
      .toBe(false);
    await page.reload();
    await expect(timeline.getByLabel("Timeline: Maßstab")).toHaveValue("month");
    await expect(
      (await settings(timeline)).getByRole("checkbox", {
        name: "Wochenenden markieren",
        exact: true,
      }),
    ).not.toBeChecked();
    await (await settings(timeline))
      .getByLabel("Timeline: Datum", { exact: true })
      .fill("2026-09-21");
    // › moves on by 80 % of the visible lanes, ‹ back again.
    const lanes = await timeline.locator(".timeline-scroll").evaluate((el) => el.clientWidth - parseFloat(getComputedStyle(el.firstElementChild!).getPropertyValue("--timeline-label")));
    await timeline
      .getByRole("button", { name: "Timeline: nächster Zeitraum", exact: true })
      .click();
    const ahead = new Date(Date.parse("2026-09-21") + Math.floor((Math.round(lanes * 0.8) / 32) + 0.01) * 86400000).toISOString().slice(0, 10);
    await expect(
      (await settings(timeline)).getByLabel("Timeline: Datum", { exact: true }),
    ).toHaveValue(ahead);
    await timeline
      .getByRole("button", { name: "Timeline: vorheriger Zeitraum", exact: true })
      .click();
    await expect(
      (await settings(timeline)).getByLabel("Timeline: Datum", { exact: true }),
    ).toHaveValue("2026-09-21");
    await searchView(page, "Ohne Termin");
    await expect(timeline.locator(".timeline-entry")).toHaveCount(1);
    await searchView(page, "");
    await page.screenshot({
      path: `test-results/${info.project.name}-timeline.png`,
      fullPage: true,
      animations: "disabled",
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
    ).toBe(false);
    expect(errors).toEqual([]);
  } finally {
    test.setTimeout(90_000);
    await f.cleanup();
  }
});
test("dragging either edge of a three-day bar onto the other makes it a one-day range", async ({
  page,
}, info) => {
  const f = await fixture(page, `Timeline one day ${info.project.name} ${Date.now()}`),
    mobile = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    const byEnd = await f.command({ action: "row.create", pageId: f.source.id, cells: { title: "Ende", start: "2026-09-22", end: "2026-09-24" } }),
      byStart = await f.command({ action: "row.create", pageId: f.source.id, cells: { title: "Beginn", start: "2026-09-22", end: "2026-09-24" } });
    await page.goto(`/#page=${f.source.id}`);
    const timeline = page.getByRole("region", { name: "Timeline", exact: true });
    await (await settings(timeline)).getByLabel("Timeline: Datum", { exact: true }).fill("2026-09-21");
    const cells = async (id: string) => (await f.read()).rows.find((r: any) => r.id === id).cells;
    // The right handle two days (64 px in the month scale) to the left: the
    // bar turns into a one-day bar on its way and the drop saves one day.
    const endRow = timeline.locator(`[data-row-id="${byEnd.id}"]`);
    await expect(endRow.locator(".timeline-range-body")).toHaveAttribute("aria-label", "Ende: 2026-09-22 bis 2026-09-24");
    await drag(page, endRow.getByRole("button", { name: "Ende von Ende ziehen", exact: true }), -64, mobile);
    await expect.poll(() => cells(byEnd.id)).toMatchObject({ start: "2026-09-22", end: "2026-09-22" });
    await expect(endRow.locator(".timeline-range-body")).toHaveAttribute("aria-label", "Ende: 2026-09-22 bis 2026-09-22");
    // One day rests as the milestone on that day.
    await expect(endRow.locator(".timeline-range.milestone")).toHaveCount(1);
    // The left handle past the end (four days to the right): it stops on
    // the end's day.
    const startRow = timeline.locator(`[data-row-id="${byStart.id}"]`);
    await drag(page, startRow.getByRole("button", { name: "Beginn von Beginn ziehen", exact: true }), 128, mobile);
    await expect.poll(() => cells(byStart.id)).toMatchObject({ start: "2026-09-24", end: "2026-09-24" });
    await expect(startRow.locator(".timeline-range-body")).toHaveAttribute("aria-label", "Beginn: 2026-09-24 bis 2026-09-24");
    await expect(startRow.locator(".timeline-range.milestone")).toHaveCount(1);
    await expect(timeline.getByRole("alert")).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    test.setTimeout(90_000);
    await f.cleanup();
  }
});
test("one-day records as bars (#823): the setting turns the diamond into a one-day bar whose end handle drags it out to two days", async ({
  page,
}, info) => {
  const f = await fixture(page, `Timeline one-day bars ${info.project.name} ${Date.now()}`),
    mobile = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    // An all-day task without an end, waiting for "Plan" (an arrow).
    await f.command({
      action: "database.update",
      pageId: f.source.id,
      version: (await f.read()).database.version,
      fields: [...f.fields, { id: "after", name: "Wartet auf", type: "relation", relationPage: f.source.id }],
      views: f.views.map((v) => (v.id === "timeline" ? { ...v, timeline: { ...v.timeline, dependencyField: "after" } } : v)),
    });
    const task = await f.command({ action: "row.create", pageId: f.source.id, cells: { title: "Ganztags", start: "2026-09-25", end: "", after: [f.a.id] } });
    await page.goto(`/#page=${f.source.id}`);
    const timeline = page.getByRole("region", { name: "Timeline", exact: true });
    const card = await settings(timeline);
    await card.getByLabel("Timeline: Datum", { exact: true }).fill("2026-09-21");
    const row = timeline.locator(`[data-row-id="${task.id}"]`);
    // Off (default): a diamond without handles.
    await expect(row.locator(".timeline-range.milestone")).toHaveCount(1);
    await expect(row.getByRole("button", { name: "Ende von Ganztags ziehen", exact: true })).toHaveCount(0);
    const shot = (name: string) => page.screenshot({ path: `test-results/timeline-one-day-bars/${info.project.name}-${name}.png`, animations: "disabled" });
    await shot("off");
    await card.getByLabel("Eintägige Einträge als Balken", { exact: true }).check();
    await expect.poll(async () => (await f.read()).database.views.find((v: any) => v.id === "timeline").timeline.milestoneOnlyField).toBe(true);
    await page.getByRole("button", { name: "Timeline-Einstellungen", exact: true }).click();
    // On: a bar one day wide (32 px in the month scale) with both handles,
    // the arrow from "Plan" ends at its start.
    const bar = row.locator(".timeline-range");
    await expect(bar).not.toHaveClass(/milestone/);
    expect(Math.round((await bar.boundingBox())!.width)).toBe(32);
    await expect(row.getByRole("button", { name: "Beginn von Ganztags ziehen", exact: true })).toHaveCount(1);
    await expect(page.locator(`.timeline-dependencies > path[data-link="${f.a.id}>${task.id}"]`)).toHaveCount(1);
    await shot("on");
    // The bar is nearly all edge: a click on one opens the record, too.
    const end = row.getByRole("button", { name: "Ende von Ganztags ziehen", exact: true }),
      record = page.getByRole("dialog", { name: /^Eintrag „Ganztags/ });
    await end.click();
    await expect(record).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(record).toHaveCount(0);
    // The end handle one day further (grabbed at its grip line, which the
    // dependency handle used to cover): two days, the end property written.
    const cells = async () => (await f.read()).rows.find((r: any) => r.id === task.id).cells;
    await drag(page, end, 32, mobile);
    await expect.poll(cells).toMatchObject({ start: "2026-09-25", end: "2026-09-26" });
    await expect(record).toHaveCount(0);
    await expect(row.locator(".timeline-range-body")).toHaveAttribute("aria-label", "Ganztags: 2026-09-25 bis 2026-09-26");
    expect(Math.round((await bar.boundingBox())!.width)).toBe(64);
    await shot("two-days");
    await expect(timeline.getByRole("alert")).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    test.setTimeout(90_000);
    await f.cleanup();
  }
});
// Somebody else moves the record while its dates are being edited, and the
// change is on the screen before the dialog saves: it used to be replaced
// without a word.
for (const kind of ["timeline", "calendar"] as const)
  test(`dates changed by somebody else while the ${kind}'s dialog is open are not replaced unasked`, async ({ page }, info) => {
    const f = await fixture(page, `Open dates ${kind} ${info.project.name} ${Date.now()}`);
    try {
      await page.goto(`/#page=${f.source.id}&view=${kind}`);
      const timeline = page.getByRole("region", { name: "Timeline", exact: true });
      if (kind === "calendar") {
        // Phones fold the calendar's options (#346).
        const date = page.getByLabel("Kalender: Datum", { exact: true }),
          options = page.getByRole("button", { name: "Kalenderoptionen", exact: true });
        await expect(date.or(options).first()).toBeVisible();
        if (!(await date.isVisible())) await options.click();
        await date.fill("2026-09-22");
      }
      await (kind === "timeline"
        ? timeline.getByRole("button", { name: "Zeitraum für Plan bearbeiten", exact: true })
        : page.getByRole("button", { name: "Termin für Plan bearbeiten", exact: true }).first()
      ).click();
      const dialog = page.getByRole("dialog", { name: kind === "timeline" ? "Zeitraum bearbeiten" : "Termin bearbeiten", exact: true });
      await expect(dialog).toBeVisible();
      if (kind === "timeline") await dialog.getByLabel("Ende", { exact: true }).fill("2026-09-29");
      const plan = async () => (await f.read()).rows.find((r: any) => r.id === f.a.id);
      const shown = page.waitForResponse((r) => r.url().includes(`/api/pages/${f.source.id}`) && r.request().method() === "GET");
      await f.command({ action: "row.update", pageId: f.source.id, rowId: f.a.id, version: (await plan()).version, cells: { start: "2026-09-24", end: "2026-09-25" } });
      await shown;
      // The row behind the dialog has the new dates.
      await expect((kind === "timeline" ? page.locator('[aria-label^="Plan: 2026-09-24"]') : page.locator('[data-day="2026-09-24"]').filter({ hasText: "Plan" })).first()).toBeAttached();
      const save = dialog.getByRole("button", { name: kind === "timeline" ? "Zeitraum speichern" : "Termin speichern", exact: true });
      await save.click();
      await expect(dialog.getByRole("alert")).toContainText("inzwischen geändert");
      await expect(dialog.getByRole("alert")).toContainText("24");
      expect((await plan()).cells).toMatchObject({ start: "2026-09-24", end: "2026-09-25" });
      if (kind === "timeline") await expect(dialog.getByLabel("Ende", { exact: true })).toHaveValue("2026-09-29");
      // Saved once more, the draft counts.
      await save.click();
      await expect(dialog).toHaveCount(0);
      await expect.poll(async () => (await plan()).cells).toMatchObject({ start: "2026-09-22", end: kind === "timeline" ? "2026-09-29" : "2026-09-23" });
    } finally {
      await f.cleanup();
    }
  });
test("timeline conflicts retain date drafts, remote changes cancel active gestures and locked views remain locally navigable", async ({
  page,
}, info) => {
  const f = await fixture(
    page,
    `Timeline conflicts ${info.project.name} ${Date.now()}`,
  );
  try {
    await page.goto(`/#page=${f.source.id}`);
    const timeline = page.getByRole("region", {
      name: "Timeline",
      exact: true,
    });
    await timeline
      .getByRole("button", {
        name: "Zeitraum für Plan bearbeiten",
        exact: true,
      })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Zeitraum bearbeiten",
      exact: true,
    });
    await dialog.getByLabel("Beginn", { exact: true }).fill("2026-09-27");
    await dialog.getByLabel("Ende", { exact: true }).fill("2026-09-29");
    const row = (await f.read()).rows.find((r: any) => r.id === f.a.id);
    await f.command({
      action: "row.update",
      pageId: f.source.id,
      rowId: f.a.id,
      version: row.version,
      cells: { start: "2026-09-24", end: "2026-09-25" },
    });
    await dialog
      .getByRole("button", { name: "Zeitraum speichern", exact: true })
      .click();
    await expect(dialog.getByRole("alert")).toContainText(
      "inzwischen geändert",
    );
    await expect(dialog.getByLabel("Beginn", { exact: true })).toHaveValue(
      "2026-09-27",
    );
    await expect(dialog.getByLabel("Ende", { exact: true })).toHaveValue(
      "2026-09-29",
    );
    await dialog
      .getByRole("button", { name: "Abbrechen", exact: true })
      .click();
    await page.reload();
    await (await settings(timeline))
      .getByLabel("Timeline: Datum", { exact: true })
      .fill("2026-09-21");
    const bar = timeline.locator(
        `[data-row-id="${f.a.id}"] .timeline-range-body`,
      ),
      box = await bar.scrollIntoViewIfNeeded().then(async () => (await bar.boundingBox())!);
    await page.mouse.move(box.x + 20, box.y + 12);
    await page.mouse.down();
    // Phones emulate touch: there a bar moves once it has been held.
    if (info.project.name === "mobile") await page.waitForTimeout(500);
    await page.mouse.move(box.x + 40, box.y + 12);
    const current = (await f.read()).rows.find((r: any) => r.id === f.a.id);
    await f.command({
      action: "row.update",
      pageId: f.source.id,
      rowId: f.a.id,
      version: current.version,
      cells: { title: "Remote Plan" },
    });
    await expect(timeline.getByRole("alert")).toContainText(
      "während des Ziehens",
      { timeout: 15000 },
    );
    await page.mouse.up();
    expect(
      (await f.read()).rows.find((r: any) => r.id === f.a.id).cells.start,
    ).toBe("2026-09-24");
    await f.command({
      action: "page.update",
      pageId: f.source.id,
      patch: { locked: true },
    });
    await page.reload();
    await expect(
      timeline.getByRole("button", { name: /Zeitraum für/ }),
    ).toHaveCount(0);
    await expect(timeline.locator(".timeline-resize")).toHaveCount(0);
    const before = (await f.read()).database;
    await timeline.getByLabel("Timeline: Maßstab").selectOption("year");
    await expect(timeline.getByLabel("Timeline: Maßstab")).toHaveValue("year");
    expect((await f.read()).database.version).toBe(before.version);
    expect((await f.read()).database.views[0].timeline.scale).toBe("month");
  } finally {
    await page.mouse.up();
    test.setTimeout(90_000);
    await f.cleanup();
  }
});
test("linked timelines keep independent zoom and update source dates while calendar drag preserves range duration", async ({
  page,
}, info) => {
  const f = await fixture(
    page,
    `Timeline linked ${info.project.name} ${Date.now()}`,
  );
  try {
    const host = await f.create("document", "Timeline host"),
      block = crypto.randomUUID();
    const { htmlState, escaped } = await import("../../lib/document-server");
    const hostData = await (
      await page.request.get(`/api/pages/${host.id}`)
    ).json();
    await f.command({
      action: "document.sync",
      pageId: host.id,
      generation: hostData.generation,
      update: Buffer.from(
        htmlState(
          `<div data-linked-database="${block}" data-linked-source="${f.source.id}" data-linked-version="1" data-linked-views="${escaped(JSON.stringify([f.views[0]]))}">Linked</div>`,
        ),
      ).toString("base64"),
    });
    await page.goto(`/#page=${host.id}`);
    const timeline = page.getByRole("region", {
      name: "Timeline",
      exact: true,
    });
    await timeline.getByLabel("Timeline: Maßstab").selectOption("week");
    await expect(timeline.getByLabel("Timeline: Maßstab")).toHaveValue("week");
    expect((await f.read()).database.views[0].timeline.scale).toBe("month");
    await timeline
      .getByRole("button", {
        name: "Zeitraum für Plan bearbeiten",
        exact: true,
      })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Zeitraum bearbeiten",
      exact: true,
    });
    await dialog.getByLabel("Beginn", { exact: true }).fill("2026-09-23");
    await dialog.getByLabel("Ende", { exact: true }).fill("2026-09-25");
    await dialog
      .getByRole("button", { name: "Zeitraum speichern", exact: true })
      .click();
    await expect(dialog).toHaveCount(0);
    await page.reload();
    await expect(timeline.getByLabel("Timeline: Maßstab")).toHaveValue("week");
    expect(
      (await f.read()).rows.find((r: any) => r.id === f.a.id).cells,
    ).toMatchObject({ start: "2026-09-23", end: "2026-09-25" });
    await page.goto(`/#page=${f.source.id}`);
    await page.getByRole("button", { name: "Kalender", exact: true }).click();
    // Use calendar cells for the current month; each drag carries the date actually grabbed.
    const current = (await f.read()).rows.find((r: any) => r.id === f.a.id),
      now = new Date(),
      month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    await f.command({
      action: "row.update",
      pageId: f.source.id,
      rowId: f.a.id,
      version: current.version,
      cells: { start: `${month}-10`, end: `${month}-12` },
    });
    await expect(
      page.locator(".calendar-event").filter({ hasText: "Plan" }),
    ).toHaveCount(3, { timeout: 15000 });
    const source = page
        .locator(".calendar-day")
        .filter({ has: page.getByRole("button", { name: /^Neuer Eintrag am (.*, )?11\. / }) })
        .locator(".calendar-event"),
      target = page
        .locator(".calendar-day")
        .filter({ has: page.getByRole("button", { name: /^Neuer Eintrag am (.*, )?14\. / }) });
    if (info.project.name === "mobile") return;
    await source.dragTo(target);
    await expect
      .poll(
        async () =>
          (await f.read()).rows.find((r: any) => r.id === f.a.id).cells,
      )
      .toMatchObject({ start: `${month}-13`, end: `${month}-15` });
  } finally {
    test.setTimeout(90_000);
    await f.cleanup();
  }
});
