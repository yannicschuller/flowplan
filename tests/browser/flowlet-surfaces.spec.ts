import { test, expect, type Locator, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ZipFile } from "yazl";
import * as Y from "yjs";

// Flowlets on dashboards, in database views and on whiteboards (#1318): the
// frame in each place, its approval there, the view's filter and sort,
// the pointer that stays the board's until "Bedienen", frames that
// leave with the picture, and live messages between two tabs. Fixed task
// dates, nothing depends on today.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const command = async (page: Page, data: Record<string, unknown>) => {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), `${data.action}: ${response.status()}`).toBe(true);
  return await response.json();
};
// The select in a label (whose name also holds the options' texts).
const field = (dialog: Locator, name: string) => dialog.locator("label").filter({ hasText: new RegExp(`^\\s*${name}`) }).locator("select");
// An account of its own (uploading Flowlets is not for the demo).
function account() {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  try {
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,email_verified) VALUES(?,?,?,?,?,1)").run(uid, `flowlet-surfaces:${uid}`, "Flo Surface", `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 900_000);
  } finally {
    db.close();
  }
  return token;
}
function zipOf(files: Record<string, Buffer | string>): Promise<Buffer> {
  const zip = new ZipFile();
  for (const [name, data] of Object.entries(files)) zip.addBuffer(Buffer.from(data), name);
  zip.end();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
}
const exampleDir = join(process.cwd(), "examples/flowlet-tasks");
const example = () => zipOf(Object.fromEntries(readdirSync(exampleDir).map((f) => [f, readFileSync(join(exampleDir, f))])));
// Says where it runs, counts in its state and passes pings on.
const probe = () =>
  zipOf({
    "flowplan-plugin.json": JSON.stringify({
      manifestVersion: 2,
      name: "Probe",
      version: "1.0.0",
      entry: "index.html",
      blocks: [{ type: "probe", label: "Probe", icon: "🔎", surfaces: ["page", "dashboard", "whiteboard"] }],
      grants: ["live"],
      size: { height: 160, maxHeight: 400 },
    }),
    "index.html": '<!doctype html><meta charset="utf-8"><script src="/ext/sdk/1/flowlet.js"></script><p id="where"></p><button id="count">Count</button> <button id="ping">Ping</button><p id="heard">nothing</p><script src="app.js"></script>',
    "app.js": `
      var n = 0, $ = function (id) { return document.getElementById(id); };
      function show(data) { n = (data && data.n) || 0; $("count").textContent = "Count " + n; }
      flowlet.ready.then(function (info) { $("where").textContent = "surface " + info.context.surface; show(info.data); });
      flowlet.on("data", show);
      flowlet.live.on(function (m) { $("heard").textContent = "heard " + m.data.text + " from " + (/^[0-9a-f]{16}$/.test(m.from.id) ? "someone" : "?"); });
      $("count").addEventListener("click", function () { show({ n: n + 1 }); flowlet.state.set({ n: n }, ""); });
      $("ping").addEventListener("click", function () { flowlet.live.send({ text: "ping" }); });
    `,
  });

