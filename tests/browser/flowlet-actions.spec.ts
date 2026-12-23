import { test, expect, type Page } from "@playwright/test";
import { z } from "zod";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZipFile } from "yazl";

// Flowlets and workflows (#1318), with the Flowlet of the command line tool's
// template: an item ticked in its frame reports the event "completed", which
// starts a workflow whose "Flowlet-Aktion" adds a record; the settings of the
// action in the workflow editor; and the tool's own "dev" page in a browser.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const template = join(process.cwd(), "sdk/flowlet-cli/template");
const command = async (page: Page, data: z.core.$loose["in"] & { action: string }) => {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), `${data.action}: ${response.ok() ? "" : await response.text()}`).toBe(true);
  return await response.json();
};
const created = z.object({ id: z.string() });
// An account of its own (uploading Flowlets is not for the demo).
function account() {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  try {
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,email_verified) VALUES(?,?,?,?,?,1)").run(uid, `flowlet-actions:${uid}`, "Flo Event", `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  } finally {
    db.close();
  }
  return token;
}
function zipOf(dir: string): Promise<Buffer> {
  const zip = new ZipFile();
  for (const file of readdirSync(dir)) zip.addBuffer(readFileSync(join(dir, file)), file);
  zip.end();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
}
const nodeOf = (id: string, type: string, label: string, x: number, config: z.core.$loose["in"]) => ({ id, type, typeVersion: 1, label, note: "", position: { x, y: 0 }, disabled: false, config });

async function setup(page: Page) {
  await page.context().addCookies([{ name: "flowplan_session", value: account(), url: origin, httpOnly: true, sameSite: "Lax" }]);
  const workspace = created.parse(await command(page, { action: "workspace.create", name: `Flowlet-Aktionen ${Date.now()}` }));
  const boot = await (await page.request.get(`/api/bootstrap?workspace=${workspace.id}`)).json();
  const where = { workspaceId: workspace.id, spaceId: boot.spaces[0].id };
  const uploaded = await page.request.post("/api/flowlets", {
    headers: { origin },
    multipart: { workspaceId: workspace.id, file: { name: "checklist.zip", mimeType: "application/zip", buffer: await zipOf(template) } },
  });
  expect(uploaded.ok()).toBe(true);
  const flowlet = created.extend({ hash: z.string() }).parse(await uploaded.json());
  await command(page, { action: "flowlet.approve", pluginId: flowlet.id, hash: flowlet.hash, workspaceId: workspace.id });
  const db = created.parse(await command(page, { action: "page.create", ...where, title: "Einkauf", kind: "database" })).id;
  const { database } = await (await page.request.get(`/api/pages/${db}`)).json();
  await command(page, { action: "database.update", pageId: db, version: database.version, fields: [{ id: "title", name: "Title", type: "text" }, { id: "done", name: "Done", type: "checkbox" }], views: database.views });
  await command(page, { action: "row.create", pageId: db, cells: { title: "Papier", done: false } });
  const listed = z.object({ rows: z.array(z.object({ cells: z.object({ title: z.string() }) })) });
  const titles = async () => listed.parse(await (await page.request.get(`/api/pages/${db}`)).json()).rows.map((r) => r.cells.title).sort();
  return { where, flowlet, db, titles };
}

