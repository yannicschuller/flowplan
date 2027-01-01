// A long table draws only the rows near the visible part (#1417,
// components/virtual-rows.tsx). What people do with rows that are not drawn
// has to work as before: moving with the keyboard, selecting and copying,
// dragging far, editing while others change records, reading wrapped cells
// upwards, groups, a view inside a document, finding, printing, stripes.
// (Opening, scrolling and the end of 10,000 records: database-virtual-rows.spec.ts.)
import { randomUUID } from "node:crypto";
import { test, expect, type Page } from "@playwright/test";
import { menuLevel } from "./page-top-bar";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const COUNT = 1200;
// The rows drawn never come near the records.
const BOUND = 200;
const name = (n: number) => `Zeile ${String(n).padStart(4, "0")}`;

type Command = (data: Record<string, unknown>) => Promise<{ id: string } & Record<string, unknown>>;
async function start(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command: Command = async (data) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data, timeout: 60_000 });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
  });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const read = async (id: string) => (await page.request.get(`/api/pages/${id}`)).json();
  const create = async (kind: string, title: string) =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind, title: `${title} ${Date.now()}` })).id;
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { command, read, create, errors };
}
type App = Awaited<ReturnType<typeof start>>;

async function table(app: App, title: string, view: Record<string, unknown> = {}, note: (n: number) => string = () => "", count = COUNT) {
  const id = await app.create("database", title);
  await app.command({
    action: "database.update",
    pageId: id,
    version: (await app.read(id)).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "n", name: "Menge", type: "number" },
      { id: "note", name: "Notiz", type: "text" },
      { id: "area", name: "Bereich", type: "select", options: ["Nord", "Süd", "West"] },
      { id: "state", name: "Stand", type: "select", options: ["Offen", "Fertig"] },
    ],
    views: [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [], columnWidths: { title: 220, note: 200 }, ...view }],
  });
  await app.command({
    action: "rows.import",
    pageId: id,
    rows: Array.from({ length: count }, (_, i) => ({
      title: name(i + 1),
      n: i + 1,
      note: note(i + 1),
      area: ["Nord", "Süd", "West"][Math.floor((i * 3) / count)],
      state: i % 2 ? "Fertig" : "Offen",
    })),
  });
  return id;
}

const ROWS = ".data-table tbody tr[data-row-id]";
const rows = (page: Page) => page.locator(ROWS);
const row = (page: Page, n: number) => rows(page).filter({ hasText: name(n) });
const frames = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
// Scrolls the pane until row `n` is in its middle, jumping (as a dragged scrollbar does).
async function scrollToRow(page: Page, n: number, count = COUNT) {
  await expect(async () => {
    await page.evaluate(
      ({ selector, n, count }) => {
        const main = document.querySelector<HTMLElement>(".main-scroll")!;
        const middle = main.getBoundingClientRect().top + main.clientHeight / 2;
        const list = [...document.querySelectorAll<HTMLElement>(selector)];
        const there = list.find((r) => r.textContent!.includes(`Zeile ${String(n).padStart(4, "0")}`));
        const box = document.querySelector(".data-table tbody")!.getBoundingClientRect();
        main.scrollTop += (there ? there.getBoundingClientRect().top : box.top + (box.height * (n - 1)) / count) - middle;
      },
      { selector: ROWS, n, count },
    );
    await frames(page);
    await expect(row(page, n)).toBeInViewport({ timeout: 300 });
  }).toPass({ timeout: 20_000 });
}
async function open(page: Page, id: string) {
  await page.goto(`/#page=${id}`);
  await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
}
const focusedTitle = (page: Page) => page.evaluate(() => document.activeElement?.closest("tr")?.textContent?.match(/Zeile \d{4}/)?.[0] ?? "");