async function setup(page: Page) {
  await page.context().addCookies([{ name: "flowplan_session", value: account(), url: origin, httpOnly: true, sameSite: "Lax" }]);
  const workspace = (await command(page, { action: "workspace.create", name: `Surfaces ${Date.now()}` })).id as string;
  const spaceId = (await (await page.request.get(`/api/bootstrap?workspace=${workspace}`)).json()).spaces[0].id as string;
  const upload = async (buffer: Buffer) => {
    const response = await page.request.post("/api/flowlets", { headers: { origin }, multipart: { workspaceId: workspace, file: { name: "flowlet.zip", mimeType: "application/zip", buffer } } });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()).id as string;
  };
  const create = async (title: string, kind: string) => (await command(page, { action: "page.create", workspaceId: workspace, spaceId, title, kind })).id as string;
  const approve = async (pluginId: string, pageId: string) => {
    const { plugins } = await (await page.request.get(`/api/plugins?page=${pageId}`)).json();
    await command(page, { action: "flowlet.approve", pluginId, hash: plugins.find((p: { id: string }) => p.id === pluginId).hash, pageId });
  };
  return { upload, create, approve };
}
async function putOnBoard(page: Page, board: string, items: Record<string, Record<string, unknown>>) {
  const data = await (await page.request.get(`/api/pages/${board}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  const before = Y.encodeStateVector(doc);
  for (const [id, props] of Object.entries(items)) doc.getMap("items").set(id, new Y.Map<unknown>(Object.entries(props)));
  await command(page, { action: "whiteboard.sync", pageId: board, generation: data.whiteboard.generation, update: Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64") });
}
async function boardItem(page: Page, board: string, id: string) {
  const data = await (await page.request.get(`/api/pages/${board}`)).json();
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.whiteboard.state, "base64"));
  return (doc.getMap("items").get(id) as Y.Map<unknown>).toJSON() as Record<string, any>;
}

test.beforeEach(() => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(150_000);
});

test("dashboard: add a Flowlet as a tile, approve it there; its state survives, live messages reach the other tab", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { upload, create } = await setup(page);
  await upload(await probe());
  const dash = await create("Launch board", "dashboard");
  await page.goto(`/#page=${dash}`);
  await page.getByRole("button", { name: "Erste Kachel hinzufügen" }).click();
  const dialog = page.getByRole("dialog", { name: "Kachel hinzufügen" });
  await field(dialog, "Art").selectOption("flowlet");
  await field(dialog, "Flowlet").selectOption({ label: "🔎 Probe · Probe" });
  await dialog.getByRole("button", { name: "Hinzufügen" }).click();
  const tile = page.locator(".dashboard-tile.type-flowlet");
  await expect(tile.getByRole("heading", { name: "Probe" })).toBeVisible();
  await tile.getByRole("button", { name: "Erlauben" }).click();
  await expect(tile.locator("iframe.plugin-block-frame")).toHaveAttribute("sandbox", "allow-scripts");
  const frame = page.frameLocator(".type-flowlet iframe.plugin-block-frame");
  await expect(frame.getByText("surface dashboard")).toBeVisible({ timeout: 20_000 });
  // "Fertig": a dashboard being arranged keeps the pointer from its frames.
  await expect(tile.getByRole("button", { name: "Flowlet-Menü" }), "one menu while arranging").toHaveCount(0);
  await page.getByRole("button", { name: "Fertig" }).click();
  // The tile is the frame (#1730): the actions are in its heading.
  await expect(tile.locator(".flowlet-caption")).toHaveCount(0);
  await tile.hover();
  await tile.getByRole("button", { name: "Flowlet-Menü" }).click();
  await expect(page.getByRole("menuitem", { name: "Bearbeiten" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem", { name: "Bearbeiten" })).toHaveCount(0);
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/command") && (r.request().postData() || "").includes("dashboard.flowlet"));
  await frame.getByRole("button", { name: "Count 0" }).click();
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await expect(frame.getByRole("button", { name: "Count 1" })).toBeVisible({ timeout: 20_000 });

  const other = await page.context().newPage();
  const joined = other.waitForResponse((r) => r.url().endsWith("/api/flowlets/live"));
  await other.goto(`/#page=${dash}`);
  await joined;
  const theirs = other.frameLocator(".type-flowlet iframe.plugin-block-frame");
  await expect(theirs.getByText("nothing")).toBeVisible({ timeout: 20_000 });
  await expect(async () => {
    await frame.getByRole("button", { name: "Ping" }).click();
    await expect(theirs.getByText("heard ping from someone")).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 30_000 });
  await expect(frame.getByText("nothing"), "not to itself").toBeVisible();
  await other.close();
  expect(errors).toEqual([]);
});

test("database: a view shown by a Flowlet, with the view's filter and sort", async ({ page }, info) => {
  const { upload, create, approve } = await setup(page);
  const pluginId = await upload(await example());
  const db = await create("Launch tasks", "database");
  const { database } = await (await page.request.get(`/api/pages/${db}`)).json();
  const fields = [
    { id: "title", name: "Title", type: "text" },
    { id: "done", name: "Done", type: "checkbox" },
    { id: "due", name: "Due", type: "date" },
  ];
  await command(page, { action: "database.update", pageId: db, version: database.version, fields, views: database.views });
  for (const title of ["Apple", "Cherry", "Banana", "Hidden"]) await command(page, { action: "row.create", pageId: db, cells: { title, done: false } });
  await approve(pluginId, db);
  await page.goto(`/#page=${db}`);
  if (info.project.name !== "mobile") {
    await page.getByRole("button", { name: "Ansicht hinzufügen" }).first().click();
    const dialog = page.getByRole("dialog", { name: "Ansicht hinzufügen" });
    await dialog.locator(".view-type-card").filter({ hasText: "Flowlet" }).click();
    await expect(field(dialog, "Flowlet")).toBeVisible();
    await dialog.getByRole("button", { name: "Ansicht erstellen" }).click();
  } else {
    const { database: now } = await (await page.request.get(`/api/pages/${db}`)).json();
    const bindings = JSON.stringify({ tasks: { database: db, view: "flow", properties: { title: "title", done: "done", due: "due" } } });
    await command(page, { action: "database.update", pageId: db, version: now.version, fields, views: [...now.views, { id: "flow", name: "Flowlet", type: "flowlet", filters: [], sorts: [], flowlet: { pluginId, blockType: "tasks", label: "Task list", bindings, data: "null" } }] });
    await page.goto(`/?again#page=${db}&view=flow`);
  }
  const frame = page.frameLocator(".flowlet-host iframe.plugin-block-frame");
  // Properties of the same name are mapped already.
  await expect(frame.getByText("Banana")).toBeVisible({ timeout: 20_000 });
  // The view's own filter and sort arrive in the frame.
  const { database: made } = await (await page.request.get(`/api/pages/${db}`)).json();
  await command(page, {
    action: "database.update",
    pageId: db,
    version: made.version,
    fields,
    views: made.views.map((v: { type: string }) => (v.type === "flowlet" ? { ...v, filters: [{ field: "title", op: "neq", value: "Hidden" }], sorts: [{ field: "title", direction: "desc" }] } : v)),
  });
  await expect(frame.getByText("Hidden")).toHaveCount(0, { timeout: 30_000 });
  await expect(async () => {
    const text = await frame.locator("body").innerText();
    expect(text.indexOf("Cherry")).toBeLessThan(text.indexOf("Banana"));
    expect(text.indexOf("Banana")).toBeLessThan(text.indexOf("Apple"));
  }).toPass({ timeout: 20_000 });
  if (info.project.name === "mobile") {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
});

test("whiteboard: the board keeps the pointer until „Bedienen“, the state is saved, frames out of sight go", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { upload, create, approve } = await setup(page);
  const pluginId = await upload(await probe());
  const board = await create("Launch wall", "whiteboard");
  await approve(pluginId, board);
  await putOnBoard(page, board, { fl: { type: "embed", x: 0, y: 0, w: 300, h: 260, z: 1, flowlet: { pluginId, blockType: "probe", label: "Probe" } } });
  await page.goto(`/#page=${board}`);
  const item = page.locator('[data-item="fl"]');
  const frame = page.frameLocator('[data-item="fl"] iframe.plugin-block-frame');
  await expect(frame.getByText("surface whiteboard")).toBeVisible({ timeout: 20_000 });
  // A drag over the frame moves the element, and the frame hears nothing.
  const box = (await item.locator(".wb-flowlet").boundingBox())!;
  if (info.project.name !== "mobile") {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 20, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await boardItem(page, board, "fl")).x, { timeout: 15_000 }).toBeGreaterThan(20);
  }
  // In use: clicks reach the frame, and its state is saved with the board.
  await item.getByRole("button", { name: "Bedienen", exact: true }).click();
  await expect(item.locator(".wb-flowlet.is-active")).toBeVisible();
  await frame.getByRole("button", { name: "Count 0" }).click();
  await expect(frame.getByRole("button", { name: "Count 1" })).toBeVisible();
  await expect.poll(async () => (await boardItem(page, board, "fl")).flowletData, { timeout: 15_000 }).toBe('{"n":1}');
  await item.getByRole("button", { name: "Bedienen beenden" }).click();
  await expect(item.locator(".wb-flowlet.is-active")).toHaveCount(0);
  if (info.project.name !== "mobile") {
    // Undo is the board's: the move goes back, the state stays.
    await page.locator(".whiteboard").first().focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await boardItem(page, board, "fl")).x, { timeout: 15_000 }).toBeLessThan(5);
    expect((await boardItem(page, board, "fl")).flowletData).toBe('{"n":1}');
    // Panned away for a while: the frame is gone, and back with its state.
    const canvas = (await page.locator(".wb-canvas").boundingBox())!;
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height - 40);
    for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 600);
    await expect(item.locator("iframe")).toHaveCount(0, { timeout: 20_000 });
    for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -600);
    await expect(frame.getByRole("button", { name: "Count 1" })).toBeVisible({ timeout: 20_000 });
  }
  expect(errors).toEqual([]);
});

