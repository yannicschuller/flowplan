// Large databases (#383, lib/row-delta.ts, lib/row-window.ts):
// - above the threshold (lowered for this test through the hook file in the
//   server's data folder) the table loads windows of the view from the
//   server: the count, the footer's sum, "select all" and the CSV cover
//   every record; scrolling loads more, the search runs on the server, a
//   board loads every record;
// - another tab gets only what changed (rowsDelta), not every record.
import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openAdvancedFilter, searchView, viewTabs } from "./database-controls";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const dataDir = process.env.FLOWPLAN_DATA_DIR;
const hook = dataDir ? join(dataDir, "test-rows-page-threshold") : null;
const areas = new Map<string, { id: string; name: string }>();

async function removeArea(request: APIRequestContext, area: { id: string; name: string }) {
  const boot = await (await request.get("/api/bootstrap")).json();
  const space = [...boot.managedSpaces, ...(boot.trashedSpaces || [])].find((s: { id: string }) => s.id === area.id);
  if (!space) return;
  let version = space.version;
  for (const action of space.deleted_at ? ["space.purge"] : ["space.delete", "space.purge"]) {
    const r = await request.post("/api/command", { headers: { origin }, data: { action, spaceId: area.id, version, confirmName: area.name } });
    expect(r.ok(), await r.text()).toBe(true);
    version++;
  }
}
test.afterEach(async ({ request }, info) => {
  if (hook) rmSync(hook, { force: true });
  const area = areas.get(info.testId);
  if (!area) return;
  await request.post("/api/auth/demo", { headers: { origin } });
  await removeArea(request, area);
  areas.delete(info.testId);
});

async function fixture(page: Page, kind: string, count: number) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const r = await page.request.post("/api/command", { headers: { origin }, data });
    expect(r.ok(), await r.text()).toBe(true);
    return r.json();
  };
  const name = `Groß ${kind} ${test.info().project.name} ${Date.now()}`;
  const area = await command({ action: "space.create", workspaceId: boot.workspace.id, name, private: true });
  areas.set(test.info().testId, { id: area.id, name });
  const db = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: area.id, kind: "database", title: name });
  await command({
    action: "database.update",
    pageId: db.id,
    version: 1,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "n", name: "Menge", type: "number" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] },
    ],
    views: [
      { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [{ field: "n", direction: "asc" }] },
      { id: "board", name: "Board", type: "board", groupBy: "status", filters: [], sorts: [] },
    ],
  });
  await command({
    action: "rows.import",
    pageId: db.id,
    rows: Array.from({ length: count }, (_, i) => ({ title: `Zeile ${String(i + 1).padStart(3, "0")}`, n: count - i, status: i % 2 ? "Offen" : "Fertig" })),
  });
  return { id: db.id as string, name, command };
}
const tableRows = (page: Page) => page.locator(".data-table tbody tr:not(.more-rows-row)");