test("the keyboard walks through every row, screen readers hear its place", async ({ page }) => {
  test.setTimeout(120_000);
  const app = await start(page);
  await open(page, await table(app, "Tastatur"));
  const grid = page.locator("table.configurable-table");
  await expect(grid).toHaveAttribute("aria-rowcount", String(COUNT + 1));
  await expect(row(page, 1)).toHaveAttribute("aria-rowindex", "2");
  // The focused row stays, and the next one is the next of the list, not
  // the first one drawn after a scroll.
  await row(page, 3).locator(".row-title-link").focus();
  await scrollToRow(page, 400);
  await expect(row(page, 400)).toHaveAttribute("aria-rowindex", "401");
  expect(await focusedTitle(page)).toBe(name(3));
  await page.keyboard.press("ArrowDown");
  expect(await focusedTitle(page)).toBe(name(4));
  await expect(row(page, 4)).toBeInViewport();
  // Down over the edge of what was drawn, one by one.
  for (let n = 5; n <= 90; n++) {
    await page.keyboard.press("ArrowDown");
    expect(await focusedTitle(page)).toBe(name(n));
  }
  await expect(row(page, 90)).toBeInViewport();
  expect(await rows(page).count()).toBeLessThan(BOUND);
  for (let n = 89; n >= 60; n--) {
    await page.keyboard.press("ArrowUp");
    expect(await focusedTitle(page)).toBe(name(n));
  }
  // To the last record and back to the first in the same column (#2033),
  // neither drawn before; upwards no cell stays below the stuck header.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ControlOrMeta+End");
  await expect(row(page, COUNT).locator("> td").nth(2)).toBeFocused();
  await expect(row(page, COUNT)).toBeInViewport();
  for (let n = COUNT - 1; n > COUNT - 30; n--) await page.keyboard.press("ArrowUp");
  await expect(row(page, COUNT - 29).locator("> td").nth(2)).toBeFocused();
  await expect
    .poll(() => page.evaluate(() => document.activeElement!.getBoundingClientRect().top - document.querySelector(".data-table thead th")!.getBoundingClientRect().bottom))
    .toBeGreaterThanOrEqual(-1);
  await page.keyboard.press("ControlOrMeta+Home");
  await expect(row(page, 1).locator("> td").nth(2)).toBeFocused();
  expect(await rows(page).count()).toBeLessThan(BOUND);
  expect(app.errors).toEqual([]);
});

test("a docked record's arrows open its neighbours, also after scrolling far away", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Phones have no room for a docked record.");
  test.setTimeout(120_000);
  const app = await start(page);
  await open(page, await table(app, "Angedockt", { recordOpen: "side", sidePanel: "beside" }));
  await row(page, 10).locator(".row-title-link").click();
  const panel = (n: number) => page.getByRole("complementary", { name: `Eintrag „${name(n)}“` });
  await expect(panel(10)).toBeVisible();
  await scrollToRow(page, 300);
  await page.locator(".side-panel-heading").focus();
  await page.keyboard.press("ArrowDown");
  await expect(panel(11)).toBeVisible();
  await expect(row(page, 11)).toBeInViewport();
  await scrollToRow(page, 500);
  await page.locator(".side-panel-heading").focus();
  await page.keyboard.press("ArrowUp");
  await expect(panel(10)).toBeVisible();
  await expect(row(page, 10)).toBeInViewport();
  expect(app.errors).toEqual([]);
});

test("the selection and the copy cover rows that are not drawn", async ({ page, context }, info) => {
  test.skip(info.project.name !== "desktop", "The same selection on phones.");
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  const app = await start(page);
  await open(page, await table(app, "Auswahl"));
  const bar = page.getByRole("toolbar", { name: "Ausgewählte Einträge", exact: true });
  await scrollToRow(page, 1180);
  await page.getByRole("checkbox", { name: `${name(1180)} auswählen` }).check();
  await scrollToRow(page, 5);
  // (The row last clicked keeps the focus and stays; with the other of its pair; the rest went.)
  await expect(row(page, 1170)).toHaveCount(0);
  await page.getByRole("checkbox", { name: `${name(5)} auswählen` }).check();
  await expect(bar).toContainText("2 ausgewählt");
  await bar.getByRole("button", { name: "Kopieren", exact: true }).click();
  await expect(page.getByText("2 Einträge kopiert")).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.trimEnd().split(/\r?\n/).map((l) => l.split("\t")[0])).toEqual(["Name", name(5), name(1180)]);
  await scrollToRow(page, 1180);
  await expect(page.getByRole("checkbox", { name: `${name(1180)} auswählen` })).toBeChecked();
  // All of them, by the header's box.
  await page.getByRole("checkbox", { name: "Alle sichtbaren Einträge auswählen" }).check();
  await expect(bar).toContainText(`${COUNT} ausgewählt`);
  await expect(page.getByRole("checkbox", { name: `${name(1179)} auswählen` })).toBeChecked();
  expect(app.errors).toEqual([]);
});

