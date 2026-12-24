import { test, expect, type Locator, type Page } from "@playwright/test";
import { join } from "node:path";
import { createdResult } from "../helpers/created-result";
import { bootstrapId } from "../helpers/bootstrap-result";

// #652: the split view's right frame (modules/app-shell/ui/split-pane.tsx) frames a
// page as the main frame does (modules/documents/ui/page-chrome.tsx) – the title in
// the same size and weight, the tags and properties, the related pages,
// the sub-pages with "Unterseite hinzufügen" – for a database and for a
// document, also when the same page is open in both frames. Both frames
// lay the page out at the same heights below their tab strips (the right
// one also offers "Cover hinzufügen", whose row takes room with the icon
// beside the title), and the right frame keeps showing the kept copy when
// the server cannot be reached, as the main frame does.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const shots = process.env.SPLIT_SHOTS;

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  // A word of letters: pages are related by the words of their titles, and a
  // number alone does not make them so (modules/documents/title-words.ts).
  const stamp = [...`${Date.now()}`].map((digit) => "abcdefghij"[Number(digit)]).join("");
  const spaceId = bootstrapId(boot.spaces[0]);
  const tag = await command({ action: "tag.save", name: `Geteilt-${stamp}`, spaceId });
  const create = async (title: string, kind: string, extra: { databaseKind?: string; parentId?: string } = {}) =>
    createdResult(await command({ action: "page.create", spaceId, title, kind, ...extra })).id;
  const db = await create(`Projekte ${stamp}`, "database", { databaseKind: "empty" });
  const doc = await create(`Notiz ${stamp}`, "document");
  const related = await create(`Verwandt ${stamp}`, "document");
  for (const id of [db, doc, related]) await command({ action: "page.properties", pageId: id, addTags: [tag.id] });
  await create(`Unterseite DB ${stamp}`, "document", { parentId: db });
  await create(`Unterseite Notiz ${stamp}`, "document", { parentId: doc });
  return { stamp, tag: `Geteilt-${stamp}`, db, doc };
}

const frames = (page: Page) => [page.locator(".split-primary article.page-content"), page.locator(".split-pane article.page-content")] as const;

async function style(locator: Locator, properties: string[]) {
  return locator.evaluate((el, names) => {
    const css = getComputedStyle(el);
    return Object.fromEntries(names.map((name) => [name, css.getPropertyValue(name)]));
  }, properties);
}

async function sameChrome(page: Page, title: string, tag: string, sub: string, related: string) {
  for (const frame of frames(page)) {
    await expect(frame.locator("textarea.page-title")).toHaveValue(title, { timeout: 30_000 });
    await expect(frame.locator(".document-header .large-page-icon")).toBeVisible();
    // Tags and properties: the tag and "+ Eigenschaft".
    await expect(frame.locator(".page-properties .page-tag-name", { hasText: tag })).toBeVisible({ timeout: 30_000 });
    await expect(frame.getByRole("region", { name: "Tags und Eigenschaften" })).toBeVisible();
    // Related pages (a word of the title) and the sub-pages.
    await expect(frame.locator(".related-pages")).toContainText(related, { timeout: 30_000 });
    await expect(frame.locator(".subpages")).toContainText(sub);
    await expect(frame.locator(".subpages").getByRole("button", { name: "Unterseite hinzufügen" })).toBeVisible();
  }
  const [main, side] = frames(page);
  const titleStyle = ["font-size", "font-weight", "font-family", "line-height"];
  expect(await style(side.locator("textarea.page-title"), titleStyle)).toEqual(await style(main.locator("textarea.page-title"), titleStyle));
  const boxStyle = ["max-width", "padding-top", "padding-right", "padding-left"];
  expect(await style(side, boxStyle)).toEqual(await style(main, boxStyle));
  expect(await side.getAttribute("class")).toBe(await main.getAttribute("class"));
}