test("a visitor of an edit link sees the Flowlet's name and no frame", async ({ page, browser }) => {
  const { upload, create, approve } = await setup(page);
  const pluginId = await upload(await probe());
  const board = await create("Shared wall", "whiteboard");
  await approve(pluginId, board);
  await putOnBoard(page, board, { fl: { type: "embed", x: 0, y: 0, w: 300, h: 260, z: 1, flowlet: { pluginId, blockType: "probe", label: "Probe" }, flowletData: '{"n":7}' } });
  const { token } = await command(page, { action: "share.create", pageId: board, role: "editor", name: "Workshop" });
  const context = await browser.newContext();
  const guest = await context.newPage();
  await guest.goto(`${origin}/share/${token}`);
  await expect(guest.locator(".wb-flowlet-name").first()).toHaveText("Probe", { timeout: 20_000 });
  expect(await guest.locator("iframe").count()).toBe(0);
  await context.close();
});

// A view's Flowlet in the records (#2092): it gets the open record alone,
// also one the view's filter leaves out, and changes it.
const recordProbe = () =>
  zipOf({
    "flowplan-plugin.json": JSON.stringify({
      manifestVersion: 2,
      name: "Days",
      version: "1.0.0",
      entry: "index.html",
      blocks: [{ type: "days", label: "Days", dataSources: ["events"], surfaces: ["database", "record"] }],
      dataSources: { events: { name: "Events", properties: { title: { name: "Title", type: "text", required: true }, day: { name: "Day", type: "number", required: true } } } },
      grants: ["records.read", "records.subscribe", "records.update"],
      size: { height: 120, maxHeight: 400 },
    }),
    "index.html": '<!doctype html><meta charset="utf-8"><script src="/ext/sdk/1/flowlet.js"></script><p id="where"></p><p id="seen"></p><button id="later">Later</button><button id="keep">Keep</button><p id="kept"></p><script src="app.js"></script>',
    "app.js": `
      var $ = function (id) { return document.getElementById(id); }, rows = [];
      function show(answer) { rows = answer.records; $("seen").textContent = rows.map(function (r) { return r.values.title + " " + r.values.day; }).join(", "); }
      flowlet.ready.then(function (info) {
        $("where").textContent = "surface " + info.context.surface + " state " + JSON.stringify(info.data);
        flowlet.records.query("events", {}).then(show);
        flowlet.records.subscribe("events", {}, show);
      });
      $("later").addEventListener("click", function () { flowlet.records.update("events", rows[0].id, { day: rows[0].values.day + 1 }); });
      $("keep").addEventListener("click", function () { flowlet.state.set({ n: 2 }, "").then(function () { $("kept").textContent = "kept"; }, function () { $("kept").textContent = "refused"; }); });
    `,
  });