test("a row dragged far beyond the drawn rows lands where it is dropped", async ({ page }, info) => {
  test.setTimeout(150_000);
  const app = await start(page);
  const id = await table(app, "Ziehen");
  await open(page, id);
  const mobile = info.project.name === "mobile";
  const handle = row(page, 3).locator(".row-order-handle");
  await handle.scrollIntoViewIfNeeded();
  const box = (await handle.boundingBox())!;
  const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const pane = (await page.locator(".main-scroll").boundingBox())!;
  const edge = { x: from.x, y: Math.min(pane.y + pane.height, page.viewportSize()!.height) - 8 };
  const middle = { x: from.x, y: pane.y + pane.height / 2 };
  const cdp = mobile ? await page.context().newCDPSession(page) : null;
  const touch = (type: string, point?: { x: number; y: number }) => cdp!.send("Input.dispatchTouchEvent", { type: type as "touchMove", touchPoints: point ? [point] : [] });
  const move = async (to: { x: number; y: number }, steps = 8) => {
    if (!cdp) return page.mouse.move(to.x, to.y, { steps });
    for (let i = 1; i <= steps; i++) {
      await touch("touchMove", { x: to.x, y: from.y + ((to.y - from.y) * i) / steps });
      await page.waitForTimeout(16);
    }
  };
  if (cdp) {
    await touch("touchStart", from);
    await page.waitForTimeout(450);
  } else {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
  }
  await move({ x: from.x, y: from.y + 20 });
  await expect(page.locator(".pointer-drag-preview")).toHaveCount(1);
  // At the lower edge the pane scrolls on; the dragged row stays in the
  // page (a finger's touch ends with the element it began on).
  await move(edge);
  await expect(row(page, 90)).toBeAttached({ timeout: 60_000 });
  await expect(page.locator(`${ROWS}[data-drag-source]`)).toHaveCount(1);
  await move(middle);
  await page.waitForTimeout(300);
  const hint = page.locator(`${ROWS}.order-drop-before, ${ROWS}.order-drop-after`);
  await expect(hint).toHaveCount(1);
  const target = Number((await hint.textContent())!.match(/Zeile (\d{4})/)![1]);
  const before = (await hint.getAttribute("class"))!.includes("order-drop-before");
  expect(target).toBeGreaterThan(40);
  // What lies under the pointer is what is marked.
  const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("tr")?.textContent?.match(/Zeile (\d{4})/)?.[1], middle);
  expect(Number(under)).toBe(target);
  if (cdp) await touch("touchEnd");
  else await page.mouse.up();
  await expect(page.locator(".pointer-drag-preview")).toHaveCount(0);
  // Beside its target in the order on the page.
  await expect
    .poll(() =>
      page.evaluate((selector) => [...document.querySelectorAll(selector)].map((r) => Number(r.textContent!.match(/Zeile (\d{4})/)![1])), ROWS).then((list) => list.indexOf(3) - list.indexOf(target)),
    )
    .toBe(before ? -1 : 1);
  await page.reload();
  await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
  await expect(rows(page).nth(2)).toContainText(name(4));
  expect(app.errors).toEqual([]);
});

