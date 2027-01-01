// A change in a database that shows somewhere else – embedded in a text, on
// a dashboard, in the frame beside the page – is on screen before the server
// has answered, and goes back when the server refuses it
// (components/use-instant-changes.ts).
import { test, expect, type Locator, type Page } from "@playwright/test";

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

async function setup(page: Page, name: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  await command({ action: "profile.onboarded" });
  const create = async (kind: string, title: string) => (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind, title })).id as string;
  const read = async (id: string) => (await page.request.get(`/api/pages/${id}`)).json();
  const db = await create("database", `Liste ${name}`);
  const views = [{ id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] }];
  await command({
    action: "database.update",
    pageId: db,
    version: (await read(db)).database.version,
    fields: [
      { id: "title", name: "Name", type: "text" },
      { id: "done", name: "Erledigt", type: "checkbox" },
    ],
    views,
  });
  for (const title of ["Alpha", "Beta"]) await command({ action: "row.create", pageId: db, cells: { title, done: false } });
  const done = async () => Object.fromEntries(((await read(db)).rows as { cells: Record<string, unknown> }[]).map((r) => [r.cells.title, r.cells.done === true]));
  return { command, create, read, db, views, done };
}

// Ticks both boxes while the server's answers are held back: both show at
// once and stay when the answers come. A refused one goes back.
async function instant(page: Page, view: Locator, done: () => Promise<Record<string, boolean>>) {
  const box = (title: string) => view.getByRole("checkbox", { name: `Erledigt: ${title}` });
  await expect(box("Alpha")).toHaveAttribute("aria-checked", "false", { timeout: 30_000 });
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let refuse = false;
  await page.route("**/api/command", async (route) => {
    const body = route.request().postDataJSON() as { action?: string; mutation?: { action?: string } };
    if ((body.mutation?.action ?? body.action) !== "row.update") return route.continue();
    if (refuse) return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Nicht erlaubt." }) });
    await held;
    await route.continue().catch(() => {});
  });
  await box("Alpha").click();
  await expect(box("Alpha")).toHaveAttribute("aria-checked", "true", { timeout: 1_000 });
  await box("Beta").click();
  await expect(box("Beta")).toHaveAttribute("aria-checked", "true", { timeout: 1_000 });
  expect(await done()).toEqual({ Alpha: false, Beta: false });
  // From here on neither box may show the old value again.
  await view.evaluate((root) => {
    (window as unknown as { __unticked: number }).__unticked = 0;
    new MutationObserver(() => {
      if ([...root.querySelectorAll('[role="checkbox"][aria-label^="Erledigt: "]')].some((el) => el.getAttribute("aria-checked") !== "true")) (window as unknown as { __unticked: number }).__unticked++;
    }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-checked"] });
  });
  release();
  await expect.poll(done, { timeout: 15_000 }).toEqual({ Alpha: true, Beta: true });
  await page.waitForTimeout(3_000);
  expect(await page.evaluate(() => (window as unknown as { __unticked: number }).__unticked)).toBe(0);
  refuse = true;
  await box("Alpha").click();
  await expect(box("Alpha")).toHaveAttribute("aria-checked", "true", { timeout: 10_000 });
  expect(await done()).toEqual({ Alpha: true, Beta: true });
  await page.unroute("**/api/command");
}

test("embedded in a document", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same code on phones, where a table shows as cards.");
  test.setTimeout(90_000);
  const f = await setup(page, `Text ${Date.now()}`);
  const host = await f.create("document", "Übersicht");
  const { htmlState, escaped } = await import("../../lib/document-server");
  await f.command({
    action: "document.sync",
    pageId: host,
    generation: (await f.read(host)).generation,
    update: Buffer.from(
      htmlState(`<p>Oben</p><div data-linked-database="${crypto.randomUUID()}" data-linked-source="${f.db}" data-linked-version="1" data-linked-views="${escaped(JSON.stringify(f.views))}">x</div><p>Unten</p>`),
    ).toString("base64"),
  });
  await page.goto(`/#page=${host}`);
  await instant(page, page.locator(".linked-database"), f.done);
});

test("on a dashboard, where two views of one database load it once", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same code on phones, where a table shows as cards.");
  test.setTimeout(90_000);
  const f = await setup(page, `Tafel ${Date.now()}`);
  const board = await f.create("dashboard", "Tafel");
  const tile = (title: string) => ({ id: crypto.randomUUID(), type: "view", title, size: "full", source: f.db, view: "table", interactive: true });
  await f.command({ action: "dashboard.save", pageId: board, tiles: [tile("Oben"), tile("Unten")] });
  const loads: string[] = [];
  page.on("request", (r) => {
    const url = new URL(r.url());
    if (url.pathname === `/api/pages/${f.db}` && r.method() === "GET") loads.push(url.search);
  });
  await page.goto(`/#page=${board}`);
  const tiles = page.locator(".dashboard-view-embed");
  await expect(tiles.nth(1).getByRole("checkbox", { name: "Erledigt: Beta" })).toBeVisible({ timeout: 30_000 });
  // All of it once; what follows asks only for what changed.
  expect(loads.filter((search) => !search.includes("rowsSince")), loads.join(" ")).toHaveLength(1);
  await instant(page, tiles.first(), f.done);
  await expect(tiles.nth(1).getByRole("checkbox", { name: "Erledigt: Alpha" })).toHaveAttribute("aria-checked", "true", { timeout: 15_000 });
});

test("in the frame beside the page", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The split view is for wide screens.");
  test.setTimeout(90_000);
  const f = await setup(page, `Daneben ${Date.now()}`);
  const text = await f.create("document", "Notizen");
  await page.goto(`/?split=${f.db}#page=${text}`);
  await instant(page, page.locator(".split-pane"), f.done);
});
