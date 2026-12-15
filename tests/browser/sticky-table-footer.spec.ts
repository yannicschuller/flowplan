import { test, expect, type Page } from "@playwright/test";
import type { JsonValue } from "../../modules/shared/json-value";
import { nextFrame } from "./frame-signals";

// #1099: in a long table the footer (new row, count, calculations) and the
// sideways scrollbar stay at the bottom of the pane while the table goes on
// below it (modules/databases/ui/sticky-table-foot.ts): a stand-in scrollbar
// (.table-hscroll) moves the table sideways and follows it. At the end of
// the table the footer sits after the last row again, and the rows that
// load while scrolling still load. Phones keep the table as it was.
const shots = process.env.STICKY_FOOT_SHOTS;
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

let created: string[] = [];
test.afterEach(async ({ page }) => {
  for (const pageId of created.reverse())
    await page.request.post("/api/command", { headers: { origin }, data: { action: "page.delete", pageId } });
  created = [];
});

// A database of `rows` rows, wider than the screen, with a sum in the footer.
async function longTable(page: Page, rows: number) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, JsonValue | undefined>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const id = (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Lange Tabelle ${Date.now()}`, kind: "database" })).id as string;
  created.push(id);
  const version = (await (await page.request.get(`/api/pages/${id}`)).json()).database.version;
  const letters = ["a", "b", "c", "d", "e", "f", "g", "h"];
  await command({
    action: "database.update",
    pageId: id,
    version,
    fields: [{ id: "title", name: "Name", type: "text" }, { id: "n", name: "Menge", type: "number" }, ...letters.map((l) => ({ id: l, name: `Spalte ${l.toUpperCase()}`, type: "text" }))],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], columnWidths: { title: 260 }, calculations: { n: "sum" } }],
  });
  for (let i = 1; i <= rows; i++)
    await command({ action: "row.create", pageId: id, cells: Object.fromEntries([["title", `Eintrag ${i}`], ["n", i], ...letters.map((l) => [l, `${l.toUpperCase()}${i}`])]) });
  return id;
}

// Where footer, scrollbars and rows sit against the pane's visible bottom.
async function measure(page: Page) {
  // Two frames: the scroll event, then the frame that moves the footer.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  return page.evaluate(() => {
    const main = document.querySelector<HTMLElement>(".main-scroll")!;
    const m = main.getBoundingClientRect();
    const line = Math.min(m.top + main.clientTop + main.clientHeight, document.documentElement.clientHeight);
    const table = document.querySelector<HTMLTableElement>("table.configurable-table")!;
    const scroller = table.parentElement!;
    const bar = document.querySelector<HTMLElement>(".table-hscroll")!;
    const count = table.querySelector(".record-count")!.getBoundingClientRect();
    const calc = table.querySelector(".column-calculations td:nth-child(3)")!.getBoundingClientRect();
    const rows = [...table.querySelectorAll<HTMLElement>("tbody tr[data-row-id]")];
    const last = rows[rows.length - 1].getBoundingClientRect();
    const b = bar.getBoundingClientRect();
    return {
      line,
      stuck: table.tFoot!.hasAttribute("data-stuck"),
      count: { top: count.top, bottom: count.bottom },
      calcBottom: calc.bottom,
      bar: { shown: getComputedStyle(bar).visibility === "visible", top: b.top, bottom: b.bottom, scrollLeft: bar.scrollLeft, scrollWidth: bar.scrollWidth },
      table: { scrollLeft: scroller.scrollLeft, scrollWidth: scroller.scrollWidth, clientWidth: scroller.clientWidth, bottom: scroller.getBoundingClientRect().bottom },
      rows: rows.length,
      lastBottom: last.bottom,
      footTop: table.tFoot!.rows[0].cells[0].getBoundingClientRect().top,
      // What a click on the count's place reaches: the footer, not a row under it.
      onTop: !!document.elementFromPoint(count.left + 4, count.top + count.height / 2)?.closest("tfoot"),
    };
  });
}

// Down the page as a reader scrolls (the rows that follow load on the way),
// until every row is there or the page ends.
async function scrollDown(page: Page) {
  for (let step = 0; step < 80; step++) {
    const done = await page.evaluate(() => {
      const main = document.querySelector<HTMLElement>(".main-scroll")!;
      const rows = document.querySelectorAll("table.configurable-table tbody tr[data-row-id]").length;
      const end = main.scrollTop + main.clientHeight >= main.scrollHeight - 1;
      main.scrollBy(0, 400);
      return rows >= 130 || end;
    });
    if (done) break;
    await nextFrame(page, 2);
  }
  await expect(page.locator("table.configurable-table tbody tr[data-row-id]")).toHaveCount(130);
}

test("a long table keeps its count, calculations and sideways scrollbar at the bottom; more rows still load", async ({ page }, info) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // 130 rows: 100 show, the rest load while scrolling (MoreRows).
  const id = await longTable(page, 130);
  await page.goto(`/#page=${id}`);
  const table = page.locator("table.configurable-table");
  await expect(table.locator("tbody tr[data-row-id]")).toHaveCount(100, { timeout: 30_000 });
  await expect(table.locator(".record-count")).toHaveText("130 Einträge");
  const main = page.locator(".main-scroll");

  if (info.project.name !== "desktop") {
    // Phones: nothing sticks, no stand-in scrollbar; the rest still loads.
    await main.evaluate((el) => el.scrollBy(0, 1500));
    const m = await measure(page);
    expect(m.stuck).toBe(false);
    expect(m.bar.shown).toBe(false);
    await scrollDown(page);
    expect((await measure(page)).rows).toBe(130);
    expect(errors).toEqual([]);
    return;
  }

  // Unscrolled, the table goes on far below: count, calculations and the
  // scrollbar are at the pane's bottom, above the rows under them.
  let m = await measure(page);
  expect(m.table.scrollWidth).toBeGreaterThan(m.table.clientWidth + 100);
  expect(m.table.bottom).toBeGreaterThan(m.line + 1000);
  expect(m.stuck).toBe(true);
  expect(m.bar.shown).toBe(true);
  expect(Math.abs(m.bar.bottom - m.line)).toBeLessThan(1.5);
  expect(m.count.bottom).toBeLessThanOrEqual(m.bar.top + 0.5);
  expect(m.count.top).toBeGreaterThan(m.line - 200);
  expect(m.calcBottom).toBeLessThanOrEqual(m.bar.top + 0.5);
  expect(m.calcBottom).toBeGreaterThan(m.bar.top - 4);
  expect(m.onTop).toBe(true);
  // The stand-in's track is as wide as the table.
  expect(Math.abs(m.bar.scrollWidth - m.table.scrollWidth)).toBeLessThan(2);
  if (shots) await page.screenshot({ path: `${shots}/1099-after-${info.project.name}-top.png` });

  // Halfway down: still there.
  await main.evaluate((el) => el.scrollBy(0, 1400));
  m = await measure(page);
  expect(m.stuck).toBe(true);
  expect(Math.abs(m.bar.bottom - m.line)).toBeLessThan(1.5);
  expect(m.lastBottom).toBeGreaterThan(m.line);

  // Sideways with the stand-in: the table follows – and the other way round.
  await page.mouse.move(400, m.bar.top + (m.bar.bottom - m.bar.top) / 2);
  await page.locator(".table-hscroll").evaluate((el) => {
    el.scrollLeft = 300;
  });
  await expect.poll(async () => (await measure(page)).table.scrollLeft).toBeGreaterThan(290);
  await page.locator(".data-table-scroll").evaluate((el) => {
    el.scrollLeft = 120;
  });
  await expect.poll(async () => Math.round((await measure(page)).bar.scrollLeft)).toBe(120);
  // A wheel turned sideways over the stand-in moves the table too.
  await page.mouse.wheel(200, 0);
  await expect.poll(async () => (await measure(page)).table.scrollLeft).toBeGreaterThan(200);
  if (shots) await page.screenshot({ path: `${shots}/1099-after-${info.project.name}-sideways.png` });

  // Down to the end: the rest loads, then the footer sits after the last
  // row and the table's own scrollbar is back.
  await scrollDown(page);
  expect((await measure(page)).rows).toBe(130);
  await main.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  m = await measure(page);
  expect(m.stuck).toBe(false);
  expect(m.bar.shown).toBe(false);
  expect(m.footTop).toBeGreaterThanOrEqual(m.lastBottom - 1);
  expect(m.table.bottom).toBeLessThanOrEqual(m.line + 1);
  expect(await table.locator("tfoot td").first().evaluate((el) => getComputedStyle(el).transform)).toBe("none");
  if (shots) await page.screenshot({ path: `${shots}/1099-after-${info.project.name}-end.png` });

  // Keyboard: arrow down through the rows keeps the focused row above the
  // stuck footer.
  await main.evaluate((el) => el.scrollTo(0, 0));
  await table.locator("tbody tr[data-row-id]").first().locator(".row-title-link").focus();
  for (let i = 0; i < 25; i++) await page.keyboard.press("ArrowDown");
  m = await measure(page);
  const focused = await page.evaluate(() => document.activeElement!.closest("tr")!.getBoundingClientRect().bottom);
  expect(m.stuck).toBe(true);
  expect(focused).toBeLessThanOrEqual(m.footTop + 1);
  expect(errors).toEqual([]);
});

test("printing: the footer stays after the last row", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "print once");
  test.setTimeout(120_000);
  const id = await longTable(page, 40);
  await page.goto(`/#page=${id}`);
  const table = page.locator("table.configurable-table");
  await expect(table.locator("tbody tr[data-row-id]")).toHaveCount(40, { timeout: 30_000 });
  await expect(table.locator("tfoot")).toHaveAttribute("data-stuck", "");
  await page.emulateMedia({ media: "print" });
  expect(await table.locator("tfoot td").first().evaluate((el) => getComputedStyle(el).transform)).toBe("none");
  expect(await page.locator(".table-hscroll").evaluate((el) => getComputedStyle(el).display)).toBe("none");
});
