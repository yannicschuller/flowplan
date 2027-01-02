import { test, expect, type Page } from "@playwright/test";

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
    ...(executablePath ? { executablePath } : {}),
    ignoreDefaultArgs: ["--hide-scrollbars"],
    args: ["--disable-features=OverlayScrollbar"],
  },
});

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  // A workspace of its own: hundreds of pages of other specs in the sidebar
  // make every recorded step (the trace keeps the whole page for each) take
  // half a second, and this test takes hundreds.
  const { id: workspaceId } = await command({ action: "workspace.create", name: `Scrollbalken ${Date.now()}` });
  const boot = await (await page.request.get(`/api/bootstrap?workspace=${workspaceId}`)).json();
  const db = await command({ action: "page.create", workspaceId, spaceId: boot.spaces[0].id, title: `Aufgaben 870 ${Date.now()}`, kind: "database" });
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
  return db.id as string;
}

// Everything that moves when a scrollbar comes or goes.
const geometry = (page: Page) =>
  page.evaluate(() => {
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
  });

test("#870: hovering the rows of a searched table never moves them (classic scrollbars)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Phones have overlay scrollbars.");
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const db = await setup(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/#page=${db}`);
  const rows = page.locator(".data-table tbody tr[data-row-id]");
  await expect(rows).toHaveCount(18, { timeout: 30_000 });
  await page.locator("button.toolbar-chip", { hasText: "Suchen" }).first().click();
  const search = page.getByLabel("Datenbank durchsuchen", { exact: true });
  await search.fill("Projekt");
  await expect(rows).toHaveCount(6);
  // Classic scrollbars take room here: the table's horizontal one does.
  const scrollbar = await page.locator(".data-table-scroll").evaluate((el: HTMLElement) => el.offsetHeight - el.clientHeight);
  expect(scrollbar, "a classic horizontal scrollbar under the table").toBeGreaterThan(0);
  // No room for a vertical one, which never comes (#2060).
  expect(await page.locator(".data-table-scroll").evaluate((el: HTMLElement) => el.offsetWidth - el.clientWidth)).toBe(0);

  // The window heights around the one where the page just fits: the room of
  // the table's horizontal scrollbar and a few pixels to either side.
  const over = await page.locator(".main-scroll").evaluate((el) => el.scrollHeight - el.clientHeight);
  const fit = 900 + over;
  const jumps: string[] = [];
  for (let height = fit - scrollbar - 12; height <= fit + 3; height++) {
    await page.setViewportSize({ width: 1440, height });
    await page.mouse.move(4, height - 4);
    // The table laid out afresh at this size, as after the search's new
    // rows: where the page only just fits, Chromium left the table's
    // horizontal scrollbar out (or the page's vertical one) until the
    // pointer moved over the table.
    await page.locator(".data-table").evaluate((table: HTMLElement) => {
      table.style.display = "none";
      void table.offsetHeight;
      table.style.display = "";
      void table.offsetHeight;
    });
    await page.waitForTimeout(50);
    const before = await geometry(page);
    const boxes = await rows.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, h: r.height }; }));
    for (const box of boxes) {
      if (box.y + box.h > height - 2) break;
      for (const dx of [40, 320]) {
        await page.mouse.move(box.x + dx, box.y + box.h / 2);
        await page.waitForTimeout(30);
        const now = await geometry(page);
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