test("above the threshold a table loads windows of the view from the server", async ({ page }) => {
  test.skip(!hook, "needs the server's data folder (FLOWPLAN_DATA_DIR) for the threshold hook");
  writeFileSync(hook!, "50");
  const db = await fixture(page, "Fenster", 450);
  const windows: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.pathname === `/api/pages/${db.id}/rows`) windows.push(url.search);
  });
  const opened = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/pages/${db.id}` && r.request().method() === "GET");
  await page.goto(`/#page=${db.id}`);
  const answer = await (await opened).json();
  // The page came without records.
  expect(answer.rows).toEqual([]);
  expect(answer.rowsPaged.total).toBe(450);
  // The first window, in the view's order (Menge ascending).
  await expect(tableRows(page)).toHaveCount(200);
  await expect(tableRows(page).first()).toContainText("Zeile 450");
  // The count and the footer's sum are of every record.
  await expect(page.locator(".record-count")).toHaveText("450 Einträge");
  await expect(page.locator(".column-calculations")).toContainText(`Menge: Σ ${(450 * 451) / 2}`.replace(/\B(?=(\d{3})+(?!\d))/g, "."));
  // Scrolling loads the next window.
  await page.locator(".more-rows").last().scrollIntoViewIfNeeded();
  await expect(tableRows(page)).toHaveCount(400);
  expect(windows.some((w) => w.includes("offset=200"))).toBe(true);
  // "Select all" (lib/table-selection.ts): the header box takes the records
  // loaded so far; the selection bar offers every record of the view, which
  // come from the server.
  const selectAll = page.getByRole("checkbox", { name: "Alle sichtbaren Einträge auswählen" });
  const bar = page.getByRole("toolbar", { name: "Ausgewählte Einträge" });
  await selectAll.check();
  await expect(bar).toContainText("400 geladene Einträge ausgewählt");
  expect(windows.some((w) => w.includes("select=ids"))).toBe(false);
  await bar.getByRole("button", { name: "Alle 450 auswählen", exact: true }).click();
  await expect(bar).toContainText("Alle 450 ausgewählt");
  await expect(selectAll).toBeChecked();
  expect(windows.some((w) => w.includes("select=ids"))).toBe(true);
  // Unticked with every record selected: the whole selection goes.
  await selectAll.uncheck();
  await expect(bar).not.toBeVisible();
  // The CSV export: every record of the view, written by the server.
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exportieren", exact: true }).click();
  await page.getByRole("menuitem", { name: "CSV (aktuelle Ansicht)" }).click();
  const csv = await (await download).createReadStream();
  let text = "";
  for await (const chunk of csv) text += chunk;
  expect(text.trim().split(/\r?\n/)).toHaveLength(451);
  // The search runs on the server.
  // "Zeile 120" to "Zeile 129" ("Zeile 012" does not contain it).
  await searchView(page, "Zeile 12");
  await expect(tableRows(page)).toHaveCount(10);
  await expect(page.locator(".record-count")).toHaveText("10 Einträge");
  expect(windows.some((w) => w.includes("q=Zeile+12"))).toBe(true);
  await searchView(page, "");
  await expect(tableRows(page)).toHaveCount(200);
  // A change elsewhere: the window loads anew and shows it.
  const first = (await (await page.request.get(`/api/pages/${db.id}/rows?view=table&limit=1`)).json()).rows[0];
  await db.command({ action: "row.update", pageId: db.id, rowId: first.id, version: first.version, cells: { title: "Zeile 450 geändert", n: first.cells.n, status: first.cells.status } });
  await expect(tableRows(page).first()).toContainText("Zeile 450 geändert", { timeout: 15_000 });
  // A board needs every record: loaded at once.
  const all = page.waitForResponse((r) => r.url().includes(`/api/pages/${db.id}/rows?all=1`));
  await viewTabs(page).getByRole("button", { name: "Board", exact: true }).click();
  expect((await (await all).json()).rows).toHaveLength(450);
});

test("the record menu acts on the whole selection, not only on the records loaded", async ({ page }, info) => {
  test.skip(!hook, "needs the server's data folder (FLOWPLAN_DATA_DIR) for the threshold hook");
  test.skip(info.project.name === "mobile", "a right click opens the menu");
  writeFileSync(hook!, "50");
  const db = await fixture(page, "Auswahl", 450);
  await page.goto(`/#page=${db.id}`);
  await expect(tableRows(page)).toHaveCount(200);
  // 225 records are "Offen", 200 of them loaded.
  await searchView(page, "Offen");
  await expect(page.locator(".record-count")).toHaveText("225 Einträge");
  await page.getByRole("checkbox", { name: "Alle sichtbaren Einträge auswählen" }).check();
  const bar = page.getByRole("toolbar", { name: "Ausgewählte Einträge" });
  await bar.getByRole("button", { name: "Alle 225 auswählen", exact: true }).click();
  await expect(bar).toContainText("Alle 225 ausgewählt");
  await tableRows(page).first().click({ button: "right" });
  const sent = page.waitForRequest((r) => !!r.postData()?.includes('"rows.bulk"'));
  await page.getByRole("menuitem", { name: "225 in den Papierkorb", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "In den Papierkorb", exact: true }).click();
  expect(JSON.parse((await sent).postData()!).rows).toHaveLength(225);
  // All of them come back with one request.
  const undone = page.waitForRequest((r) => !!r.postData()?.includes('"undo.batch"'));
  await page.locator(".toast").getByRole("button", { name: /^Rückgängig/ }).click();
  expect(JSON.parse((await undone).postData()!).steps).toHaveLength(225);
  await expect(page.locator(".toast")).toContainText("Rückgängig gemacht", { timeout: 30_000 });
  await searchView(page, "");
  await expect(page.locator(".record-count")).toHaveText("450 Einträge", { timeout: 15_000 });
});

