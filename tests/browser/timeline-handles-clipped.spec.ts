import { test, expect, type Locator, type Page } from "@playwright/test";

// A timeline scrolled sideways (#995): a bar under the sticky title column
// goes below it with everything on it – the resize grips at its ends, the
// dependency handle – instead of painting over the titles.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function timelineDatabase(page: Page, name: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const source = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: name });
  await command({
    action: "database.update",
    pageId: source.id,
    version: 1,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "start", name: "Beginn", type: "date" },
      { id: "end", name: "Ende", type: "date" },
    ],
    views: [{ id: "timeline", name: "Timeline", type: "timeline", filters: [], sorts: [], dateField: "start", endDateField: "end", timeline: { scale: "month", showWeekends: true } }],
  });
  const row = await command({ action: "row.create", pageId: source.id, cells: { title: "Plan", start: "2026-09-22", end: "2026-10-06" } });
  return { source, row, cleanup: () => command({ action: "page.delete", pageId: source.id }) };
}

// What the page paints at the middle of `target`.
const topmostAt = (target: Locator) =>
  target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit?.closest(".timeline-entry-label") ? "label" : hit === el || el.contains(hit) ? "handle" : (hit?.className?.toString() ?? "nothing");
  });

test("bar handles go below the timeline's title column when scrolled under it", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const f = await timelineDatabase(page, `Timeline handles ${Date.now()}`);
  try {
    await page.goto(`/#page=${f.source.id}`);
    const timeline = page.getByRole("region", { name: "Timeline", exact: true });
    // "Gehe zu": the bar's days at the left of the lanes (#390).
    const button = timeline.getByRole("button", { name: "Timeline-Einstellungen", exact: true }).first();
    if ((await button.getAttribute("aria-expanded")) !== "true") await button.click();
    await timeline.getByRole("group", { name: "Timeline-Einstellungen", exact: true }).getByLabel("Timeline: Datum", { exact: true }).fill("2026-09-21");
    await button.click();
    const row = timeline.locator(`[data-row-id="${f.row.id}"]`);
    const bar = row.locator(".timeline-range");
    await expect(bar).toBeVisible();
    await row.scrollIntoViewIfNeeded();
    const label = row.locator(".timeline-entry-label");
    const scroller = timeline.locator(".timeline-scroll");
    // Scroll until the bar's start lies 40 px inside the title column; the
    // rest of the bar stays in view (a bar wholly out of sight is not drawn).
    await expect
      .poll(async () => {
        const [b, l] = [(await bar.boundingBox())!, (await label.boundingBox())!];
        const delta = b.x - (l.x + l.width - 40);
        if (Math.abs(delta) > 1) await scroller.evaluate((el, d) => el.scrollBy(d, 0), delta);
        return Math.abs(delta);
      })
      .toBeLessThanOrEqual(1);
    const start = row.getByRole("button", { name: "Beginn von Plan ziehen", exact: true });
    {
      const [h, l] = [(await start.boundingBox())!, (await label.boundingBox())!];
      // Under the column, in the row …
      expect(h.x + h.width / 2).toBeLessThan(l.x + l.width);
      expect(h.x + h.width / 2).toBeGreaterThan(l.x);
      // … and the column covers it (before #995 the grip painted over it).
      expect(await topmostAt(start)).toBe("label");
    }
    // Scrolled back, the start grip takes the pointer again.
    await scroller.evaluate((el) => el.scrollBy(-120, 0));
    const [h, l] = [(await start.boundingBox())!, (await label.boundingBox())!];
    expect(h.x).toBeGreaterThan(l.x + l.width);
    expect(await topmostAt(start)).toBe("handle");
    expect(errors).toEqual([]);
  } finally {
    await f.cleanup();
  }
});
