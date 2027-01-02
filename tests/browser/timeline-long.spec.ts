// A long timeline draws only the lines near the visible part
// (components/virtual-rows.tsx, as a long table does). What is not drawn has
// to work as before: the scrollbar covers every record, arrows to lines far
// away, groups and records that fold, the keyboard focus, a bar held or a
// dependency drawn while the page scrolls, ↑/↓ beside an open record,
// printing, a search that leaves a few.
import { test, expect, type Page } from "@playwright/test";
import { menuLevel } from "./page-top-bar";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const COUNT = 1200;
// The lines drawn never come near the records.
const BOUND = 150;
const name = (n: number) => `Paket ${String(n).padStart(4, "0")}`;
const day = (n: number) => new Date(Date.UTC(2026, 10, 2) + n * 86_400_000).toISOString().slice(0, 10);

async function start(page: Page, timeline: Record<string, unknown> = {}, view: Record<string, unknown> = {}, links: Record<string, unknown>[] = []) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data, timeout: 60_000 });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  await page.addInitScript(() => {
    try {
      localStorage.setItem("flowplan-app-promo", "1");
    } catch {}
    window.print = () => {};
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const { id } = await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", title: `Lange Zeitleiste ${Date.now()}` });
  const read = async () => (await page.request.get(`/api/pages/${id}`)).json();
  await command({
    action: "database.update",
    pageId: id,
    version: (await read()).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "n", name: "Nummer", type: "number" },
      { id: "start", name: "Beginn", type: "date" },
      { id: "end", name: "Ende", type: "date" },
      { id: "after", name: "Nach", type: "relation", relationPage: id },
      { id: "parent", name: "Teil von", type: "relation", relationPage: id },
      { id: "area", name: "Bereich", type: "select", options: ["Nord", "Süd"] },
    ],
    views: [
      {
        id: "timeline",
        name: "Plan",
        type: "timeline",
        filters: [],
        sorts: [{ field: "n", direction: "asc" }],
        dateField: "start",
        endDateField: "end",
        recordOpen: "side",
        timeline: { scale: "week", showWeekends: true, range: { from: "2026-11-01", to: "2026-11-30" }, dependencyField: "after", ...timeline },
        ...view,
      },
    ],
  });
  await command({
    action: "rows.import",
    pageId: id,
    rows: Array.from({ length: COUNT }, (_, i) => ({ title: name(i + 1), n: i + 1, start: day(i % 3), end: day((i % 3) + 1), area: i < 700 ? "Nord" : "Süd" })),
  });
  if (links.length) await command({ action: "rows.import", pageId: id, rows: links, match: { fieldId: "n", addMissing: false }, relationMatch: { after: "n", parent: "n" } });
  const record = async (n: number) => ((await read()).rows as { id: string; cells: Record<string, unknown> }[]).find((r) => r.cells.n === n)!;
  await page.goto(`/#page=${id}`);
  await expect(line(page, 1)).toBeVisible({ timeout: 30_000 });
  return { id, record, errors };
}

const lines = (page: Page) => page.locator(".timeline-entry");
const line = (page: Page, n: number) => lines(page).filter({ has: page.locator(".timeline-name", { hasText: name(n) }) });
const arrow = (page: Page, from: string, to: string) => page.locator(`.timeline-dependencies > path[data-link="${from}>${to}"]`);
const frames = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const scrollBy = async (page: Page, by: number) => {
  await page.locator(".main-scroll").evaluate((el, by) => (el.scrollTop += by), by);
  await frames(page);
};
// Scrolls until the line at `index` (from 0) is a third of the way down, jumping as a dragged scrollbar does.
async function scrollTo(page: Page, index: number) {
  await page.evaluate((index) => {
    const main = document.querySelector<HTMLElement>(".main-scroll")!,
      grid = document.querySelector(".timeline-grid")!,
      heading = document.querySelector(".timeline-heading")!;
    const first = grid.getBoundingClientRect().top + heading.getBoundingClientRect().height;
    main.scrollTop += first + index * 48 - main.getBoundingClientRect().top - main.clientHeight / 3;
  }, index);
  await frames(page);
}
// Where an arrow starts and ends, from the top of the grid.
const ends = (page: Page, from: string, to: string) =>
  arrow(page, from, to).evaluate((path: SVGPathElement) => {
    const at = (length: number) => path.getPointAtLength(length);
    return [at(0), at(path.getTotalLength())].map((p) => ({ x: p.x, y: p.y }));
  });