test("the same database in both frames looks the same (#652)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The split view is for wide screens.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1600, height: 900 });
  const { stamp, tag, db } = await setup(page);
  await page.goto(`/?split=${db}#page=${db}`);
  await sameChrome(page, `Projekte ${stamp}`, tag, `Unterseite DB ${stamp}`, `Verwandt ${stamp}`);
  for (const frame of frames(page)) {
    await expect(frame.locator(".database-tabs")).toBeVisible();
    await expect(frame.locator(".database-toolbar")).toBeVisible();
  }
  if (shots) await page.screenshot({ path: join(shots, "652-split.png") });

  // A record added on the left shows on the right at once (not only with
  // the right frame's 10 s refresh).
  const [main, side] = frames(page);
  await expect(side.locator("tr[data-row-id]")).toHaveCount(0);
  await main.getByRole("button", { name: "Neue Zeile", exact: true }).click();
  await expect(main.locator("tr[data-row-id]")).toHaveCount(1, { timeout: 15_000 });
  await page.keyboard.press("Escape");
  await expect(side.locator("tr[data-row-id]")).toHaveCount(1, { timeout: 5_000 });

  // A sub-page opens in the frame it was clicked in.
  await side.locator(".subpages").getByRole("button", { name: `Unterseite DB ${stamp}` }).click();
  await expect(side.locator("textarea.page-title")).toHaveValue(`Unterseite DB ${stamp}`, { timeout: 30_000 });
  await expect(main.locator("textarea.page-title")).toHaveValue(`Projekte ${stamp}`);
  expect(errors).toEqual([]);
});

test("the same document in both frames looks the same and syncs (#652)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The split view is for wide screens.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1600, height: 900 });
  const { stamp, tag, doc } = await setup(page);
  await page.goto(`/?split=${doc}#page=${doc}`);
  await sameChrome(page, `Notiz ${stamp}`, tag, `Unterseite Notiz ${stamp}`, `Verwandt ${stamp}`);
  const [mainDoc, sideDoc] = frames(page);
  await sideDoc.getByLabel("Dokumentinhalt", { exact: true }).click();
  await page.keyboard.type(`Rechts ${stamp}`);
  await expect(mainDoc.getByLabel("Dokumentinhalt", { exact: true })).toContainText(`Rechts ${stamp}`, { timeout: 30_000 });
  if (shots) await page.screenshot({ path: join(shots, "652-split-document.png") });

  // A new title in the right frame reaches the main frame and the tree.
  const sideTitle = sideDoc.locator("textarea.page-title");
  await sideTitle.fill(`Notiz neu ${stamp}`);
  await sideTitle.press("Tab");
  await expect(page.locator(`.page-nav[data-page-id="${doc}"] .page-nav-title`).first()).toHaveText(`Notiz neu ${stamp}`, { timeout: 30_000 });
  expect(errors).toEqual([]);
});

// A database with a table view and one record.
async function databaseWithRecord(page: Page, title: string, record: string) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const command = async <Input extends { action: string }>(data: Input) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data: { workspaceId: boot.workspace.id, ...data } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const spaceId = bootstrapId(boot.spaces[0]);
  const db = createdResult(await command({ action: "page.create", spaceId, title, kind: "database", databaseKind: "empty" })).id;
  const first = await (await page.request.get(`/api/pages/${db}`)).json();
  await command({
    action: "database.update",
    pageId: db,
    version: first.database.version,
    fields: [{ id: "title", name: "Name", type: "text" }],
    views: [
      { id: "table", name: "Tabelle", type: "table", filters: [], sorts: [] },
      { id: "gallery", name: "Galerie", type: "gallery", filters: [], sorts: [], gallery: { cover: "none", fit: "cover", size: "medium" } },
    ],
  });
  await command({ action: "row.create", pageId: db, cells: { title: record } });
  await command({ action: "page.create", spaceId, title: `${title} Unterseite`, kind: "document", parentId: db });
  return { db, command };
}

// Where a part of each frame's page sits below that frame's tab strip.
async function offsets(page: Page, selector: string) {
  const below = async (frame: string) => {
    const strip = await page.locator(`${frame} .frame-tab-list`).boundingBox();
    const part = await page.locator(`${frame} article.page-content ${selector}`).first().boundingBox();
    expect(strip && part, `${frame} ${selector}`).toBeTruthy();
    return part!.y - strip!.y;
  };
  return [await below(".split-primary"), await below(".split-pane")];
}

