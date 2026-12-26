import { test, expect, type Page } from "@playwright/test";
import { createdResult } from "../helpers/created-result";
import { showPagesFilter } from "./sidebar-filter";

// A level of the sidebar's tree with 200 or more pages renders only the rows
// near the window (modules/app-shell/ui/sidebar/virtual-tree-level.tsx).
// The tree's Tab stop inside a branch stays rendered when its top-level
// parent scrolls away, End reaches the real last row of a large last branch,
// ArrowUp reaches the previous sibling past an unfolded large branch, and the
// rows count the sub-spaces after them and the records before them as siblings.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// The specs share the demo account: its hundreds of pages would make the
// sidebar of the specs after these long. Each test's spaces go, sub-spaces first.
const spacesOf = new Map<string, { id: string; name: string }[]>();
test.afterEach(async ({ page }, info) => {
  for (const area of (spacesOf.get(info.testId) ?? []).reverse()) {
    const boot = await (await page.request.get("/api/bootstrap")).json();
    const space = [...boot.managedSpaces, ...(boot.trashedSpaces || [])].find((s: { id: string }) => s.id === area.id);
    if (!space) continue;
    let version = space.version;
    for (const action of space.deleted_at ? ["space.purge"] : ["space.delete", "space.purge"]) {
      const response = await page.request.post("/api/command", { headers: { origin }, data: { action, spaceId: area.id, version, confirmName: area.name } });
      expect(response.ok(), await response.text()).toBe(true);
      version++;
    }
  }
  spacesOf.delete(info.testId);
});

async function setup(page: Page, tag: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  await page.request.post("/api/command", { headers: { origin }, data: { action: "profile.onboarded" } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const createSpace = async (name: string, parentId?: string): Promise<string> => {
    const id: string = createdResult(await command({ action: "space.create", workspaceId: boot.workspace.id, name, ...(!!parentId && { parentId }) })).id;
    const testId = test.info().testId;
    spacesOf.set(testId, [...(spacesOf.get(testId) ?? []), { id, name }]);
    return id;
  };
  const spaceId = await createSpace(`Import ${tag}`);
  const create = async (title: string, parentId?: string): Promise<string> =>
    createdResult(await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId, title, ...(!!parentId && { parentId }) })).id;
  // Many pages at once, 25 requests at a time.
  const createMany = async (titles: string[], parentId?: string) => {
    for (let at = 0; at < titles.length; at += 25) await Promise.all(titles.slice(at, at + 25).map((title) => create(title, parentId)));
  };
  return { spaceId, command, create, createMany, createSpace };
}

async function openTree(page: Page, mobile: boolean, spaceId: string, virtualLevels = 1, hash = "home") {
  await page.goto(`/#${hash}`);
  // Until hydration the sidebar is inert (tests/browser/sidebar-tools.ts).
  if (!mobile) await expect(page.locator("aside.sidebar:not([inert])")).toBeVisible({ timeout: 30_000 });
  else
    await expect(async () => {
      if (!(await page.locator(".app-shell.nav-open").count())) await page.locator(".topbar").getByRole("button", { name: "Navigation öffnen" }).click();
      await expect(page.locator(".app-shell.nav-open")).toHaveCount(1, { timeout: 1000 });
    }).toPass();
  const tree = page.locator(`#space-tree-${spaceId} [role="tree"]`);
  await expect(tree).toBeVisible({ timeout: 30_000 });
  await expect(tree.locator("[data-virtual-level]")).toHaveCount(virtualLevels, { timeout: 30_000 });
  return tree;
}

const titles = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`);

test("the focused row in a branch keeps the tree's Tab stop when its parent scrolls out of the window", async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now()}`;
  const f = await setup(page, tag);
  const first = await f.create(`Anfang ${tag}`);
  const child = await f.create(`Kind ${tag}`, first);
  await f.createMany(titles(`Seite ${tag}`, 210));
  const tree = await openTree(page, info.project.name === "mobile", f.spaceId);

  // Into the first page's branch with the keyboard: the child is focused,
  // not opened (an open page stays rendered anyway).
  const parentRow = tree.locator(`[role="treeitem"][data-page-id="${first}"]`);
  await parentRow.focus();
  await parentRow.press("ArrowRight");
  await expect(parentRow).toHaveAttribute("aria-expanded", "true");
  await parentRow.press("ArrowRight");
  const childRow = tree.locator(`[role="treeitem"][data-page-id="${child}"]`);
  await expect(childRow).toBeFocused();

  await page.locator(".sidebar-scroll").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  // The window moves on the next frames.
  await page.waitForTimeout(500);
  await expect(childRow).toBeFocused();
  await expect(tree.locator('[role="treeitem"][tabindex="0"]')).toHaveCount(1);
});

