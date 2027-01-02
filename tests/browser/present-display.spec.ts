import { createHash, randomBytes, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import * as Y from "yjs";
import { fakeDisplay } from "../../scripts/gallery/present-display";
import { touchDrag } from "./engines";
import { menuLevel } from "./page-top-bar";

// "Show on a display" (#1479) on desktop and phone: from the page menu to a
// display nobody stands in front of (it speaks the display's API), the
// remote with steps, pointer and zoom, notes only there, a step taken on the
// display, taking over after a question, and the end. One's own presentation
// that runs already ends only after a question (#2099). An account of its own.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const database = () => {
  const dataDir = process.env.FLOWPLAN_DATA_DIR || "";
  if (!dataDir.startsWith("/tmp/")) throw new Error("This spec writes into the server's database: it needs a throwaway data directory under /tmp.");
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  return db;
};
const setDisplays = (on: boolean) => {
  const db = database();
  db.prepare("INSERT INTO instance_settings(key,value) VALUES('displays',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(on));
  db.close();
};
test.afterEach(() => {
  if (process.env.FLOWPLAN_DATA_DIR) setDisplays(false);
});

async function person(browser: Browser, name: string, phone: boolean, groups: string[] = []) {
  const db = database();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `present:${uid}`, name, `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(groups), Date.now() + 600_000);
  db.close();
  const context = await browser.newContext({
    locale: "en-GB",
    // The header of playwright.config.ts asks for German; only Chromium puts
    // the locale over it.
    extraHTTPHeaders: { "Accept-Language": "en-GB,en;q=0.9" },
    timezoneId: "Europe/Berlin",
    // Answers made up by the test (page.route): in Safari the service worker
    // asks itself, past them.
    serviceWorkers: "block",
    ...(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 800 } }),
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }, { name: "flowplan-app-promo", value: "1" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  return { uid, context };
}
const DECK =
  '<h1>Review</h1><p>Where we stand</p><aside data-callout="note"><p>Only for me</p></aside><h1>Numbers</h1><p>12 new customers</p><h1>Outlook</h1><p>Two hires</p>';

test("present a page on a display, control it, and hand it over", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(120_000);
  const phone = info.project.name === "mobile";
  setDisplays(true);
  const { context } = await person(browser, "Dana Presents", phone, ["flowplan-admins"]);
  const page = await context.newPage();
  await page.goto(`${origin}/#home`);
  await page.locator("aside.sidebar, .topbar").first().waitFor({ timeout: 30_000 });
  const boot = await (await context.request.get(`${origin}/api/bootstrap`)).json();
  const workspaceId = boot.workspace.id as string;
  const made = await context.request.post(`${origin}/api/command`, { headers: { origin }, data: { action: "page.create", workspaceId, spaceId: boot.spaces[0].id, title: "Review", kind: "document" } });
  const pageId = (await made.json()).id as string;
  const db = database();
  db.prepare("UPDATE documents SET html=?,state=NULL,generation=? WHERE page_id=?").run(DECK, randomUUID(), pageId);
  db.close();
  const display = await fakeDisplay(context.request, origin, workspaceId, `Alster ${randomBytes(3).toString("hex")}`);

  await page.goto(`${origin}/#page=${pageId}`);
  await page.reload();
  await page.getByRole("button", { name: "Page actions" }).first().click();
  await menuLevel(page, "More");
  // A list that cannot be loaded keeps the dialog, with another try.
  const list = /\/api\/displays\/present\?page=/;
  await page.route(list, (route) => route.fulfill({ status: 500, json: { error: "kaputt" } }));
  await page.getByRole("menuitem", { name: "Show on a display …" }).click();
  await expect(page.getByRole("dialog").locator(".load-failed")).toContainText("Something went wrong on the server.");
  await page.unroute(list);
  await page.getByRole("dialog").getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: display.name })).toBeVisible();
  // Pictures for the report of the run.
  await page.screenshot({ path: info.outputPath("choose.png") });
  await page.getByRole("dialog").getByRole("button", { name: display.name }).click();
  const current = page.locator(".present-remote-current");
  await expect(current.getByText("Where we stand")).toBeVisible();
  await expect(page.locator(".present-remote-notes")).toContainText("Only for me");
  // The app under the remote takes no focus: Tab stays in the remote.
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest(".app-shell"))).toBe(false);
  }
  const shown = (await display.get("state")).present;
  expect(shown).toMatchObject({ kind: "slides", title: "Review", by: "Dana Presents", count: 3, index: 0 });
  expect(JSON.stringify(await display.get(`present/${shown.id}/slides/0`))).not.toContain("Only for me");

  // The phone's code stands above the remote: a click reaches it.
  if (!phone) {
    await page.getByRole("button", { name: "Control with a phone" }).click();
    const code = page.getByRole("dialog", { name: "Control with a phone" });
    await code.getByRole("img", { name: "QR code of the remote" }).click();
    // The code's frame is not around the cross that closes it.
    await expect(code.getByRole("button", { name: "Close", exact: true }).locator("svg")).toHaveCSS("border-top-width", "0px");
    await code.getByRole("button", { name: "Close" }).click();
    await expect(code).toHaveCount(0);
  }
  // Left without ending: the app is free again, the presentation goes on, and
  // the bar, also after a reload, keeps it alive and leads back.
  const goOn = page.getByRole("button", { name: "Go on controlling" });
  await page.getByRole("button", { name: "Back to Flowplan" }).click();
  await expect(page.locator(".present-remote")).toHaveCount(0);
  expect(await page.evaluate(() => document.querySelector<HTMLElement>(".app-shell")?.inert)).toBe(false);
  await goOn.click();
  await expect(current.getByText("Where we stand")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(goOn).toBeVisible();
  const pinged = page.waitForRequest((r) => r.url().endsWith(`/api/displays/present/${shown.id}/alive`));
  await page.reload();
  await pinged;
  // While it cannot load it says so, with a way out.
  await expect(goOn).toBeVisible({ timeout: 30_000 });
  await page.route("**/api/displays/present/*/alive", (route) => route.fulfill({ status: 500, json: { error: "kaputt" } }));
  await goOn.click();
  await expect(page.locator(".present-remote .load-failed")).toContainText("Something went wrong on the server.");
  await page.getByRole("button", { name: "Back to Flowplan" }).click();
  await page.unroute("**/api/displays/present/*/alive");
  await goOn.click();
  await expect(current.getByText("Where we stand")).toBeVisible();
  expect((await display.get("state")).present.id).toBe(shown.id);
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(current.getByText("12 new customers")).toBeVisible();
  await expect.poll(async () => (await display.get("state")).present.index).toBe(1);
  if (!phone) {
    // The arrows turn the slides, also after a click on a button of the bar.
    const next = page.getByRole("button", { name: "Next", exact: true });
    await page.keyboard.press("ArrowRight");
    await expect(current.getByText("Two hires")).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(current.getByText("12 new customers")).toBeVisible();
    // Reached with Tab the bar is one stop, and they move between its buttons.
    await page.getByRole("button", { name: "Stop", exact: true }).focus();
    await page.keyboard.press("Tab");
    await expect(next).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(page.getByRole("button", { name: "Zoom in" })).toBeFocused();
    await expect(current.getByText("12 new customers")).toBeVisible();
    await page.keyboard.press("PageDown");
    await expect(current.getByText("Two hires")).toBeVisible();
    await page.keyboard.press("PageUp");
    await expect(current.getByText("12 new customers")).toBeVisible();
    // At the last slide the focus stays: the next Enter does not zoom.
    await page.keyboard.press("End");
    await page.keyboard.press("Enter");
    await expect(next).toBeDisabled();
    await page.keyboard.press("Enter");
    await expect(next).toBeFocused();
    await expect(page.getByRole("button", { name: "Zoom out" })).toBeDisabled();
    await page.keyboard.press("PageUp");
    await expect(current.getByText("12 new customers")).toBeVisible();
  }
  // The pointer goes out as part of a slide's place, zoom with it.
  const box = (await page.locator(".present-remote-current .present-remote-area").boundingBox())!;
  const pointed = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith(`/api/displays/present/${shown.id}`) && !!r.postDataJSON().pointer);
  const seen = async () => {
    const { pointer } = (await pointed).postDataJSON() as { pointer: { x: number; y: number } };
    expect(pointer.x).toBeGreaterThanOrEqual(0);
    expect(pointer.x).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath("remote.png") });
  };
  if (phone) await touchDrag(page, { x: box.x + box.width / 3, y: box.y + box.height / 2 }, { x: box.x + box.width / 4, y: box.y + box.height / 2 }, seen);
  else {
    await page.mouse.move(box.x + box.width / 4, box.y + box.height / 2, { steps: 3 });
    await seen();
  }
  const zoomed = page.waitForRequest((r) => r.method() === "POST" && r.url().endsWith(shown.id) && r.postDataJSON().zoom?.scale === 1.5);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await zoomed;
  // Somebody presses the display's own remote: this one follows.
  await page.waitForTimeout(1000);
  await display.post(`present/${shown.id}`, { index: 2 });
  await expect(current.getByText("Two hires")).toBeVisible();
  // The phone's address, on the same account.
  const second = await context.newPage();
  await second.goto(`${origin}/remote/${shown.id}`);
  await expect(second.locator(".present-remote-current").getByText("Two hires")).toBeVisible();
  await second.getByRole("button", { name: "Back", exact: true }).click();
  await expect(current.getByText("12 new customers")).toBeVisible();
  await second.close();

  // A colleague is asked before taking over; then this remote has ended.
  const other = await person(browser, "Eli Next", phone);
  const db2 = database();
  db2.prepare("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')").run(workspaceId, other.uid);
  db2.close();
  const theirs = await other.context.newPage();
  await theirs.goto(`${origin}/#page=${pageId}`);
  await theirs.getByRole("button", { name: "Page actions" }).first().click();
  await menuLevel(theirs, "More");
  await theirs.getByRole("menuitem", { name: "Show on a display …" }).click();
  await expect(theirs.getByRole("dialog")).toContainText("Dana Presents is presenting");
  await theirs.getByRole("dialog").getByRole("button", { name: display.name }).click();
  await expect(theirs.getByRole("alertdialog")).toContainText("Dana Presents is presenting on");
  await theirs.screenshot({ path: info.outputPath("take-over.png") });
  await theirs.getByRole("button", { name: "Take over" }).click();
  await expect(theirs.locator(".present-remote-current").getByText("Where we stand")).toBeVisible();
  await expect(page.getByText("Somebody else is presenting on the display now.")).toBeVisible({ timeout: 40_000 });
  expect((await display.get("state")).present.by).toBe("Eli Next");
  await theirs.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(theirs.locator(".present-remote")).toHaveCount(0);
  await expect.poll(async () => (await display.get("state")).present).toBeNull();
  await display.remove();
  await other.context.close();
  await context.close();
});

