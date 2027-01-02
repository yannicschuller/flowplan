import { test, expect, type Page } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { ZipFile } from "yazl";

// A record opened from the start page or a Flowlet shows in the middle, over
// the page one is on (#2075, components/record-over-host.tsx): closing it or
// Back returns there. Where the database opens its records as a page, and on
// phones, it opens with its database as before.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";

// An account of its own (uploading Flowlets is not for the demo).
async function setup(page: Page) {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  try {
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,email_verified) VALUES(?,?,?,?,?,1)").run(uid, `record-over:${uid}`, "Ola Over", `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  } finally {
    db.close();
  }
  await page.context().addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const command = async (data: Record<string, unknown>) => {
    const response = await page.request.post("/api/command", { headers: { origin }, data });
    expect(response.ok(), `${data.action}: ${await response.text()}`).toBe(true);
    return response.json();
  };
  const workspaceId = (await command({ action: "workspace.create", name: `Over ${Date.now()}` })).id as string;
  const boot = await (await page.request.get(`/api/bootstrap?workspace=${workspaceId}`)).json();
  const spaceId = boot.spaces[0].id as string;
  const database = async (title: string, record: string, recordOpen?: string) => {
    const id = (await command({ action: "page.create", workspaceId, spaceId, title, kind: "database" })).id as string;
    const { database: made } = await (await page.request.get(`/api/pages/${id}`)).json();
    await command({
      action: "database.update",
      pageId: id,
      version: made.version,
      fields: [{ id: "title", name: "Title", type: "text" }, { id: "done", name: "Done", type: "checkbox" }, { id: "due", name: "Due", type: "date" }],
      views: [{ id: "all", name: "All", type: "table", filters: [], sorts: [], ...(recordOpen ? { recordOpen } : {}) }],
    });
    await command({ action: "row.create", pageId: id, cells: { title: record, done: false, due: "2026-03-12" } });
    return id;
  };
  return { command, workspaceId, spaceId, database };
}
// The example Flowlet, with a button per task that opens its record.
function openingFlowlet(): Promise<Buffer> {
  const dir = join(process.cwd(), "examples/flowlet-tasks");
  const zip = new ZipFile();
  const opener = `
flowlet.ready.then(function () { return flowlet.records.query("tasks", {}); }).then(function (answer) {
  var list = Array.isArray(answer) ? answer : answer.records;
  list.forEach(function (record) {
    var button = document.createElement("button");
    button.textContent = "Open " + record.values.title;
    button.onclick = function () { flowlet.openRecord("tasks", record.id); };
    document.body.append(button);
  });
});`;
  for (const file of readdirSync(dir)) zip.addBuffer(file === "app.js" ? Buffer.concat([readFileSync(join(dir, file)), Buffer.from(opener)]) : readFileSync(join(dir, file)), file);
  zip.end();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
}
const hash = (page: Page) => page.evaluate(() => location.hash);

