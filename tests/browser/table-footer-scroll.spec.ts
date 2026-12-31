// #1180: a large database (#383, loaded in windows) opened as a page,
// scrolled down step by step. The footer – "Neuer Eintrag", the count, the
// calculations – and the stand-in scrollbar stay at the pane's bottom while
// the table goes on below it (#1099), and the browser moves them in the same
// frame as the rows: a scroll-driven animation (components/
// sticky-table-foot.ts, lib/sticky-foot.ts stickyFootRange()). Moved by
// script one frame later, the footer rode up with the rows and rows showed
// below it (the stuck header likewise slid into the rows scrolling up). So
// every step is measured in the first frame after the scroll, before any
// script of the page has run for it: the footer's bottom (with the stand-in
// below it) is the pane's bottom, nothing of a row shows below it, it never
// covers the header, no two rows overlap – and at the end the footer sits
// after the last row.
import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const dataDir = process.env.FLOWPLAN_DATA_DIR;
const hook = dataDir ? join(dataDir, "test-rows-page-threshold") : null;
let area: { id: string; name: string } | null = null;

async function removeArea(request: APIRequestContext, gone: { id: string; name: string }) {
  const boot = await (await request.get("/api/bootstrap")).json();
  const space = [...boot.managedSpaces, ...(boot.trashedSpaces || [])].find((s: { id: string }) => s.id === gone.id);
  if (!space) return;
  let version = space.version;
  for (const action of space.deleted_at ? ["space.purge"] : ["space.delete", "space.purge"]) {
    const r = await request.post("/api/command", { headers: { origin }, data: { action, spaceId: gone.id, version, confirmName: gone.name } });
    expect(r.ok(), await r.text()).toBe(true);
    version++;
  }
}
test.afterEach(async ({ request }) => {
  if (hook) rmSync(hook, { force: true });
  if (!area) return;
  await request.post("/api/auth/demo", { headers: { origin } });
  await removeArea(request, area);
  area = null;
});

// A database of `count` records, wider than the screen, with a sum below.
async function largeTable(page: Page, count: number) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const name = `Fußzeile ${Date.now()}`;
  const space = await command({ action: "space.create", workspaceId: boot.workspace.id, name, private: true });
  area = { id: space.id, name };
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: space.id, kind: "database", title: name });
  const letters = ["a", "b", "c", "d", "e", "f", "g", "h"];
  await command({
    action: "database.update",
    pageId: db.id,
    version: 1,
    fields: [{ id: "title", name: "Name", type: "text" }, { id: "n", name: "Menge", type: "number" }, ...letters.map((l) => ({ id: l, name: `Spalte ${l.toUpperCase()}`, type: "text" }))],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [{ field: "n", direction: "asc" }], columnWidths: { title: 260 }, calculations: { n: "sum" } }],
  });
  await command({
    action: "rows.import",
    pageId: db.id,
    rows: Array.from({ length: count }, (_, i) => ({ title: `Zeile ${i + 1}`, n: i + 1, ...Object.fromEntries(letters.map((l) => [l, `${l.toUpperCase()}${i + 1}`])) })),
  });
  return db.id as string;
}

type Step = {
  line: number;
  paneTop: number;
  // The table's own top (its box does not move) and the header on screen.
  tableTop: number;
  headTop: number;
  headBottom: number;
  tableBottom: number;
  footTop: number;
  footBottom: number;
  barHeight: number;
  // Rows (top, bottom) on screen, in their order.
  rows: [number, number][];
  scrollTop: number;
  end: boolean;
};