test("ticking an item in the Flowlet starts the workflow, whose action adds a record", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { where, flowlet, db, titles } = await setup(page);
  const workflow = created.parse(await command(page, { action: "page.create", ...where, title: "Nachfassen", kind: "workflow" })).id;
  await command(page, {
    action: "workflow.draft",
    pageId: workflow,
    graph: {
      nodes: [
        nodeOf("n_event001", "trigger.flowlet.event", "Erledigt", 0, { flowlet: flowlet.id, event: "completed" }),
        nodeOf("n_action01", "action.flowlet.run", "Nachfassen", 300, { flowlet: flowlet.id, action: "add", database: db, properties: { title: "title", done: "done" }, inputs: { title: "Nachbestellen: {{n_event001.values.title}}" } }),
      ],
      edges: [{ id: "e_1", from: { node: "n_event001", port: "out" }, to: { node: "n_action01", port: "in" } }],
    },
  });
  const activated = await command(page, { action: "workflow.activate", pageId: workflow });
  expect(activated.ok, JSON.stringify(activated.issues)).toBe(true);

  const doc = created.parse(await command(page, { action: "page.create", ...where, title: "Liste" })).id;
  const bindings = JSON.stringify({ items: { database: db, properties: { title: "title", done: "done" } } }).replace(/"/g, "&quot;");
  const { htmlState } = await import("../../modules/document-model/document-server");
  const { generation } = await (await page.request.get(`/api/pages/${doc}`)).json();
  const html = `<div data-plugin="${flowlet.id}" data-plugin-type="checklist" data-plugin-label="Checklist" data-plugin-data="null" data-plugin-bindings="${bindings}" class="plugin-block">Checklist</div><p>Ende</p>`;
  await command(page, { action: "document.sync", pageId: doc, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  await page.goto(`/#page=${doc}`);
  const frame = page.frameLocator(".flowlet-block iframe.plugin-block-frame");
  await expect(frame.getByText("Papier", { exact: true })).toBeVisible({ timeout: 20_000 });
  await frame.getByRole("checkbox").first().click();
  await expect.poll(titles, { timeout: 30_000 }).toEqual(["Nachbestellen: Papier", "Papier"]);
  expect(errors).toEqual([]);
});

test("the action's settings in the workflow editor come from the Flowlet's manifest", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(info.project.name !== "desktop", "Editing is for tablets and computers.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { where, flowlet, db } = await setup(page);
  const workflow = created.parse(await command(page, { action: "page.create", ...where, title: "Aktion", kind: "workflow" })).id;
  await command(page, { action: "workflow.draft", pageId: workflow, graph: { nodes: [nodeOf("n_event001", "trigger.flowlet.event", "Auslöser", 0, {})], edges: [] } });
  await page.goto(`/#page=${workflow}`);
  await page.locator(".react-flow__node", { hasText: "Auslöser" }).click();
  const panel = page.locator(".wf-panel");
  await panel.getByLabel("Flowlet *").selectOption({ label: "Checklist" });
  await panel.getByLabel("Ereignis *").selectOption({ label: "Item completed" });
  await page.screenshot({ path: info.outputPath("workflow-flowlet-event.png") });
  await panel.getByRole("button", { name: /schließen/i }).first().click();

  await page.locator(".react-flow__node", { hasText: "Auslöser" }).click();
  await page.locator(".wf-side").getByRole("option", { name: "Flowlet-Aktion" }).click();
  await expect(panel.getByRole("heading", { name: "Flowlet-Aktion" })).toBeVisible();
  await panel.getByLabel("Flowlet *").selectOption({ label: "Checklist" });
  await panel.getByLabel("Aktion *").selectOption({ label: "Add an item" });
  await panel.getByLabel("Datenbank: Items *").selectOption(db);
  // Properties of the same name are suggested.
  const group = panel.getByRole("group", { name: "Eigenschaften, die sie schreibt" });
  await expect(group.getByLabel("Title *")).toHaveValue("title");
  await expect(group.getByLabel("Done *")).toHaveValue("done");
  await panel.getByRole("textbox", { name: "Title *", exact: true }).fill("Neu");
  await page.screenshot({ path: info.outputPath("workflow-flowlet-action.png") });
  await expect
    .poll(async () => (await (await page.request.get(`/api/workflows/${workflow}`)).json()).draft.graph.nodes.find((n: { type: string }) => n.type === "action.flowlet.run")?.config, { timeout: 15_000 })
    .toMatchObject({ flowlet: flowlet.id, action: "add", database: db, properties: { title: "title", done: "done" }, inputs: { title: "Neu" } });
  expect(errors).toEqual([]);
});

test("flowlet dev: the frame with sample records, its event and action, and reloading", async ({ page }) => {
  const { dev } = await import("../../sdk/flowlet-cli/src/dev.mjs");
  const dir = mkdtempSync(join(tmpdir(), "flowlet-dev-"));
  cpSync(template, dir, { recursive: true });
  const { server, url } = await dev(dir, { port: 0 });
  try {
    const problems: string[] = [];
    page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
    await page.goto(url);
    const frame = page.frameLocator("iframe");
    await expect(page.locator("iframe")).toHaveAttribute("sandbox", "allow-scripts");
    await expect(frame.getByText("Title 1", { exact: true })).toBeVisible();
    await frame.getByRole("checkbox").first().click();
    await expect(page.getByText("Event “Item completed”")).toBeVisible();
    await page.getByLabel("Title *").fill("Von der Aktion");
    await page.getByRole("button", { name: "Create a record" }).click();
    await expect(frame.getByText("Von der Aktion")).toBeVisible();
    writeFileSync(join(dir, "app.js"), 'document.getElementById("app").textContent = "Neu geladen";');
    await expect(frame.getByText("Neu geladen")).toBeVisible({ timeout: 10_000 });
    expect(problems.filter((p) => !/favicon/.test(p))).toEqual([]);
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