test("one's own presentation on another display ends only after a question, and then at once", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(150_000);
  setDisplays(true);
  const { context } = await person(browser, "Dana Twice", info.project.name === "mobile", ["flowplan-admins"]);
  const page = await context.newPage();
  await page.goto(`${origin}/#home`);
  await page.locator("aside.sidebar, .topbar").first().waitFor({ timeout: 30_000 });
  const boot = await (await context.request.get(`${origin}/api/bootstrap`)).json();
  const workspaceId = boot.workspace.id as string;
  const made = await context.request.post(`${origin}/api/command`, { headers: { origin }, data: { action: "page.create", workspaceId, spaceId: boot.spaces[0].id, title: "Review", kind: "document" } });
  const pageId = (await made.json()).id as string;
  const db = database();
  db.prepare("UPDATE documents SET html=?,state=NULL,generation=? WHERE page_id=?").run(DECK, randomUUID(), pageId);
  db.close();
  const tag = randomBytes(3).toString("hex");
  const first = await fakeDisplay(context.request, origin, workspaceId, `Foyer ${tag}`),
    second = await fakeDisplay(context.request, origin, workspaceId, `Kitchen ${tag}`);
  const shownOn = async (display: typeof first) => (await display.get("state")).present;
  const choose = async (tab: Page) => {
    await tab.getByRole("button", { name: "Page actions" }).first().click();
    await menuLevel(tab, "More");
    await tab.getByRole("menuitem", { name: "Show on a display …" }).click();
    await expect(tab.getByRole("dialog").getByRole("button", { name: second.name })).toBeVisible();
  };

  // Nothing runs yet: no question.
  await page.goto(`${origin}/#page=${pageId}`);
  await page.reload();
  await choose(page);
  await page.getByRole("dialog").getByRole("button", { name: first.name }).click();
  await expect(page.locator(".present-remote-current").getByText("Where we stand")).toBeVisible();

  // Another tab stands for another device: it does not know of the first one.
  const other = await context.newPage();
  await other.goto(`${origin}/#page=${pageId}`);
  await choose(other);
  await other.getByRole("dialog").getByRole("button", { name: second.name }).click();
  const question = other.getByRole("alertdialog");
  await expect(question).toContainText(`You are already presenting on “${first.name}”. End it and show this here?`);
  await other.screenshot({ path: info.outputPath("own-running.png") });
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);
  expect((await shownOn(first)).by).toBe("Dana Twice");
  expect(await shownOn(second)).toBeNull();

  await other.getByRole("dialog").getByRole("button", { name: second.name }).click();
  await question.getByRole("button", { name: "End it and show here" }).click();
  await expect(other.locator(".present-remote-where")).toContainText(second.name);
  // At once, not after two minutes; the first remote says so, as an end.
  expect(await shownOn(first)).toBeNull();
  expect((await shownOn(second)).by).toBe("Dana Twice");
  await expect(page.locator(".present-remote-ended")).toContainText("This presentation has ended because you started a new one.", { timeout: 40_000 });
  await expect(page.locator(".load-failed, .present-remote-offline")).toHaveCount(0);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator(".present-remote, .present-bar")).toHaveCount(0);

  // Stopped on one device, the other says so: nobody else is suspected (#2081).
  await page.goto(`${origin}/remote/${(await shownOn(second)).id}`);
  await expect(page.locator(".present-remote-where")).toContainText(second.name);
  await other.getByRole("button", { name: "Stop", exact: true }).click();
  await expect.poll(async () => await shownOn(second)).toBeNull();
  await expect(page.locator(".present-remote-ended")).toContainText("You ended this presentation on another device or in another window.", { timeout: 40_000 });
  await first.remove();
  await second.remove();
  await context.close();
});