// Scrolls the pane by `by` and measures in the first frame after it: this
// frame callback was asked for before the scroll event, so it runs before
// any the page's scripts ask for on it – what a frame the browser shows
// before they ran looks like.
function scrollAndMeasure(page: Page, by: number): Promise<Step> {
  return page.evaluate(
    (by) =>
      new Promise<Step>((resolve) => {
        const main = document.querySelector<HTMLElement>(".main-scroll")!;
        main.scrollBy(0, by);
        requestAnimationFrame(() => {
          const m = main.getBoundingClientRect();
          const line = Math.min(m.top + main.clientTop + main.clientHeight, document.documentElement.clientHeight);
          const table = document.querySelector<HTMLTableElement>("table.configurable-table")!;
          const footRows = table.tFoot!.rows;
          const head = table.tHead!.rows[0].cells[0].getBoundingClientRect();
          resolve({
            line,
            paneTop: m.top + main.clientTop,
            tableTop: table.getBoundingClientRect().top,
            headTop: head.top,
            headBottom: head.bottom,
            tableBottom: table.parentElement!.getBoundingClientRect().bottom,
            footTop: footRows[0].cells[0].getBoundingClientRect().top,
            footBottom: footRows[footRows.length - 1].cells[0].getBoundingClientRect().bottom,
            barHeight: document.querySelector<HTMLElement>(".table-hscroll")!.offsetHeight,
            rows: [...table.querySelectorAll<HTMLElement>("tbody tr[data-row-id]")].map((r) => {
              const b = r.getBoundingClientRect();
              return [b.top, b.bottom] as [number, number];
            }),
            scrollTop: main.scrollTop,
            end: main.scrollTop + main.clientHeight >= main.scrollHeight - 1,
          });
        });
      }),
    by,
  );
}

function check(s: Step, label: string) {
  // No two rows overlap (collapsed borders share a pixel).
  for (let i = 1; i < s.rows.length; i++) expect(s.rows[i][0], `${label}: row ${i} overlaps the one before`).toBeGreaterThanOrEqual(s.rows[i - 1][1] - 1.5);
  // The footer never covers the header.
  expect(s.footTop, `${label}: footer over the header`).toBeGreaterThanOrEqual(s.headBottom - 1);
  // What a failure needs to be told apart (it shows only in the message).
  const last = s.rows[s.rows.length - 1];
  const at = `line ${s.line}, footer ${s.footTop}–${s.footBottom}, table bottom ${s.tableBottom}, header ${s.headTop}–${s.headBottom}, ${s.rows.length} rows, last ${last?.join("–")}, scrollTop ${s.scrollTop}`;
  if (s.tableBottom > s.line + 1) {
    // The table goes on below: the footer, with the stand-in scrollbar
    // below it, ends at the pane's bottom – no row shows below it.
    expect(s.footBottom, `${label}: footer below the pane's bottom (${at})`).toBeLessThanOrEqual(s.line + 0.5);
    expect(s.footBottom, `${label}: rows show below the footer (${at})`).toBeGreaterThanOrEqual(s.line - s.barHeight - 1.5);
  } else {
    // The table ends in view: the footer comes after the last row.
    expect(s.footTop, `${label}: footer above the last row (${at})`).toBeGreaterThanOrEqual(last[1] - 1);
  }
  // The header sticks to the pane's top while the table's top is above it
  // (nothing else sticks there on a database page).
  if (s.tableTop < s.paneTop - 1 && s.tableBottom > s.line + 1) {
    expect(s.headTop, `${label}: header above the pane's top`).toBeGreaterThanOrEqual(s.paneTop - 1);
    expect(s.headTop, `${label}: header slid into the rows`).toBeLessThanOrEqual(s.paneTop + 1);
  }
}

