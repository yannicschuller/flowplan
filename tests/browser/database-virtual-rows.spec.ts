// A table of 10,000 records draws only the rows near the visible part
// (#1417, modules/ui/ui/virtual-rows.tsx): the page keeps a bounded number of
// rows while it scrolls, the scrollbar covers every record (the last one is
// reached by scrolling to the end), a cell there can be edited, and the
// edited row stays while the table scrolls away from it.
import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import { z } from "zod";
import type { JsonMembers } from "../../modules/shared/json-value";
import { nextFrame } from "./frame-signals";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const COUNT = 10_000;
// The rows drawn may never come near the records: a few viewports' worth.
const BOUND = 200;

const rows = (page: Page) => page.locator(".data-table tbody tr[data-row-id]");
// Scrolls whatever scrolls the table vertically (like dragging its scrollbar)
// and says where it stands.
const scrollTable = (page: Page, to: "start" | "end" | "stay") =>
  page.locator(".data-table").evaluate((table, where) => {
    let el: HTMLElement | null = table.parentElement;
    while (el && !(el.scrollHeight > el.clientHeight + 1 && /^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    const target = el || document.scrollingElement!;
    if (where !== "stay") target.scrollTop = where === "end" ? target.scrollHeight : 0;
    return target.scrollTop;
  }, to);

type LongTasks = Window & { __long?: number[] };
const longest = (page: Page) =>
  page.evaluate(() => {
    const w: LongTasks = window;
    return Math.max(0, ...(w.__long ?? []));
  });
const forgetLongTasks = (page: Page) =>
  page.evaluate(() => {
    const w: LongTasks = window;
    w.__long = [];
  });

const created = z.object({ id: z.string() });
const recordList = z.object({ rows: z.array(z.object({ cells: z.object({ title: z.string(), note: z.string().nullish() }) })) });
const command = async (request: APIRequestContext, data: JsonMembers) => {
  const r = await request.post("/api/command", { headers: { origin }, data });
  expect(r.ok(), await r.text()).toBe(true);
  return r.json();
};
type SignedIn = Awaited<ReturnType<APIRequestContext["storageState"]>>;
let long: { name: string; area: string; db: string; signedIn: SignedIn } | null = null;

test.beforeAll(async ({ playwright }) => {
  if (test.info().project.name !== "desktop") return;
  const request = await playwright.request.newContext({ baseURL: origin });
  await request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await request.get("/api/bootstrap")).json();
  const name = `Virtuell ${Date.now()}`;
  const area = created.parse(await command(request, { action: "space.create", workspaceId: boot.workspace.id, name, private: true })).id;
  const db = created.parse(await command(request, { action: "page.create", workspaceId: boot.workspace.id, spaceId: area, kind: "database", title: name })).id;
  long = { name, area, db, signedIn: await request.storageState() };
  await command(request, {
    action: "database.update",
    pageId: db,
    version: 1,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "n", name: "Menge", type: "number" },
      { id: "note", name: "Notiz", type: "text" },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [{ field: "n", direction: "asc" }] }],
  });
  // Two imports (at most 5000 records each).
  for (let from = 0; from < COUNT; from += 5000)
    await command(request, {
      action: "rows.import",
      pageId: db,
      rows: Array.from({ length: 5000 }, (_, i) => ({ title: `Zeile ${String(from + i + 1).padStart(5, "0")}`, n: from + i + 1 })),
    });
  await request.dispose();
});

test.afterAll(async ({ playwright }) => {
  if (!long) return;
  const { name, area, signedIn } = long;
  const request = await playwright.request.newContext({ baseURL: origin, storageState: signedIn });
  const space = (await (await request.get("/api/bootstrap")).json()).managedSpaces.find((s: { id: string }) => s.id === area);
  if (space) {
    await command(request, { action: "space.delete", spaceId: area, version: space.version, confirmName: name });
    await command(request, { action: "space.purge", spaceId: area, version: space.version + 1, confirmName: name });
  }
  await request.dispose();
});