for (const place of ["above", "inline"] as const) {
  test(`both frames lay a database out at the same heights, icon ${place} (#652)`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop", "The split view is for wide screens.");
    await page.setViewportSize({ width: 1440, height: 900 });
    const stamp = `${Date.now()}`;
    const { db, command } = await databaseWithRecord(page, `Inventaire ${stamp}`, `Karte ${stamp}`);
    // "Neben dem Titel" (#214): "Cover hinzufügen" takes a row of its own
    // above the title – in the right frame too.
    await command({ action: "profile.pageIcon", pageIcon: place });
    try {
      await page.goto(`/?split=${db}#page=${db}`);
      for (const frame of frames(page)) {
        await expect(frame.locator("textarea.page-title")).toHaveValue(`Inventaire ${stamp}`, { timeout: 30_000 });
        await expect(frame.locator("tr[data-row-id]", { hasText: `Karte ${stamp}` })).toBeVisible({ timeout: 30_000 });
      }
      const [main, side] = frames(page);
      await expect(side.locator(".document-header .add-cover")).toHaveCount(await main.locator(".document-header .add-cover").count());
      for (const part of ["textarea.page-title", ".database-tabs", ".database-toolbar"]) {
        const [left, right] = await offsets(page, part);
        expect(Math.abs(left - right), `${part}: ${left} vs ${right}`).toBeLessThanOrEqual(1);
      }
      if (shots) await page.screenshot({ path: join(shots, `s652-online-${place}.png`) });
    } finally {
      await command({ action: "profile.pageIcon", pageIcon: "above" });
    }
  });
}

test("the right frame shows the kept copy while the server cannot be reached (#652)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The split view is for wide screens.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1440, height: 900 });
  const stamp = `${Date.now()}`;
  const { db } = await databaseWithRecord(page, `Inventaire ${stamp}`, `Karte ${stamp}`);
  await page.goto(`/?split=${db}#page=${db}`);
  const [main, side] = frames(page);
  for (const frame of [main, side]) await expect(frame.locator("tr[data-row-id]", { hasText: `Karte ${stamp}` })).toBeVisible({ timeout: 30_000 });
  const unavailable = page.getByText("Seite nicht verfügbar.");

  // The server restarts: the proxy in front of it answers 502 with its own
  // page. The right frame's refresh (every 10 s) fails – its page stays.
  let refused = 0;
  await page.route(/\/api\/pages\//, (route) => {
    refused++;
    return route.fulfill({ status: 502, contentType: "text/html", body: "<html><body>502 Bad Gateway</body></html>" });
  });
  await expect.poll(() => refused, { timeout: 20_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1000);
  await expect(unavailable).toHaveCount(0);
  for (const frame of [main, side]) await expect(frame.locator("tr[data-row-id]", { hasText: `Karte ${stamp}` })).toBeVisible();

  // No network for pages at all, and the app opened again: both frames
  // open the database from the kept copy.
  await page.unroute(/\/api\/pages\//);
  await page.route(/\/api\/pages\//, (route) => route.abort("internetdisconnected"));
  await page.reload();
  for (const frame of [main, side]) {
    await expect(frame.locator("textarea.page-title")).toHaveValue(`Inventaire ${stamp}`, { timeout: 30_000 });
    await expect(frame.locator("tr[data-row-id]", { hasText: `Karte ${stamp}` })).toBeVisible({ timeout: 30_000 });
  }
  await expect(unavailable).toHaveCount(0);
  if (shots) await page.screenshot({ path: join(shots, "s652-offline.png") });

  // A page never opened has no copy: the same message as the main frame.
  await side.locator(".subpages").getByRole("button", { name: `Inventaire ${stamp} Unterseite` }).click();
  await expect(page.locator(".split-pane").getByText("Seite nicht verfügbar.")).toBeVisible({ timeout: 30_000 });
  if (shots) await page.screenshot({ path: join(shots, "s652-offline-not-kept.png") });
  expect(errors).toEqual([]);
});
