import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { animationsDone, nextFrame } from "./frame-signals";

// #870: a table searched (or filtered) down to a few rows, on a system with
// classic scrollbars (Windows, Linux): when the page only just fits, the
// page's vertical scrollbar and the table's own horizontal one depend on
// each other, and Chromium settled them differently after each layout –
// moving the pointer over the rows flipped them, and the table jumped by a
// scrollbar's width and height. .main-scroll keeps the room of its
// scrollbar (scrollbar-gutter: stable, app/globals.css), so nothing depends
// on whether the page scrolls.
//
// Playwright hides scrollbars by default (--hide-scrollbars): this file
// runs Chromium with classic ones that take room, as on Windows.
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;
test.use({
  launchOptions: {
    ...(!!executablePath && { executablePath }),
    ignoreDefaultArgs: ["--hide-scrollbars"],
    args: ["--disable-features=OverlayScrollbar"],
  },
});

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Aufgaben 870 ${Date.now()}`, kind: "database" });
  const data = await (await page.request.get(`/api/pages/${db.id}`)).json();
  // As the report: sorted by the deadline, open tasks only; wider than the
  // pane, so the table scrolls sideways.
  await command({
    action: "database.update",
    pageId: db.id,
    version: data.database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "In Arbeit"] },
      { id: "deadline", name: "Deadline", type: "date" },
      { id: "done", name: "Erledigt", type: "checkbox" },
      { id: "owner", name: "Verantwortlich", type: "person" },
    ],
    views: [
      {
        id: "table",
        name: "Tabelle",
        type: "table",
        sorts: [{ field: "deadline", direction: "asc" }],
        filters: [{ field: "done", op: "unchecked", value: "" }],
      },
    ],
  });
  for (let i = 0; i < 24; i++)
    await command({
      action: "row.create",
      pageId: db.id,
      cells: { title: `${i % 3 ? "Planung" : "Projekt"} ${i}: Aufgabe mit längerem Titel`, status: i % 2 ? "Offen" : "In Arbeit", deadline: `2026-12-${String(1 + i).padStart(2, "0")}`, done: i % 4 === 3, owner: boot.user.id },
    });
  return createdResult(db).id;
}

// Everything that moves when a scrollbar comes or goes; with `settled`, once
// the next frame is drawn and running animations ended, in one round trip.
const geometry = (page: Page, settled = false) =>
  page.evaluate(async (settled) => {
    if (settled) {
      await new Promise<void>((done) => requestAnimationFrame(() => done()));
      // Only time-based ones: the stuck header's and footer's scroll-driven
      // animations (#1180) follow the scroll and never finish.
      const animations = document.getAnimations().filter((a) => a.timeline === document.timeline && a.effect?.getComputedTiming().endTime !== Infinity);
      await Promise.allSettled(animations.map((a) => a.finished));
      await new Promise<void>((done) => requestAnimationFrame(() => done()));
    }
    const main = document.querySelector<HTMLElement>(".main-scroll")!;
    const scroller = document.querySelector<HTMLElement>(".data-table-scroll")!;
    const rows = [...document.querySelectorAll(".data-table tbody tr[data-row-id]")].map((r) => r.getBoundingClientRect());
    return {
      mainWidth: main.clientWidth,
      mainScrollHeight: main.scrollHeight,
      scrollTop: main.scrollTop,
      tableHeight: scroller.clientHeight,
      horizontalBar: scroller.offsetHeight - scroller.clientHeight,
      tableWidth: scroller.clientWidth,
      rows: rows.map((r) => Math.round(r.top)),
      left: rows.map((r) => Math.round(r.left)),
    };
  }, settled);

for (const half of [0, 1]) {
  test(`#870: hovering the rows of a searched table never moves them (classic scrollbars, heights ${half + 1} of 2)`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "Phones have overlay scrollbars.");
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const db = await setup(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/#page=${db}`);
    // Each hover fades a row's handles in (opacity, colour: no layout); without
    // those transitions a hover settles in a frame instead of 140 ms.
    await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });
    const rows = page.locator(".data-table tbody tr[data-row-id]");
    await expect(rows).toHaveCount(18, { timeout: 30_000 });
    await page.locator("button.toolbar-chip", { hasText: "Suchen" }).first().click();
    const search = page.getByLabel("Datenbank durchsuchen", { exact: true });
    await search.fill("Projekt");
    await expect(rows).toHaveCount(6);
    await animationsDone(page);
    // Classic scrollbars take room here: the table's horizontal one does.
    const scrollbar = await page.locator(".data-table-scroll").evaluate((el: HTMLElement) => el.offsetHeight - el.clientHeight);
    expect(scrollbar, "a classic horizontal scrollbar under the table").toBeGreaterThan(0);

    // The window heights around the one where the page just fits: the room of
    // the table's horizontal scrollbar and a few pixels to either side.
    const over = await page.locator(".main-scroll").evaluate((el) => el.scrollHeight - el.clientHeight);
    const fit = 900 + over;
    const jumps: string[] = [];
    const from = fit - scrollbar - 12;
    const mid = Math.ceil((from + fit + 3) / 2);
    for (let height = half ? mid : from; height < (half ? fit + 4 : mid); height++) {
      await page.setViewportSize({ width: 1440, height });
      await page.mouse.move(4, height - 4);
      // The table laid out afresh at this size, as after the search's new
      // rows: where the page only just fits, Chromium left the table's
      // horizontal scrollbar out (or the page's vertical one) until the
      // pointer moved over the table.
      await page.locator(".data-table").evaluate((table: HTMLElement) => {
        table.style.display = "none";
        table.getBoundingClientRect();
        table.style.display = "";
        table.getBoundingClientRect();
      });
      await nextFrame(page);
      const before = await geometry(page);
      const boxes = await rows.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, h: r.height }; }));
      for (const box of boxes) {
        if (box.y + box.h > height - 2) break;
        for (const dx of [40, 320]) {
          await page.mouse.move(box.x + dx, box.y + box.h / 2);
          const now = await geometry(page, true);
          const moved =
            Math.abs(now.mainWidth - before.mainWidth) > 1 ||
            Math.abs(now.mainScrollHeight - before.mainScrollHeight) > 1 ||
            Math.abs(now.scrollTop - before.scrollTop) > 1 ||
            Math.abs(now.tableHeight - before.tableHeight) > 1 ||
            now.horizontalBar !== before.horizontalBar ||
            Math.abs(now.tableWidth - before.tableWidth) > 1 ||
            now.rows.some((top, i) => Math.abs(top - before.rows[i]) > 1) ||
            now.left.some((left, i) => Math.abs(left - before.left[i]) > 1);
          if (moved) jumps.push(`height ${height}: ${JSON.stringify(before)} -> ${JSON.stringify(now)}`);
        }
      }
    }
    expect(jumps, "nothing moves while the pointer goes over the rows").toEqual([]);
    expect(errors).toEqual([]);
  });
}