test("a record from the start page shows over it, and closing or Back returns there", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(150_000);
  const phone = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { command, workspaceId, database } = await setup(page);
  const centre = await database("Trips", "Lisbon");
  const full = await database("Books", "Dune", "full");
  const widget = (id: string, pageId: string) => ({ id, kind: "database", size: "m", config: { pageId, viewId: "all" } });
  const appearance = { header: { type: "none", value: "", position: 50 }, density: "comfortable", background: "none", icon: "", width: "normal" };
  await command({ action: "home.save", workspaceId, layout: { version: 1, widgets: [widget("trips", centre), widget("books", full)], appearance } });
  await page.goto("/#home");
  const entry = (id: string, name: string) => page.locator(`[data-widget-id="${id}"]`).getByRole("button", { name: new RegExp(name) }).first();
  await expect(entry("trips", "Lisbon")).toBeVisible({ timeout: 30_000 });
  const home = await hash(page);

  await entry("trips", "Lisbon").click();
  const dialog = page.getByRole("dialog").filter({ has: page.getByRole("textbox", { name: "Title" }) }).or(page.locator(".record-dialog")).first();
  await expect(dialog).toBeVisible({ timeout: 30_000 });
  if (phone) {
    // As before: the record with its database behind it.
    await expect.poll(() => hash(page)).toContain(centre);
    expect(errors).toEqual([]);
    return;
  }
  expect(await hash(page)).toBe(home);
  await expect(page.locator(".home-screen")).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(page.locator(".record-dialog")).toHaveCount(0);
  expect(await hash(page)).toBe(home);
  await expect(entry("trips", "Lisbon")).toBeVisible();

  // Back closes it too.
  await entry("trips", "Lisbon").click();
  await expect(page.locator(".record-dialog")).toBeVisible();
  await page.goBack();
  await expect(page.locator(".record-dialog")).toHaveCount(0);
  expect(await hash(page)).toBe(home);

  // "Ganze Seite": the record's own page, as before.
  await entry("books", "Dune").click();
  await expect.poll(() => hash(page)).toContain(full);
  await expect(page.locator(".home-screen")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a record over the start page asks before a file on its way is lost, and its widget shows what was changed", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(info.project.name === "mobile", "phones open the database (test above)");
  test.setTimeout(150_000);
  const { command, workspaceId, database } = await setup(page);
  const trips = await database("Trips", "Lisbon");
  const appearance = { header: { type: "none", value: "", position: 50 }, density: "comfortable", background: "none", icon: "", width: "normal" };
  await command({ action: "home.save", workspaceId, layout: { version: 1, widgets: [{ id: "trips", kind: "database", size: "m", config: { pageId: trips, viewId: "all" } }], appearance } });
  await page.goto("/#home");
  const home = await hash(page);
  const widget = page.locator('[data-widget-id="trips"]');
  await widget.getByRole("button", { name: /Lisbon/ }).first().click({ timeout: 30_000 });
  const record = page.locator(".record-dialog");
  const title = record.getByRole("textbox", { name: "Titel des Eintrags" });
  await title.fill("Porto");
  const text = record.getByLabel("Dokumentinhalt", { exact: true });
  await text.click({ timeout: 30_000 });
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route("**/api/upload", async (route) => {
    await held;
    await route.abort().catch(() => {});
  });
  const asked = page.waitForRequest("**/api/upload");
  await text.evaluate((el) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(2048)], "video.bin", { type: "application/octet-stream" }));
    const { x, y } = el.getBoundingClientRect();
    el.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data, clientX: x + 20, clientY: y + 10 }));
  });
  await asked;
  const question = page.getByRole("alertdialog");
  for (const leave of [() => page.keyboard.press("Escape"), () => page.goBack()]) {
    await leave();
    await expect(question).toContainText("„video.bin“ wird noch hochgeladen");
    await question.getByRole("button", { name: "Hier bleiben" }).click();
    await expect(question).toBeHidden();
    await expect(text.locator(".upload-placeholder")).toHaveCount(1);
  }
  await page.goBack();
  await question.getByRole("button", { name: "Verlassen" }).click();
  await expect(record).toHaveCount(0);
  expect(await hash(page)).toBe(home);
  release();
  // At once, not with the next load of the start page.
  await expect(widget.getByRole("button", { name: /Porto/ }).first()).toBeVisible({ timeout: 10_000 });
});

