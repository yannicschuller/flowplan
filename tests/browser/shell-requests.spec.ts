import { test, expect, type Page } from "@playwright/test";

// What the workspace asks the server for, and when: a new page opens before
// the workspace has been loaded again, a change loads the workspace and the
// open page together, a page one has left stops loading, a page opened again
// comes without the text the tab has, a tap asks for its page once, and a
// reload brings only the pages that changed. Requests are held back here, so
// nothing depends on speed.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
// Requests the service worker answers bypass page.route.
test.use({ serviceWorkers: "block" });

async function setup(page: Page) {
  await page.request.post("/api/auth/demo", { headers: { origin } });
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as { id: string };
  };
  await command({ action: "profile.onboarded" });
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const create = async (title: string, kind = "document") =>
    (await command({ action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind, title })).id;
  return { boot, command, create };
}
// The workspace counts its renders in the specs' build: it answers clicks.
const ready = (page: Page) =>
  expect.poll(() => page.evaluate(() => (window as unknown as { __flowplanWorkspaceRenders?: number }).__flowplanWorkspaceRenders ?? -1), { timeout: 20_000 }).toBeGreaterThan(0);
const gets = (page: Page, path: RegExp) => {
  const list: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (request.method() === "GET" && path.test(url.pathname)) list.push(url.pathname + url.search);
  });
  return list;
};
// Holds the workspace's reloads back until released.
async function holdBootstrap(page: Page) {
  let release!: () => void;
  const held = new Promise<void>((done) => (release = done));
  let asked = 0;
  await page.route("**/api/bootstrap*", async (route) => {
    asked++;
    await held;
    await route.continue().catch(() => {});
  });
  return { release, asked: () => asked };
}

test("a new page opens before the workspace has been loaded again", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same flow on phones; the tree is in the drawer there.");
  await setup(page);
  await page.goto("/#home");
  await ready(page);
  const boot = await holdBootstrap(page);
  await page.getByRole("button", { name: /Neue Seite/ }).first().click();
  const dialog = page.getByRole("dialog", { name: "Neue Seite", exact: true });
  const title = `Sofort offen ${info.workerIndex}-${Date.now()}`;
  await dialog.getByRole("textbox", { name: "Name" }).fill(title);
  await dialog.getByRole("button", { name: "Seite erstellen" }).click();
  await expect(dialog).toBeHidden({ timeout: 15_000 });
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 20_000 });
  // Its row is in the tree already.
  await expect(page.locator("aside.sidebar").getByRole("treeitem", { name: title })).toBeVisible();
  // The workspace follows, and keeps the page open.
  await expect.poll(boot.asked).toBeGreaterThan(0);
  boot.release();
  await page.unroute("**/api/bootstrap*");
  await page.waitForTimeout(1000);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible();
  await expect(page.locator("aside.sidebar").getByRole("treeitem", { name: title })).toHaveCount(1);
});

test("the workspace and the open page are loaded together after a change", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same requests on phones.");
  const { create } = await setup(page);
  const id = await create("Gemeinsam geladen");
  await page.goto(`/#page=${id}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 20_000 });
  const boot = await holdBootstrap(page);
  const loads = gets(page, new RegExp(`^/api/pages/${id}$`));
  // A part of the page changed the tree: a whole reload.
  await page.evaluate(() => window.dispatchEvent(new Event("flowplan:pages-changed")));
  await expect.poll(boot.asked).toBeGreaterThan(0);
  await expect.poll(() => loads.filter((url) => url.includes("rows=window")).length, { timeout: 5000 }).toBeGreaterThan(0);
  boot.release();
});

test("a page one has left stops loading", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same requests on phones; the tree is in the drawer there.");
  const { create } = await setup(page);
  const [slow, wanted] = [await create("Lädt lange"), await create("Gewollt")];
  await page.goto("/#home");
  await ready(page);
  const ended: string[] = [];
  page.on("requestfailed", (request) => ended.push(new URL(request.url()).pathname));
  let asked = 0;
  await page.route(`**/api/pages/${slow}?**`, async () => {
    // Never answered.
    asked++;
  });
  await page.evaluate((id) => (location.hash = `page=${id}`), slow);
  await expect.poll(() => asked).toBe(1);
  await page.evaluate((id) => (location.hash = `page=${id}`), wanted);
  await expect.poll(() => ended).toContain(`/api/pages/${slow}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 20_000 });
  // Left for a screen as well, and nothing is said about it.
  await page.evaluate((id) => (location.hash = `page=${id}`), slow);
  await expect.poll(() => asked).toBe(2);
  await page.evaluate(() => (location.hash = "tasks"));
  await expect.poll(() => ended.filter((path) => path === `/api/pages/${slow}`).length).toBe(2);
  await expect(page.locator(".toast")).toHaveCount(0);
});