test("record: a Flowlet view stands in every record, switched on in the view's settings", async ({ page }) => {
  const { upload, create, approve } = await setup(page);
  const pluginId = await upload(await recordProbe());
  const db = await create("Events", "database");
  const read = async () => (await page.request.get(`/api/pages/${db}`)).json();
  const { database } = await read();
  const bindings = JSON.stringify({ events: { database: db, properties: { title: "title", day: "day" } } });
  await command(page, {
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [{ id: "title", name: "Title", type: "text" }, { id: "day", name: "Day", type: "number" }],
    views: [
      { id: "flow", name: "Days", type: "flowlet", filters: [{ field: "title", op: "contains", value: "Feast" }], sorts: [], flowlet: { pluginId, blockType: "days", label: "Days", bindings, data: '{"n":1}' } },
      { id: "all", name: "All", type: "table", filters: [], sorts: [] },
    ],
  });
  await approve(pluginId, db);
  await command(page, { action: "row.create", pageId: db, cells: { title: "Feast", day: 3 } });
  const { id: rowId } = await command(page, { action: "row.create", pageId: db, cells: { title: "Battle", day: 7 } });
  await page.goto(`/#page=${db}&row=${rowId}`);
  await expect(page.locator(".row-properties")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".flowlet-host.is-record"), "off until somebody switches it on").toHaveCount(0);

  await page.goto(`/#page=${db}`);
  await expect(page.frameLocator(".flowlet-host.is-database iframe").getByText("surface database")).toBeVisible({ timeout: 20_000 });
  await page.getByTitle("Ansicht und Eigenschaften", { exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Ansicht konfigurieren" });
  await settings.getByLabel("Auch in jedem Eintrag zeigen").check();
  await expect.poll(async () => (await read()).database.views.find((v: { id: string }) => v.id === "flow").flowletInRecords, { timeout: 15_000 }).toBe(true);

  // Opened afresh by its link, not by a new hash in an app that still starts.
  await page.goto("about:blank");
  await page.goto(`/#page=${db}&row=${rowId}`);
  await expect(page.locator(".row-properties")).toBeVisible({ timeout: 20_000 });
  const frame = page.frameLocator(".flowlet-host.is-record iframe");
  await expect(frame.getByText('surface record state {"n":1}')).toBeVisible({ timeout: 20_000 });
  await expect(frame.locator("#seen")).toHaveText("Battle 7");
  await frame.getByRole("button", { name: "Later" }).click();
  await expect(frame.locator("#seen")).toHaveText("Battle 8", { timeout: 15_000 });
  // The state belongs to the view.
  await frame.getByRole("button", { name: "Keep" }).click();
  await expect(frame.locator("#kept")).toHaveText("refused");
});