test("a search keeps the table as it was until its records are there; back on the board only changes load", async ({ page }) => {
  test.skip(!hook, "needs the server's data folder (FLOWPLAN_DATA_DIR) for the threshold hook");
  writeFileSync(hook!, "50");
  const db = await fixture(page, "Suche", 450);
  await page.goto(`/#page=${db.id}`);
  await expect(tableRows(page)).toHaveCount(200);
  // The answer to the search waits until the test lets it go.
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route((url) => url.pathname === `/api/pages/${db.id}/rows` && url.searchParams.has("q"), async (route) => {
    await held;
    await route.continue();
  });
  const height = await page.locator(".data-table").evaluate((el) => el.getBoundingClientRect().height);
  await searchView(page, "Zeile 12");
  const table = page.locator(".data-table");
  await expect(table).toHaveAttribute("aria-busy", "true");
  await expect(tableRows(page)).toHaveCount(200);
  await expect(page.locator(".record-count")).toHaveText("450 Einträge");
  await expect(table.locator("tbody").first()).toHaveCSS("opacity", "0.55");
  expect(Math.abs((await table.evaluate((el) => el.getBoundingClientRect().height)) - height)).toBeLessThan(2);
  release();
  await expect(tableRows(page)).toHaveCount(10);
  await expect(table).not.toHaveAttribute("aria-busy", "true");
  await expect(table.locator("tbody").first()).toHaveCSS("opacity", "1");
  await searchView(page, "");
  await expect(tableRows(page)).toHaveCount(200);

  const requests: string[] = [];
  page.on("request", (r) => r.url().includes(`/api/pages/${db.id}`) && requests.push(r.url()));
  const cards = page.locator(".board .record-card");
  await viewTabs(page).getByRole("button", { name: "Board", exact: true }).click();
  await expect(cards.first()).toBeVisible();
  await viewTabs(page).getByRole("button", { name: "Tabelle", exact: true }).click();
  await expect(tableRows(page)).toHaveCount(200);
  await viewTabs(page).getByRole("button", { name: "Board", exact: true }).click();
  await expect(cards.first()).toBeVisible();
  expect(requests.filter((url) => url.includes("all=1"))).toHaveLength(1);
});

test("a filter set in the view loads its result from the server (#1169)", async ({ page }) => {
  test.skip(!hook, "needs the server's data folder (FLOWPLAN_DATA_DIR) for the threshold hook");
  writeFileSync(hook!, "50");
  const db = await fixture(page, "Filter", 450);
  await page.goto(`/#page=${db.id}`);
  // The first window (Menge ascending): "Zeile 450" to "Zeile 251".
  await expect(tableRows(page)).toHaveCount(200);
  await expect(page.locator(".record-count")).toHaveText("450 Einträge");
  // "Zeile 100" to "Zeile 199": none of them in the loaded window.
  await openAdvancedFilter(page);
  const filter = page.getByRole("dialog", { name: "Filter bearbeiten", exact: true });
  await filter.getByRole("button", { name: "Bedingung hinzufügen", exact: true }).click();
  await filter.getByLabel("Filter-Eigenschaft", { exact: true }).selectOption("title");
  await filter.getByLabel("Filterbedingung", { exact: true }).selectOption("contains");
  await filter.getByLabel("Filterwert", { exact: true }).fill("Zeile 1");
  await filter.getByRole("button", { name: "Anwenden", exact: true }).click();
  await expect(filter).not.toBeVisible({ timeout: 15_000 });
  // Every match, in the view's order, as many as counted.
  await expect(page.locator(".record-count")).toHaveText("100 Einträge");
  await expect(tableRows(page)).toHaveCount(100);
  await expect(tableRows(page).first()).toContainText("Zeile 199");
  await expect(tableRows(page).last()).toContainText("Zeile 100");
  // Sorted the other way: the server's order again.
  await db.command({
    action: "database.update",
    pageId: db.id,
    version: (await (await page.request.get(`/api/pages/${db.id}`)).json()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "n", name: "Menge", type: "number" },
      { id: "status", name: "Status", type: "select", options: ["Offen", "Fertig"] },
    ],
    views: [
      { id: "table", name: "Tabelle", type: "table", filters: [{ field: "status", op: "eq", value: "Fertig" }], sorts: [{ field: "n", direction: "desc" }] },
      { id: "board", name: "Board", type: "board", groupBy: "status", filters: [], sorts: [] },
    ],
  });
  // Changed elsewhere (another tab): the window loads the stored view.
  await expect(page.locator(".record-count")).toHaveText("225 Einträge", { timeout: 15_000 });
  await expect(tableRows(page)).toHaveCount(200);
  await expect(tableRows(page).first()).toContainText("Zeile 001");
  await page.locator(".more-rows").last().scrollIntoViewIfNeeded();
  await expect(tableRows(page)).toHaveCount(225);
});