test("a whiteboard on a display: its frames one after the other", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(120_000);
  setDisplays(true);
  const { context } = await person(browser, "Dana Draws", info.project.name === "mobile", ["flowplan-admins"]);
  const page = await context.newPage();
  await page.goto(`${origin}/#home`);
  await page.locator("aside.sidebar, .topbar").first().waitFor({ timeout: 30_000 });
  const boot = await (await context.request.get(`${origin}/api/bootstrap`)).json();
  const workspaceId = boot.workspace.id as string;
  const made = await context.request.post(`${origin}/api/command`, { headers: { origin }, data: { action: "page.create", workspaceId, spaceId: boot.spaces[0].id, title: "Map", kind: "whiteboard" } });
  const pageId = (await made.json()).id as string;
  const frame = (id: string, x: number, more: object) => ({ id, type: "frame", x, y: 0, w: 400, h: 300, text: id, ...more });
  const doc = new Y.Doc();
  for (const item of [
    frame("Second", 0, { slide: 2, notes: "Only for me" }),
    frame("First", 600, { slide: 1 }),
    frame("Hidden", 1200, { slide: 3, presentHidden: true }),
    { id: "note", type: "note", x: 650, y: 60, w: 160, h: 120, text: "Hello" },
  ])
    doc.getMap("items").set(item.id, new Y.Map(Object.entries(item)));
  const db = database();
  db.prepare("INSERT INTO whiteboards(page_id,state,generation) VALUES(?,?,?) ON CONFLICT(page_id) DO UPDATE SET state=excluded.state,generation=excluded.generation").run(pageId, Y.encodeStateAsUpdate(doc), randomUUID());
  db.close();
  const display = await fakeDisplay(context.request, origin, workspaceId, `Elbe ${randomBytes(3).toString("hex")}`);
  await page.goto(`${origin}/#page=${pageId}`);
  await page.reload();
  await page.getByRole("button", { name: "Page actions" }).first().click();
  await menuLevel(page, "More");
  await page.getByRole("menuitem", { name: "Show on a display …" }).click();
  await page.getByRole("dialog").getByRole("button", { name: display.name }).click();
  // A picture that really arrives, on the remote and on the display.
  const picture = page.locator(".present-remote-current img");
  const loaded = () => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 100);
  await expect(picture).toBeVisible();
  await expect.poll(loaded).toBe(true);
  const shown = (await display.get("state")).present;
  expect(shown).toMatchObject({ kind: "board", title: "Map", count: 2, index: 0 });
  const slide = await display.get(`present/${shown.id}/slides/0`);
  expect(slide).toMatchObject({ type: "picture" });
  expect(JSON.stringify(await display.get(`present/${shown.id}/slides/1`))).not.toContain("Only for me");
  const first = await picture.getAttribute("src");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await expect(picture).not.toHaveAttribute("src", first!);
  await expect.poll(loaded).toBe(true);
  await expect(page.locator(".present-remote-notes")).toContainText("Only for me");
  await expect(page.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
  await expect.poll(async () => (await display.get("state")).present.index).toBe(1);
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator(".present-remote")).toHaveCount(0);
  await expect.poll(async () => (await display.get("state")).present).toBeNull();
  await display.remove();
  await context.close();
});