// The middle of a line, from the top of the grid (heading 46 px, lines 48 px).
const middle = (n: number) => 46 + (n - 1) * 48 + 24;

test("few lines are drawn, the scrollbar covers all, arrows reach lines far away", async ({ page }) => {
  test.setTimeout(120_000);
  const { record, errors } = await start(page, {}, {}, [
    { n: 4, after: "3" },
    { n: 900, after: "3" },
    { n: 601, after: "600" },
  ]);
  const grid = page.locator(".timeline-grid");
  expect(await lines(page).count()).toBeLessThan(BOUND);
  expect(Math.abs((await grid.evaluate((el) => el.clientHeight)) - (46 + COUNT * 48))).toBeLessThan(4);

  // The arrow from 3 to 900: seen from both its ends and from a place
  // between them, always the same one; it was there all along, so it does
  // not draw itself in when it is scrolled to.
  const [three, four, far] = [(await record(3)).id, (await record(4)).id, (await record(900)).id];
  await expect(arrow(page, three, four)).toHaveCount(1);
  const fromHere = await ends(page, three, far);
  expect(Math.abs(fromHere[0].y - middle(3))).toBeLessThan(3);
  expect(Math.abs(fromHere[1].y - middle(900))).toBeLessThan(3);
  await scrollTo(page, 449);
  await expect(line(page, 450)).toBeInViewport();
  expect(await lines(page).count()).toBeLessThan(BOUND);
  await expect(line(page, 3)).toHaveCount(0);
  await expect(arrow(page, three, four)).toHaveCount(0);
  await expect(arrow(page, three, far)).toHaveCount(1);
  await scrollTo(page, 899);
  await expect(line(page, 900).locator(".timeline-range")).toBeInViewport();
  const fromThere = await ends(page, three, far);
  for (const i of [0, 1]) {
    expect(Math.abs(fromThere[i].x - fromHere[i].x)).toBeLessThan(2);
    expect(Math.abs(fromThere[i].y - fromHere[i].y)).toBeLessThan(3);
  }
  await expect(arrow(page, three, far)).not.toHaveClass(/is-new/);

  // The very end.
  await page.locator(".main-scroll").evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(line(page, COUNT)).toBeInViewport();
  await expect(line(page, COUNT).locator(".timeline-range-body")).toHaveAttribute("aria-label", `${name(COUNT)}: 2026-11-04 bis 2026-11-05`);
  await expect(arrow(page, three, far)).toHaveCount(0);
  expect(await lines(page).count()).toBeLessThan(BOUND);
  expect(errors).toEqual([]);
});