test("a document opened again comes without the text the tab has", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same requests on phones.");
  const { command, create } = await setup(page);
  const [long, other] = [await create("Lang"), await create("Dazwischen")];
  const open = async (id: string) => {
    await page.evaluate((to) => (location.hash = `page=${to}`), id);
    await expect(page.locator(`.ProseMirror`).first()).toBeVisible({ timeout: 20_000 });
  };
  await page.goto(`/#page=${long}`);
  const text = page.getByLabel("Dokumentinhalt", { exact: true });
  await expect(text).toBeVisible({ timeout: 20_000 });
  const answers: { url: string; body: { html?: string; textTag?: string } }[] = [];
  page.on("response", async (response) => {
    const url = new URL(response.url());
    if (url.pathname === `/api/pages/${long}` && response.status() === 200) answers.push({ url: url.search, body: await response.json().catch(() => ({})) });
  });
  await open(other);
  await open(long);
  await expect.poll(() => answers.length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(answers[0].url).toContain("textSince=");
  expect(answers[0].body.textTag).toBeTruthy();
  expect(answers[0].body.html).toBeUndefined();
  await expect(text).toBeVisible();
  // Renamed meanwhile: what is around the text is new, the editor stays.
  await open(other);
  await command({ action: "page.update", pageId: long, patch: { title: "Lang und neu" } });
  await open(long);
  await expect(page.locator("textarea.page-title")).toHaveValue("Lang und neu", { timeout: 15_000 });
  await expect(text).toBeVisible();
});

test("a tap asks for its page once, a finger that scrolls asks for none", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "A finger.");
  const { create } = await setup(page);
  const id = await create("Angetippt");
  await page.goto("/#home");
  await ready(page);
  const loads = gets(page, new RegExp(`^/api/pages/${id}$`));
  // The listener is on the document: a link to the page is enough.
  await page.evaluate((pageId) => {
    const link = document.createElement("a");
    link.href = `#page=${pageId}`;
    link.textContent = "Zur Seite";
    link.id = "to-page";
    link.style.cssText = "position:fixed;top:120px;left:20px;z-index:99999;padding:20px;background:#fff";
    document.body.append(link);
  }, id);
  const link = page.locator("#to-page");
  await link.dispatchEvent("touchstart");
  await link.dispatchEvent("touchend");
  await page.waitForTimeout(400);
  expect(loads).toEqual([]);
  await link.tap();
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: 20_000 });
  expect(loads.filter((url) => url.includes("rows=window")).length).toBe(1);
});

test("a reload of the workspace brings only the pages that changed", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "The same requests on phones; the tree is in the drawer there.");
  const { command, create } = await setup(page);
  const at = Date.now();
  const [first, second] = [await create(`Bleibt ${at}`), await create(`Heißt bald anders ${at}`)];
  await page.goto("/#home");
  await ready(page);
  const tree = page.locator("aside.sidebar");
  await expect(tree.getByRole("treeitem", { name: `Heißt bald anders ${at}` })).toBeVisible();
  type Answer = { pages?: unknown[]; pagesSlim?: unknown; pagesDelta?: { changed: (string | { id: string; deleted_at?: string | null })[]; removed: string[] } };
  const answers: Answer[] = [];
  page.on("response", async (response) => {
    const url = new URL(response.url());
    if (url.pathname === "/api/bootstrap" && url.searchParams.get("pages") === "slim" && response.status() === 200) answers.push(await response.json().catch(() => ({})));
  });
  const changed = () => page.evaluate(() => window.dispatchEvent(new Event("flowplan:pages-changed")));
  await command({ action: "page.update", pageId: second, patch: { title: `Heißt anders ${at}` } });
  await changed();
  await expect(tree.getByRole("treeitem", { name: `Heißt anders ${at}` })).toBeVisible({ timeout: 15_000 });
  await expect(tree.getByRole("treeitem", { name: `Bleibt ${at}` })).toBeVisible();
  await expect.poll(() => answers.some((a) => a.pagesDelta?.changed.some((p) => typeof p !== "string" && p.id === second))).toBe(true);
  await command({ action: "page.delete", pageId: first });
  await changed();
  await expect(tree.getByRole("treeitem", { name: `Bleibt ${at}` })).toHaveCount(0, { timeout: 15_000 });
  await expect(tree.getByRole("treeitem", { name: `Heißt anders ${at}` })).toBeVisible();
  // In the trash it is still a page of the workspace.
  await expect.poll(() => answers.some((a) => a.pagesDelta?.changed.some((p) => typeof p !== "string" && p.id === first && !!p.deleted_at))).toBe(true);
  expect(answers.every((a) => !a.pages)).toBe(true);
});