test("a cell being edited keeps its text while others add and change records", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same editor on phones.");
  test.setTimeout(120_000);
  const app = await start(page);
  const id = await table(app, "Gemeinsam", { sorts: [{ field: "n", direction: "asc" }] });
  await open(page, id);
  await scrollToRow(page, 300);
  const edited = row(page, 300);
  const top = async () => (await edited.boundingBox())!.y;
  await edited.locator("td").nth(3).click();
  const field = edited.getByRole("textbox", { name: "Notiz" });
  await expect(field).toBeFocused();
  await page.keyboard.type("halb fer");
  const was = await top();
  // Records come in above, one far away changes.
  for (const n of [-3, -2, -1]) await app.command({ action: "row.create", pageId: id, cells: { title: `Neu ${n}`, n } });
  await expect(page.locator(".record-count")).toHaveText(/1[.,]?203 Einträge/, { timeout: 20_000 });
  await expect(field).toBeFocused();
  await expect(field).toHaveText("halb fer");
  await page.keyboard.type("tig");
  // Scrolled away and back the editor is still the same.
  await page.locator(".main-scroll").evaluate((el) => (el.scrollTop = 0));
  await expect(rows(page).first()).toContainText("Neu -3");
  await expect(field).toHaveText("halb fertig");
  await scrollToRow(page, 300, COUNT + 3);
  console.log(`row 300 before and after the live change: ${was} / ${await top()}`);
  await page.keyboard.press("Tab");
  await expect(edited).toContainText("halb fertig");
  await page.reload();
  await expect(rows(page).first()).toBeVisible({ timeout: 30_000 });
  await scrollToRow(page, 300, COUNT + 3);
  await expect(edited).toContainText("halb fertig");
  expect(app.errors).toEqual([]);
});

// Heights from one to about six lines.
const uneven = (n: number) => "Ein längerer Text in der Zelle. ".repeat((n * 7) % 6);
for (const anchoring of [true, false])
  test(`wrapped rows of different heights do not jump while scrolling up${anchoring ? "" : ", in a browser without scroll anchoring"}`, async ({ page }) => {
    test.setTimeout(120_000);
    if (!anchoring)
      await page.addInitScript(() => {
        // As in Safari.
        const supports = CSS.supports.bind(CSS) as (...args: string[]) => boolean;
        CSS.supports = ((...args: string[]) => !args[0].includes("overflow-anchor") && supports(...args)) as typeof CSS.supports;
        addEventListener("DOMContentLoaded", () => document.head.append(Object.assign(document.createElement("style"), { textContent: "* { overflow-anchor: none !important }" })));
      });
    const app = await start(page);
    await open(page, await table(app, "Umbruch", { wrapCells: true }, uneven));
    // Into the middle at once: nothing above was ever measured.
    await scrollToRow(page, 400);
    const off = await page.evaluate(async (selector) => {
      const main = document.querySelector<HTMLElement>(".main-scroll")!;
      const next = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      let worst = 0;
      for (let step = 0; step < 40; step++) {
        const pane = main.getBoundingClientRect();
        const seen = [...document.querySelectorAll<HTMLElement>(selector)].find((r) => r.getBoundingClientRect().top > pane.top + 60)!;
        const was = seen.getBoundingClientRect().top;
        main.scrollTop -= 250;
        await next();
        worst = Math.max(worst, Math.abs(seen.getBoundingClientRect().top - was - 250));
      }
      return worst;
    }, ROWS);
    expect(off).toBeLessThan(3);
    // Up to the first row and down to the last one.
    await page.locator(".main-scroll").evaluate((el) => (el.scrollTop = 0));
    await expect(row(page, 1)).toBeVisible();
    await expect(async () => {
      await page.locator(".main-scroll").evaluate((el) => (el.scrollTop = el.scrollHeight));
      await expect(row(page, COUNT)).toBeInViewport({ timeout: 300 });
    }).toPass({ timeout: 20_000 });
    expect(await rows(page).count()).toBeLessThan(BOUND);
    expect(app.errors).toEqual([]);
  });