test("another tab gets only what changed", async ({ browser, page }) => {
  const db = await fixture(page, "Delta", 30);
  await page.goto(`/#page=${db.id}`);
  await expect(tableRows(page)).toHaveCount(30);
  // The second tab: another browser, the same person.
  const other = await browser.newContext({ storageState: await page.context().storageState() });
  const tab = await other.newPage();
  try {
    await tab.goto(`/#page=${db.id}`);
    await expect(tableRows(tab)).toHaveCount(30);
    const deltas: { url: string; body: { rows?: unknown[]; rowsDelta?: { changed: { id: string }[]; removed: string[] } } }[] = [];
    tab.on("response", async (r) => {
      const url = new URL(r.url());
      if (url.pathname !== `/api/pages/${db.id}` || !url.searchParams.has("rowsSince") || r.status() !== 200) return;
      deltas.push({ url: r.url(), body: await r.json().catch(() => ({})) });
    });
    const rows = (await (await page.request.get(`/api/pages/${db.id}`)).json()).rows as { id: string; version: number; cells: Record<string, unknown> }[];
    const target = rows.find((r) => r.cells.title === "Zeile 005")!;
    // Changed in the first tab's session.
    await db.command({ action: "row.update", pageId: db.id, rowId: target.id, version: target.version, cells: { ...target.cells, title: "Zeile 005 neu" } });
    await expect(tab.locator(`[data-row-id="${target.id}"]`).first()).toContainText("Zeile 005 neu", { timeout: 15_000 });
    await expect.poll(() => deltas.some((d) => d.body.rowsDelta?.changed.some((r) => r.id === target.id))).toBe(true);
    // Only the record, never all of them.
    expect(deltas.every((d) => !d.body.rows)).toBe(true);
    // Deleted: gone in the other tab.
    const gone = rows.find((r) => r.cells.title === "Zeile 010")!;
    await db.command({ action: "row.delete", pageId: db.id, rowId: gone.id });
    await expect(tab.locator(`[data-row-id="${gone.id}"]`)).toHaveCount(0, { timeout: 15_000 });
    await expect(tableRows(tab)).toHaveCount(29);
    await expect.poll(() => deltas.some((d) => d.body.rowsDelta?.removed.includes(gone.id))).toBe(true);
    // Added: there in the other tab.
    await db.command({ action: "row.create", pageId: db.id, cells: { title: "Zeile neu", n: 0, status: "Offen" } });
    await expect(tableRows(tab)).toHaveCount(30, { timeout: 15_000 });
    await expect(tab.getByText("Zeile neu")).toBeVisible();
  } finally {
    await other.close();
  }
});

test("a change in a large database's table never shows the old value again", async ({ page }, info) => {
  test.skip(!hook, "needs the server's data folder (FLOWPLAN_DATA_DIR) for the threshold hook");
  test.skip(info.project.name === "mobile", "Cell clicks with a pointer on wide screens.");
  writeFileSync(hook!, "50");
  const db = await fixture(page, "Ändern", 120);
  await page.goto(`/#page=${db.id}`);
  const row = tableRows(page).first();
  await expect(row).toContainText("Zeile 120");
  const id = await row.getAttribute("data-row-id");
  await expect(row.locator("td").nth(2)).toHaveText("1");
  // Every value the cell shows from now on, also between two frames.
  await page.evaluate((rowId) => {
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    const note = () => {
      const td = document.querySelector(`.data-table tbody tr[data-row-id="${rowId}"] td:nth-child(3)`);
      const text = td?.querySelector("input") ? null : (td?.textContent ?? "").trim();
      if (text && seen[seen.length - 1] !== text) seen.push(text);
    };
    new MutationObserver(note).observe(document.querySelector(".data-table tbody")!, { subtree: true, childList: true, characterData: true });
    const frame = () => {
      note();
      requestAnimationFrame(frame);
    };
    frame();
  }, id);
  // A window takes a while in a really large database (a search over
  // 65,000 records): the next one answers only after the save is done.
  await page.route(`**/api/pages/${db.id}/rows?*`, async (route) => {
    await new Promise((done) => setTimeout(done, 1500));
    await route.continue();
  });
  const reloaded = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/pages/${db.id}/rows` && r.request().method() === "GET");
  await row.locator("td").nth(2).click();
  await expect(row.getByRole("textbox", { name: "Menge" })).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("0");
  await page.keyboard.press("Tab");
  // The window loads anew for the change (#383) …
  await reloaded;
  await expect(row.locator("td").nth(2)).toHaveText("0");
  await page.waitForTimeout(500);
  // … and the cell went from 1 to 0 once, never back.
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual(["1", "0"]);
});