test.beforeEach(() => {
  test.skip(test.info().project.name !== "desktop", "Phones show the records as cards (drawn in steps).");
});

async function openTable(page: Page) {
  if (!long) throw new Error("The table of 10,000 records was not made");
  await page.context().addCookies(long.signedIn.cookies);
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Willkommen bei K-Note" }), (intro) =>
    intro.getByRole("button", { name: "Überspringen" }).click(),
  );
  // Long tasks from the start (the measurement for #1417).
  await page.addInitScript(() => {
    const w = Object.assign(window, { __long: new Array<number>() });
    try {
      new PerformanceObserver((list) => w.__long.push(...list.getEntries().map((e) => e.duration))).observe({ type: "longtask", buffered: true });
    } catch {}
  });
  await page.goto(`/#page=${long.db}`);
  await expect(page.locator(".record-count")).toHaveText("10.000 Einträge", { timeout: 60_000 });
  await expect(rows(page).first()).toContainText("Zeile 00001");
  return { db: long.db, opened: await rows(page).count() };
}

test("a table of 10,000 records keeps a bounded number of rows (#1417)", async ({ page }, info) => {
  const { opened } = await openTable(page);
  // 15 large wheel steps (the issue's re-run): the rows drawn stay bounded.
  await rows(page).first().hover();
  await forgetLongTasks(page);
  const wheel = Date.now();
  for (let i = 0; i < 15; i++) {
    const before = await scrollTable(page, "stay");
    await page.mouse.wheel(0, 3000);
    await expect.poll(() => scrollTable(page, "stay")).toBeGreaterThan(before);
    await nextFrame(page, 2);
  }
  const wheeled = { rows: await rows(page).count(), longestTaskMs: await longest(page), ms: Date.now() - wheel };
  console.log(`#1417 measurement (wheel): ${JSON.stringify({ opened, wheeled })}`);
  info.annotations.push({ type: "measurement", description: JSON.stringify({ opened, wheeled }) });
  expect(wheeled.rows).toBeLessThan(BOUND);
});

test("the last of 10,000 records is reached and edited (#1417)", async ({ page }, info) => {
  const { db, opened } = await openTable(page);
  // The end, as by dragging the scrollbar down: the last record is drawn.
  await forgetLongTasks(page);
  const jump = Date.now();
  const last = rows(page).filter({ hasText: "Zeile 10000" });
  await expect
    .poll(
      async () => {
        await scrollTable(page, "end");
        return last.isVisible();
      },
      { timeout: 20_000 },
    )
    .toBe(true);
  const ended = { rows: await rows(page).count(), longestTaskMs: await longest(page), ms: Date.now() - jump };
  expect(ended.rows).toBeLessThan(BOUND);
  console.log(`#1417 measurement (end): ${JSON.stringify(ended)}`);
  info.annotations.push({ type: "measurement", description: JSON.stringify({ opened, ended }) });

  // A cell of the last record: its editor stays while the table scrolls to
  // the top (the row is kept drawn), and the value is saved.
  await last.locator("td").nth(3).click();
  const note = last.getByRole("textbox", { name: "Notiz" });
  await expect(note).toBeFocused();
  await page.keyboard.type("am Ende");
  await scrollTable(page, "start");
  await expect(rows(page).first()).toContainText("Zeile 00001");
  await expect(note).toBeFocused();
  expect(await rows(page).count()).toBeLessThan(BOUND);
  await page.keyboard.press("Tab");
  await expect(note).toBeHidden();
  await expect
    .poll(
      async () => {
        const all = recordList.parse(await (await page.request.get(`/api/pages/${db}`)).json()).rows;
        return all.find((r) => r.cells.title === "Zeile 10000")?.cells.note;
      },
      { timeout: 15_000 },
    )
    .toBe("am Ende");
});