test("groups and sub-groups draw their own rows, with their totals and the keyboard across them", async ({ page }) => {
  test.setTimeout(120_000);
  const app = await start(page);
  await open(page, await table(app, "Gruppen", { groupBy: "area", subGroupBy: "state", calculations: { n: "sum" } }));
  const heads = page.locator(".data-table tbody .database-group-row");
  // Every header is there, whatever is drawn.
  await expect(heads).toHaveCount(9);
  expect(await rows(page).count()).toBeLessThan(BOUND);
  await expect(heads.first()).toContainText("400");
  const sum = page.locator(".column-calculations");
  await expect(sum).toContainText(((COUNT * (COUNT + 1)) / 2).toLocaleString("de-DE"));
  // To the end of the first group ("Nord", "Fertig": row 400) and over it.
  const last = row(page, 400);
  await expect(async () => {
    await page.locator('.data-table tbody[aria-label="Gruppe Süd"] .database-group-row').first().evaluate((el) => el.scrollIntoView({ block: "center" }));
    await expect(last).toBeInViewport({ timeout: 300 });
  }).toPass({ timeout: 20_000 });
  await last.locator(".row-title-link").focus();
  await page.keyboard.press("ArrowDown");
  expect(await focusedTitle(page)).toBe(name(401));
  await page.keyboard.press("ArrowUp");
  expect(await focusedTitle(page)).toBe(name(400));
  // A folded group above moves the rest up: rows there, no empty stretch.
  await page.locator(".main-scroll").evaluate((el) => (el.scrollTop = 0));
  await page.getByRole("button", { name: "Gruppe Nord einklappen" }).click();
  await expect(row(page, 401)).toBeInViewport();
  expect(await rows(page).count()).toBeLessThan(BOUND);
  expect(app.errors).toEqual([]);
});

test("a long view inside a document: bounded, found by the find bar, printed", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Find bar and print menu of the desktop.");
  test.setTimeout(180_000);
  const app = await start(page);
  const source = await table(app, "Quelle");
  const host = await app.create("document", "Bericht");
  const { htmlState, escaped } = await import("../../lib/document-server");
  const views = escaped(JSON.stringify((await app.read(source)).database.views));
  const html = `<p>Davor</p><div data-linked-database="${randomUUID()}" data-linked-source="${source}" data-linked-version="1" data-linked-views="${views}">Linked</div><p>Danach</p>`;
  await app.command({ action: "document.sync", pageId: host, generation: (await app.read(host)).generation, update: Buffer.from(htmlState(html)).toString("base64") });
  await page.addInitScript(() => {
    window.print = () => {};
  });
  await open(page, host);
  expect(await rows(page).count()).toBeLessThan(BOUND);
  await scrollToRow(page, 450);
  expect(await rows(page).count()).toBeLessThan(BOUND);
  // Something above the table goes away without a scroll: no empty stretch.
  await page.evaluate(() => {
    const spacer = Object.assign(document.createElement("div"), { id: "test-block" });
    spacer.style.height = "6000px";
    document.querySelector(".main-scroll")!.prepend(spacer);
  });
  await page.locator(".main-scroll").evaluate((el) => (el.scrollTop = 0));
  await frames(page);
  await page.evaluate(() => document.getElementById("test-block")!.remove());
  await expect(row(page, 1)).toBeInViewport();

  // Found from match to match, through rows not drawn at first.
  await page.locator(".page-title").first().click();
  await page.keyboard.press("ControlOrMeta+f");
  const find = page.locator(".find-bar");
  await find.getByRole("searchbox").fill("Zeile 00");
  const current = () =>
    page.evaluate(() => {
      const highlight = (CSS as unknown as { highlights: Map<string, Set<Range>> }).highlights.get("find-current");
      return highlight ? ([...highlight][0]?.startContainer.textContent ?? "") : "";
    });
  await expect.poll(current).toBe(name(1));
  for (let n = 2; n <= 99; n++) {
    await page.keyboard.press("Enter");
    // Searched again 250 ms after rows were drawn.
    if (n % 10 === 0) await page.waitForTimeout(400);
    expect(await current()).toBe(name(n));
  }
  await page.keyboard.press("Escape");
  await expect(find).toHaveCount(0);

  await page.getByRole("button", { name: "Seitenaktionen" }).click();
  await menuLevel(page);
  await page.getByRole("menuitem", { name: "Drucken / PDF" }).click();
  await page.getByRole("dialog", { name: "Drucken / PDF" }).getByRole("button", { name: "Drucken", exact: true }).click();
  const copy = page.frameLocator("iframe.print-frame");
  // The first 1,000, and a line for the others.
  await expect(copy.locator(ROWS)).toHaveCount(1000, { timeout: 60_000 });
  await expect(copy.locator(ROWS).last()).toContainText(name(1000));
  await expect(copy.locator("body")).toContainText("200 weitere Einträge sind nicht mitgedruckt.");
  await expect(copy.locator("body")).toContainText("Danach");
  // The page itself is back to its few rows.
  await expect.poll(() => rows(page).count()).toBeLessThan(BOUND);
  expect(app.errors).toEqual([]);
});