test.describe("while the record still loads", () => {
  // Requests the service worker answers bypass page.route.
  test.use({ serviceWorkers: "block" });

  test("the waiting dialog stays until the record shows, and Escape closes it for good", async ({ page }, info) => {
    test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
    test.skip(info.project.name === "mobile", "phones open the database (test above)");
    test.setTimeout(150_000);
    const { command, workspaceId, database } = await setup(page);
    const trips = await database("Trips", "Lisbon");
    const appearance = { header: { type: "none", value: "", position: 50 }, density: "comfortable", background: "none", icon: "", width: "normal" };
    await command({ action: "home.save", workspaceId, layout: { version: 1, widgets: [{ id: "trips", kind: "database", size: "m", config: { pageId: trips, viewId: "all" } }], appearance } });
    // The record answers at once, the code of its dialog comes late: known by
    // a class name only components/database-view.tsx has.
    let asked = () => {},
      come = () => {};
    const late = new Promise<void>((done) => (asked = done)),
      code = new Promise<void>((done) => (come = done));
    let seen = 0,
      arrived = false;
    await page.route(/\/_next\/static\/chunks\/.*\.js/, async (route) => {
      const response = await route.fetch();
      const body = await response.text();
      const held = body.includes("occurrence-banner");
      if (held) {
        seen++;
        asked();
        await code;
      }
      await route.fulfill({ response, body });
      if (held) arrived = true;
    });
    await page.goto("/#home");
    const entry = page.locator('[data-widget-id="trips"]').getByRole("button", { name: /Lisbon/ }).first();
    await expect(entry).toBeVisible({ timeout: 30_000 });
    const home = await hash(page);
    const dialog = page.locator(".record-dialog");
    expect(seen, "the start page does not load it").toBe(0);
    const answer = page.waitForResponse((r) => new URL(r.url()).pathname === `/api/pages/${trips}`);
    await entry.click();
    await Promise.all([late, answer.then((r) => r.finished())]);
    // Something to close all the time, never a moment without a dialog.
    await page.waitForTimeout(500);
    await expect(dialog).toHaveCount(1);
    await expect(dialog.getByRole("link", { name: "In Datenbank öffnen" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    come();
    await expect.poll(() => arrived).toBe(true);
    await page.waitForTimeout(500);
    await expect(dialog).toHaveCount(0);
    expect(await hash(page)).toBe(home);
    // And it opens as usual.
    await entry.click();
    await expect(page.getByRole("dialog", { name: "Eintrag „Lisbon“" })).toBeVisible();
    // Other parts may still be on their way.
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
});

test("a Flowlet on the start page opens a record over it", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(info.project.name === "mobile", "phones open the database (test above)");
  test.setTimeout(150_000);
  const { command, workspaceId, database } = await setup(page);
  const tasks = await database("Launch", "Write the notes");
  const uploaded = await page.request.post("/api/flowlets", {
    headers: { origin },
    multipart: { workspaceId, file: { name: "flowlet-tasks.zip", mimeType: "application/zip", buffer: await openingFlowlet() } },
  });
  expect(uploaded.ok(), await uploaded.text()).toBe(true);
  const flowlet = (await uploaded.json()) as { id: string };
  const appearance = { header: { type: "none", value: "", position: 50 }, density: "comfortable", background: "none", icon: "", width: "normal" };
  const bindings = JSON.stringify({ tasks: { database: tasks, properties: { title: "title", done: "done", due: "due" } } });
  await command({ action: "home.save", workspaceId, layout: { version: 1, widgets: [{ id: "tasks", kind: "flowlet", size: "m", config: { pluginId: flowlet.id, blockType: "tasks", label: "Task list", bindings } }], appearance } });
  await page.goto("/#home");
  const widget = page.locator('[data-widget-id="tasks"]');
  await widget.getByRole("button", { name: "Erlauben" }).click({ timeout: 30_000 });
  const home = await hash(page);
  await page.frameLocator('[data-widget-id="tasks"] iframe.plugin-block-frame').getByRole("button", { name: "Open Write the notes" }).click({ timeout: 30_000 });
  await expect(page.locator(".record-dialog")).toBeVisible({ timeout: 30_000 });
  expect(await hash(page)).toBe(home);
  await page.keyboard.press("Escape");
  await expect(page.locator(".record-dialog")).toHaveCount(0);
  expect(await hash(page)).toBe(home);
  await expect(widget).toBeVisible();
});

test("a list keeps properties before the title, a feed shows two columns where there is room", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(150_000);
  const phone = info.project.name === "mobile";
  const { command, database } = await setup(page);
  const id = await database("Plan", "First");
  const { database: made } = await (await page.request.get(`/api/pages/${id}`)).json();
  await command({
    action: "database.update",
    pageId: id,
    version: made.version,
    fields: made.fields,
    views: [
      { id: "list", name: "Order", type: "list", filters: [], sorts: [], fieldOrder: ["due", "title", "done"] },
      { id: "feed", name: "Stream", type: "feed", filters: [], sorts: [], feed: { content: "full", showAuthor: true, showDate: true, showComments: false, columns: 2 } },
    ],
  });
  await command({ action: "row.create", pageId: id, cells: { title: "Second", due: "2026-03-13" } });
  await page.goto(`/#page=${id}&view=list`);
  const row = page.locator(".record-list-item").first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  const before = (await row.locator(".record-list-before").boundingBox())!;
  const title = (await row.locator(".record-list-title").boundingBox())!;
  if (phone) expect(before.y).toBeLessThan(title.y);
  else expect(before.x + before.width).toBeLessThanOrEqual(title.x);

  await page.goto(`/#page=${id}&view=feed`);
  const entries = page.locator(".feed-entry");
  await expect(entries).toHaveCount(2, { timeout: 30_000 });
  const place = async () => {
    const [a, b] = [(await entries.nth(0).boundingBox())!, (await entries.nth(1).boundingBox())!];
    return b.x >= a.x + a.width ? "beside" : b.y >= a.y + a.height - 1 ? "below" : "over";
  };
  await expect.poll(place).toBe(phone ? "below" : "beside");
});
