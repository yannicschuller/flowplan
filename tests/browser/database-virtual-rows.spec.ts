// A table of 10,000 records draws only the rows near the visible part
// (#1417, modules/ui/ui/virtual-rows.tsx): the page keeps a bounded number of
// rows while it scrolls, the scrollbar covers every record (the last one is
// reached by scrolling to the end), a cell there can be edited, and the
// edited row stays while the table scrolls away from it.
import { test, expect, type Page } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const COUNT = 10_000;
// The rows drawn may never come near the records: a few viewports' worth.
const BOUND = 200;

const rows = (page: Page) => page.locator(".data-table tbody tr[data-row-id]");
// Scrolls whatever scrolls the table vertically (like dragging its scrollbar).
const scrollTable = (page: Page, to: "start" | "end") =>
  page.locator(".data-table").evaluate((table, where) => {
    let el: HTMLElement | null = table.parentElement;
    while (el && !(el.scrollHeight > el.clientHeight + 1 && /^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    const target = el || document.scrollingElement!;
    target.scrollTop = where === "end" ? target.scrollHeight : 0;
  }, to);

test("a table of 10,000 records keeps a bounded number of rows and reaches the last one (#1417)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Phones show the records as cards (drawn in steps).");
  test.setTimeout(300_000);
  await page.addLocatorHandler(page.getByRole("dialog", { name: "Willkommen bei Flowplan" }), (intro) =>
    intro.getByRole("button", { name: "Überspringen" }).click(),
  );
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data, timeout: 120_000 });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const name = `Virtuell ${Date.now()}`;
  const area = await command({ action: "space.create", workspaceId: boot.workspace.id, name, private: true });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: area.id, kind: "database", title: name });
  await command({
    action: "database.update",
    pageId: db.id,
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
    await command({
      action: "rows.import",
      pageId: db.id,
      rows: Array.from({ length: 5000 }, (_, i) => ({ title: `Zeile ${String(from + i + 1).padStart(5, "0")}`, n: from + i + 1 })),
    });

  // Long tasks from the start (the measurement for #1417).
  await page.addInitScript(() => {
    const w = window as unknown as { __long: number[] };
    w.__long = [];
    try {
      new PerformanceObserver((list) => w.__long.push(...list.getEntries().map((e) => e.duration))).observe({ type: "longtask", buffered: true });
    } catch {}
  });
  await page.goto(`/#page=${db.id}`);
  await expect(page.locator(".record-count")).toHaveText("10.000 Einträge", { timeout: 60_000 });
  await expect(rows(page).first()).toContainText("Zeile 00001");
  const opened = await rows(page).count();

  // 15 large wheel steps (the issue's re-run): the rows drawn stay bounded.
  await rows(page).first().hover();
  const longest = () => page.evaluate(() => Math.max(0, ...(window as unknown as { __long: number[] }).__long));
  await page.evaluate(() => ((window as unknown as { __long: number[] }).__long = []));
  const wheel = Date.now();
  for (let i = 0; i < 15; i++) {
    await page.mouse.wheel(0, 3000);
    await page.waitForTimeout(150);
  }
  const wheeled = { rows: await rows(page).count(), longestTaskMs: await longest(), ms: Date.now() - wheel };
  console.log(`#1417 measurement (wheel): ${JSON.stringify({ opened, wheeled })}`);
  expect(wheeled.rows).toBeLessThan(BOUND);

  // The end, as by dragging the scrollbar down: the last record is drawn.
  await page.evaluate(() => ((window as unknown as { __long: number[] }).__long = []));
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
  const ended = { rows: await rows(page).count(), longestTaskMs: await longest(), ms: Date.now() - jump };
  expect(ended.rows).toBeLessThan(BOUND);
  console.log(`#1417 measurement (end): ${JSON.stringify(ended)}`);
  info.annotations.push({ type: "measurement", description: JSON.stringify({ opened, wheeled, ended }) });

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
        const all = (await (await page.request.get(`/api/pages/${db.id}`)).json()).rows as { cells: Record<string, unknown> }[];
        return all.find((r) => r.cells.title === "Zeile 10000")?.cells.note;
      },
      { timeout: 15_000 },
    )
    .toBe("am Ende");

  // Clean up the area.
  const space = (await (await page.request.get("/api/bootstrap")).json()).managedSpaces.find((s: { id: string }) => s.id === area.id);
  if (space) {
    await command({ action: "space.delete", spaceId: area.id, version: space.version, confirmName: name });
    await command({ action: "space.purge", spaceId: area.id, version: space.version + 1, confirmName: name });
  }
});