test("the bar with the focus stays, a held bar and a new dependency reach across the page", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "Keyboard and mouse.");
  test.setTimeout(120_000);
  const { record, errors } = await start(page);
  // The keyboard moves the bar it is on, also while it is far out of sight.
  const five = line(page, 5).locator(".timeline-range-body");
  await five.focus();
  await scrollTo(page, 800);
  await expect(line(page, 801)).toBeInViewport();
  await expect(five).toBeFocused();
  expect(await lines(page).count()).toBeLessThan(BOUND);
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(async () => (await record(5)).cells.start).toBe(day(2));

  // A bar held with the mouse while the wheel scrolls away from it.
  await scrollTo(page, 0);
  const box = (await line(page, 8).locator(".timeline-range").boundingBox())!,
    at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const width = box.width / 2;
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + width, at.y, { steps: 4 });
  await scrollBy(page, 20_000);
  await expect(line(page, 1)).toHaveCount(0);
  await expect(line(page, 8)).toHaveCount(1);
  await page.mouse.move(at.x + 2 * width, at.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await record(8)).cells.start).toBe(day(3));

  // From the end of a bar onto one that was not drawn when it began.
  await scrollTo(page, 9);
  await line(page, 10).hover();
  const handle = (await line(page, 10).locator(".timeline-link-handle").boundingBox())!;
  await page.mouse.move(handle.x + handle.width - 3, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 60, handle.y + 40, { steps: 3 });
  await scrollTo(page, 499);
  const target = (await line(page, 500).locator(".timeline-range").boundingBox())!;
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 3 });
  await page.mouse.up();
  const ten = (await record(10)).id;
  await expect.poll(async () => (await record(500)).cells.after).toEqual([ten]);
  await expect(arrow(page, ten, (await record(500)).id)).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("groups and sub-records fold, ↑/↓ go on beside an open record, a search draws the few it leaves", async ({ page }, info) => {
  test.setTimeout(120_000);
  const mobile = info.project.name === "mobile";
  const { errors } = await start(page, { hierarchyField: "parent" }, { groupBy: "area" }, [2, 3, 4, 5].map((n) => ({ n, parent: "1" })));
  await expect(lines(page).first().locator(".timeline-group-name")).toHaveText("Nord");
  await scrollTo(page, 0);
  // One record with four below it, among the drawn ones: they fold.
  await line(page, 1).getByRole("button", { name: `${name(1)} zuklappen` }).click();
  await expect(line(page, 2)).toHaveCount(0);
  await expect(line(page, 6)).toBeInViewport();
  await line(page, 1).getByRole("button", { name: `${name(1)} aufklappen` }).click();
  await expect(line(page, 2)).toBeInViewport();
  // The heights measured are those of whole lines, not of folding ones.
  await expect.poll(async () => Math.abs((await page.locator(".timeline-grid").evaluate((el) => el.clientHeight)) - (46 + (COUNT + 2) * 48))).toBeLessThan(4);
  // A whole group: the next one follows at once.
  await page.getByRole("button", { name: "Nord zuklappen" }).click();
  await expect(line(page, 701)).toBeInViewport();
  await page.getByRole("button", { name: "Nord aufklappen" }).click();
  await expect(line(page, 1)).toBeInViewport();

  if (!mobile) {
    // The last record of a group, then the first of the next, past its heading.
    await scrollTo(page, 700);
    await line(page, 700).locator(".timeline-name").click();
    await expect(page.locator(".timeline-entry[data-docked]")).toContainText(name(700));
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(".timeline-entry[data-docked]")).toContainText(name(701));
    await expect(line(page, 701)).toBeInViewport();
    await page.keyboard.press("Escape");
    await expect(page.locator(".timeline-entry[data-docked]")).toHaveCount(0);

    // Few records left: drawn whole, as in a short timeline.
    await page.locator("button.toolbar-chip", { hasText: "Suchen" }).click();
    await page.getByLabel("Datenbank durchsuchen").fill("Paket 070");
    await expect(lines(page)).toHaveCount(12);
    await expect(line(page, 700)).toBeInViewport();
    await expect(line(page, 709)).toHaveCount(1);
    await expect(page.locator(".timeline-grid > .virtual-spacer")).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test("printed with every line and its arrows", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The print menu of the desktop.");
  test.setTimeout(120_000);
  const { record, errors } = await start(page, {}, {}, [{ n: 1101, after: "1100" }]);
  await page.getByRole("button", { name: "Seitenaktionen" }).click();
  await menuLevel(page);
  await page.getByRole("menuitem", { name: "Drucken / PDF" }).click();
  await page.getByRole("dialog", { name: "Drucken / PDF" }).getByRole("button", { name: "Drucken", exact: true }).click();
  const copy = page.frameLocator("iframe.print-frame");
  await expect(copy.locator(".timeline-entry")).toHaveCount(COUNT, { timeout: 60_000 });
  await expect(copy.locator(".timeline-entry").last()).toContainText(name(COUNT));
  await expect(copy.locator(`.timeline-dependencies > path[data-link="${(await record(1100)).id}>${(await record(1101)).id}"]`)).toHaveCount(1);
  // The page itself is back to its few lines.
  await expect.poll(() => lines(page).count()).toBeLessThan(BOUND);
  expect(errors).toEqual([]);
});