test("End reaches the last row of a large last branch", async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now()}`;
  const f = await setup(page, tag);
  await f.createMany(titles(`Seite ${tag}`, 205));
  const last = await f.create(`Ende ${tag}`);
  await f.createMany(titles(`Blatt ${tag}`, 205), last);
  const tree = await openTree(page, info.project.name === "mobile", f.spaceId);
  // While filtering every branch with a match is unfolded and "Add
  // sub-space" is hidden: the last row of the tree is the last leaf.
  await (await showPagesFilter(page)).fill(tag);
  const scroller = page.locator(".sidebar-scroll");
  await expect(async () => {
    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(tree.locator(`[role="treeitem"][data-page-id="${last}"]`)).toHaveAttribute("aria-expanded", "true", { timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await expect(tree.locator("[data-virtual-level] [data-virtual-level]")).toHaveCount(1);
  const offset = await scroller.evaluate((el) =>
    new Promise<number>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(el.scrollTop)))),
  );
  expect(offset).toBeGreaterThan(0);
  await scroller.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(tree.locator('[role="treeitem"][aria-posinset="1"][aria-level="1"]')).toBeVisible();
  const firstRow = tree.locator('[role="treeitem"]').first();
  await firstRow.focus();
  await firstRow.press("End");
  const focused = tree.locator('[role="treeitem"]:focus');
  await expect(focused).toHaveAttribute("aria-level", "2");
  await expect(focused).toHaveAttribute("aria-posinset", "205");
  await expect(focused).toHaveAttribute("aria-setsize", "205");
});

test("rows of a large level count the sub-space after them", async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now()}`;
  const f = await setup(page, tag);
  const first = await f.create(`Anfang ${tag}`);
  await f.createMany(titles(`Seite ${tag}`, 199));
  await f.createSpace(`Unterbereich ${tag}`, f.spaceId);
  const tree = await openTree(page, info.project.name === "mobile", f.spaceId);
  const firstRow = tree.locator(`[role="treeitem"][data-page-id="${first}"]`);
  await expect(firstRow).toHaveAttribute("aria-posinset", "1");
  await expect(firstRow).toHaveAttribute("aria-setsize", "201");
  const subspace = tree.locator(".subspace-row");
  await expect(subspace).toHaveAttribute("aria-posinset", "201");
  await expect(subspace).toHaveAttribute("aria-setsize", "201");
});

test("ArrowUp past an unfolded large branch reaches the previous sibling, not that branch's last rendered row", async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now()}`;
  const f = await setup(page, tag);
  const first = await f.create(`Anfang ${tag}`);
  await f.createMany(titles(`Blatt ${tag}`, 205), first);
  await f.createMany(titles(`Seite ${tag}`, 205));
  // The first page is open: it stays rendered with its unfolded branch.
  const tree = await openTree(page, info.project.name === "mobile", f.spaceId, 1, `page=${first}`);
  const scroller = page.locator(".sidebar-scroll");

  const parentRow = tree.locator(`[role="treeitem"][data-page-id="${first}"]`);
  await parentRow.focus();
  await parentRow.press("ArrowRight");
  await expect(parentRow).toHaveAttribute("aria-expanded", "true");
  await expect(tree.locator("[data-virtual-level]")).toHaveCount(2);

  // The 151st top-level row: scrolled to (less than a window at a time) and
  // focused. The window can follow later than the next frames: past the row,
  // the way goes back up.
  const row = tree.locator('[role="treeitem"][aria-level="1"][aria-posinset="151"]');
  for (let step = 0; step < 200 && !(await row.count()); step++) {
    const past = await tree
      .locator('[role="treeitem"][aria-level="1"]')
      .evaluateAll((rows) => rows.map((el) => Number(el.getAttribute("aria-posinset"))).filter((at) => at > 1).some((at) => at > 151));
    await scroller.evaluate(
      (el, by) =>
        new Promise((done) => {
          el.scrollTop += by;
          requestAnimationFrame(() => requestAnimationFrame(done));
        }),
      past ? -400 : 400,
    );
  }
  await row.focus();
  await expect(row).toBeFocused();

  // On to the end: the open first page stays rendered with its unfolded
  // branch, then the focused row; top-level rows 2 to 150 not.
  await scroller.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(tree.locator('[role="treeitem"][aria-level="1"][aria-posinset="150"]')).toHaveCount(0);
  await expect
    .poll(() =>
      row.evaluate((el) => {
        const items = [...el.closest('[role="tree"]')!.querySelectorAll('[role="treeitem"]')];
        return items[items.indexOf(el) - 1]?.getAttribute("aria-level");
      }),
    )
    .toBe("2");
  await expect(row).toBeFocused();

  await row.press("ArrowUp");
  const focused = tree.locator('[role="treeitem"]:focus');
  await expect(focused).toHaveAttribute("aria-level", "1");
  await expect(focused).toHaveAttribute("aria-posinset", "150");
});

test("records of a database count as siblings of its large level of sub-pages", async ({ page }, info) => {
  const tag = `${info.project.name}${Date.now()}`;
  const f = await setup(page, tag);
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const db = await f.command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: f.spaceId, title: `Datenbank ${tag}`, kind: "database", databaseKind: "empty" });
  const record = await f.command({ action: "row.create", pageId: db.id, cells: { title: `Eintrag ${tag}` } });
  // A sub-page below the record shows the record in the tree.
  await f.command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: f.spaceId, parentId: db.id, parentRowId: record.id, title: `Notiz ${tag}` });
  await f.createMany(titles(`Seite ${tag}`, 200), db.id);
  const tree = await openTree(page, info.project.name === "mobile", f.spaceId, 0);

  const dbRow = tree.locator(`[role="treeitem"][data-page-id="${db.id}"]`);
  await dbRow.focus();
  await dbRow.press("ArrowRight");
  await expect(dbRow).toHaveAttribute("aria-expanded", "true");
  await expect(tree.locator("[data-virtual-level]")).toHaveCount(1);
  const recordRow = tree.locator(`[data-record-tree="record:${db.id}:${record.id}"]`);
  await expect(recordRow).toHaveAttribute("aria-posinset", "1");
  await expect(recordRow).toHaveAttribute("aria-setsize", "201");
  const firstPage = tree.locator('[data-virtual-level] [role="treeitem"][aria-level="2"]').first();
  await expect(firstPage).toHaveAttribute("aria-posinset", "2");
  await expect(firstPage).toHaveAttribute("aria-setsize", "201");
});