test("the stripes keep their rows when a row further up stays drawn", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "One layout is enough.");
  test.setTimeout(120_000);
  const app = await start(page);
  await open(page, await table(app, "Streifen", { zebra: true }));
  const colour = (n: number) => row(page, n).locator("td").nth(3).evaluate((el) => getComputedStyle(el).backgroundColor);
  await scrollToRow(page, 300);
  await page.mouse.move(2, 2);
  const [even, odd] = [await colour(300), await colour(301)];
  expect(even).not.toBe(odd);
  await scrollToRow(page, 5);
  await row(page, 5).locator(".row-title-link").focus();
  await scrollToRow(page, 300);
  await expect(row(page, 5)).toHaveCount(1);
  expect(await colour(300)).toBe(even);
  expect(await colour(301)).toBe(odd);
  expect(app.errors).toEqual([]);
});

// Both sides of the limit (VIRTUAL_MIN, 1,000 records).
test("999 records are drawn in steps as ever, 1,000 only near the visible part", async ({ page }) => {
  test.setTimeout(120_000);
  const app = await start(page);
  const grid = page.locator("table.configurable-table");
  await open(page, await table(app, "Darunter", {}, undefined, 999));
  await expect(rows(page)).toHaveCount(100);
  await expect(page.locator(".virtual-spacer")).toHaveCount(0);
  await expect(grid).not.toHaveAttribute("aria-rowcount", /./);
  await expect(page.getByRole("button", { name: "Weitere 100 von 899 anzeigen" })).toBeAttached();
  await page.locator(".more-rows").scrollIntoViewIfNeeded();
  await expect(rows(page)).toHaveCount(200);
  await open(page, await table(app, "Darüber", {}, undefined, 1000));
  await expect(page.locator(".record-count")).toHaveText(/1[.,]?000 Einträge/);
  await expect(page.locator(".more-rows")).toHaveCount(0);
  await expect(grid).toHaveAttribute("aria-rowcount", "1001");
  expect(await rows(page).count()).toBeLessThan(100);
  await scrollToRow(page, 1000, 1000);
  expect(app.errors).toEqual([]);
});

test("a record coming in over the limit leaves an open editor and the place alone", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same on phones.");
  test.setTimeout(120_000);
  const app = await start(page);
  const id = await table(app, "Wächst", { wrapCells: true }, uneven, 999);
  await open(page, id);
  const edited = row(page, 40);
  await edited.scrollIntoViewIfNeeded();
  await edited.locator("td").nth(3).click();
  const field = edited.getByRole("textbox", { name: "Notiz" });
  await expect(field).toBeFocused();
  await page.keyboard.type("bleibt ");
  const was = (await edited.boundingBox())!.y;
  await app.command({ action: "row.create", pageId: id, cells: { title: "Die nächste", n: 9999 } });
  await expect(page.locator(".record-count")).toHaveText(/1[.,]?000 Einträge/, { timeout: 20_000 });
  await frames(page);
  await expect(field).toBeFocused();
  await expect(field).toContainText("bleibt");
  expect(Math.abs((await edited.boundingBox())!.y - was)).toBeLessThan(3);
  // Opened again it draws only the visible rows.
  await page.keyboard.press("Tab");
  await expect(field).toBeHidden();
  await page.reload();
  await expect(page.locator(".virtual-spacer").first()).toBeAttached({ timeout: 30_000 });
  await expect(row(page, 1)).toBeVisible();
  expect(app.errors).toEqual([]);
});