test("a large table's footer stays at the bottom while scrolling, in the same frame as the rows", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "phones keep the footer after the last row (sticky-table-footer.spec.ts)");
  test.skip(!hook, "needs the server's data folder (FLOWPLAN_DATA_DIR) for the threshold hook");
  test.setTimeout(240_000);
  // Above this many records the table loads windows from the server.
  writeFileSync(hook!, "50");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const id = await largeTable(page, 3000);
  // Windows of rows still on their way (GET /api/pages/{id}/rows?…).
  let loading = 0;
  const rowWindow = (r: { url(): string }) => r.url().includes(`/api/pages/${id}/rows?`);
  page.on("request", (r) => {
    if (rowWindow(r)) loading++;
  });
  const settled = (r: { url(): string }) => {
    if (rowWindow(r)) loading--;
  };
  page.on("requestfinished", settled);
  page.on("requestfailed", settled);
  await page.goto(`/#page=${id}`);
  const table = page.locator("table.configurable-table");
  await expect(table.locator(".record-count")).toHaveText(/3[.,]?000 Einträge/, { timeout: 30_000 });
  await expect(table.locator("tbody tr[data-row-id]").first()).toBeVisible();
  // Chromium moves the footer itself (scroll-driven animation).
  expect(await page.evaluate(() => CSS.supports("animation-timeline", "--sticky-table-scroll"))).toBe(true);
  await expect(table.locator("tfoot")).toHaveAttribute("data-sticky-scroll", "");

  // Down step by step (rows load on the way), measured in the first frame
  // after each step, then once more after the page's scripts ran.
  let steps = 0;
  for (; steps < 60; steps++) {
    const s = await scrollAndMeasure(page, 337);
    check(s, `step ${steps} (${Math.round(s.scrollTop)} px)`);
    check(await scrollAndMeasure(page, 0), `step ${steps} settled`);
    if (s.end) break;
  }
  expect(steps).toBeGreaterThan(20);
  // Back up in bigger steps.
  for (let step = 0; step < 12; step++) check(await scrollAndMeasure(page, -900), `up ${step}`);
  // At the end of the table the footer comes after the last row.
  // (The jump asks the server for all records on the way there, #1417.)
  await expect(async () => {
    await page.locator(".main-scroll").evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await expect(table.locator("tbody tr[data-row-id]").last()).toContainText("Zeile 3000", { timeout: 300 });
  }).toPass({ timeout: 30_000 });
  // The jump there can ask for the next window of rows: measured while it
  // came in, the footer's range was still the one before the table grew (it
  // is written in the frame after, ResizeObserver), with the footer where
  // the table used to end (CI, also on main). So wait until no window is
  // loading and the pane's height stays the same, then measure.
  const height = () => page.locator(".main-scroll").evaluate((el) => el.scrollHeight);
  await expect
    .poll(
      async () => {
        const before = await height();
        await page.waitForTimeout(400);
        return loading === 0 && (await height()) === before;
      },
      { timeout: 30_000 },
    )
    .toBe(true);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  check(await scrollAndMeasure(page, 0), "end");
  expect(errors).toEqual([]);
});

// The rule that switches animations off with "reduce motion" leaves out what
// holds the column names and the footer in place (app/globals.css).
test("the column names and the footer stay with \"reduce motion\" too", async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const id = await largeTable(page, 120);
  await page.goto(`/#page=${id}`);
  const table = page.locator("table.configurable-table");
  await expect(table.locator("tbody tr[data-row-id]").first()).toBeVisible({ timeout: 30_000 });
  if (info.project.name !== "desktop") {
    // A phone's footer comes after the last row; its column names stay, below
    // the view's tools.
    const top = async () => (await table.locator("thead th").first().boundingBox())!.y;
    for (let step = 0; step < 3; step++) await scrollAndMeasure(page, 337);
    await expect(table.locator("thead th").first()).toBeInViewport();
    const held = await top();
    await scrollAndMeasure(page, 337);
    await expect.poll(async () => Math.abs((await top()) - held)).toBeLessThanOrEqual(1);
    return;
  }
  await expect(table.locator("tfoot")).toHaveAttribute("data-sticky-scroll", "");
  for (let step = 0; step < 4; step++) check(await scrollAndMeasure(page, 337), `step ${step}`);
  await expect(table.locator("thead th").first()).toBeInViewport();
});
