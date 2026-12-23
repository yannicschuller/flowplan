import { test, expect, type Page } from "@playwright/test";
import { z } from "zod";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ZipFile } from "yazl";

// Still pictures of Flowlets (#1318): publishing a page offers one with the
// notice and a preview, visitors and the print view get exactly that, and a
// member removes it again. Fixed task dates, nothing depends on today.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const command = async (page: Page, data: z.core.$loose["in"] & { action: string }) => {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), JSON.stringify(data.action)).toBe(true);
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
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,email_verified) VALUES(?,?,?,?,?,1)").run(uid, `flowlet-snapshot:${uid}`, "Flo Picture", `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  } finally {
    db.close();
  }
  return token;
}
function exampleZip(): Promise<Buffer> {
  const dir = join(process.cwd(), "examples/flowlet-tasks");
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

test("a Flowlet's still picture: the notice, the preview, the published page, removed again", async ({ page, browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.context().addCookies([{ name: "flowplan_session", value: account(), url: origin, httpOnly: true, sameSite: "Lax" }]);
  const workspace = created.parse(await command(page, { action: "workspace.create", name: `Stills ${Date.now()}` }));
  const boot = await (await page.request.get(`/api/bootstrap?workspace=${workspace.id}`)).json();
  const uploaded = await page.request.post("/api/flowlets", {
    headers: { origin },
    multipart: { workspaceId: workspace.id, file: { name: "flowlet-tasks.zip", mimeType: "application/zip", buffer: await exampleZip() } },
  });
  expect(uploaded.ok()).toBe(true);
  const { id: pluginId, hash } = created.extend({ hash: z.string() }).parse(await uploaded.json());
  const create = async (title: string, extra: { kind?: string } = {}) =>
    created.parse(await command(page, { action: "page.create", workspaceId: workspace.id, spaceId: boot.spaces[0].id, title, kind: "document", ...extra })).id;
  const db = await create("Launch tasks", { kind: "database" });
  const { database } = await (await page.request.get(`/api/pages/${db}`)).json();
  await command(page, {
    action: "database.update",
    pageId: db,
    version: database.version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "done", name: "Done", type: "checkbox" },
      { id: "due", name: "Due", type: "date" },
    ],
    views: database.views,
  });
  await command(page, { action: "row.create", pageId: db, cells: { title: "Record <the> video", done: false, due: "2026-03-13" } });
  const doc = await create("Launch week");
  const bindings = JSON.stringify({ tasks: { database: db, properties: { title: "title", done: "done", due: "due" } } }).replace(/"/g, "&quot;");
  const { generation } = await (await page.request.get(`/api/pages/${doc}`)).json();
  const { htmlState } = await import("../../modules/document-model/document-server");
  // As written through the API: the block has no id yet.
  const html = `<p>Status</p><div data-plugin="${pluginId}" data-plugin-type="tasks" data-plugin-label="Task list" data-plugin-data="null" data-plugin-bindings="${bindings}" class="plugin-block">Task list</div><p>End</p>`;
  await command(page, { action: "document.sync", pageId: doc, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  await command(page, { action: "flowlet.approve", pluginId, hash, pageId: doc });

  await page.goto(`/#page=${doc}`);
  const block = page.locator(".flowlet-block");
  await expect(page.frameLocator(".flowlet-block iframe").getByText("Record <the> video")).toBeVisible({ timeout: 20_000 });
  const refresh = block.getByRole("button", { name: "Standbild aktualisieren" });
  await refresh.click();
  const dialog = page.getByRole("dialog", { name: "Standbild aktualisieren" });
  // Who will see it, and what.
  await expect(dialog.getByText(/auch Datensätze, die andere nicht sehen dürfen/)).toBeVisible();
  await expect(dialog.locator(".flowlet-snapshot")).toContainText("Record <the> video");
  await info.attach("dialog", { body: await page.screenshot(), contentType: "image/png" });
  // Nothing is stored before the confirmation.
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  const stored = async () => (await (await page.request.get(`/api/flowlets/snapshots?page=${doc}`)).json()).snapshots.length;
  expect(await stored()).toBe(0);
  await refresh.click();
  await dialog.getByRole("button", { name: "Standbild verwenden" }).click();
  await expect(dialog).toBeHidden();
  expect(await stored()).toBe(1);

  // The block's new id is saved with the document.
  await expect.poll(async () => (await (await page.request.get(`/api/pages/${doc}`)).json()).html, { timeout: 15_000 }).toMatch(/<div[^>]*data-block-id="[^>]*data-plugin="/);
  // A visitor sees the picture, no frame and no way to the database.
  await command(page, { action: "page.publish", pageId: doc, enabled: true });
  const token = z.string().parse((await (await page.request.get(`/api/pages/${doc}`)).json()).page.public_token);
  const visitor = await browser.newContext({ baseURL: origin, viewport: page.viewportSize() });
  const guest = await visitor.newPage();
  await guest.goto(`/share/${token}`);
  await expect(guest.locator(".flowlet-snapshot")).toContainText("Record <the> video");
  await info.attach("published", { body: await guest.screenshot(), contentType: "image/png" });
  await expect(guest.locator("iframe")).toHaveCount(0);
  expect(await guest.content()).not.toContain(db);
  if (info.project.name === "mobile") expect(await guest.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  // Printed, the picture stands in for the frame.
  await page.emulateMedia({ media: "print" });
  await expect(block.locator(".flowlet-print")).toBeVisible();
  await expect(block.locator(".flowlet-print")).toContainText("Record <the> video");
  await expect(block.locator("iframe")).toBeHidden();
  await page.emulateMedia({ media: "screen" });

  // Removed again: the name alone.
  await refresh.click();
  await dialog.getByRole("button", { name: "Standbild entfernen" }).click();
  await expect(dialog).toBeHidden();
  await guest.reload();
  await expect(guest.locator(".flowlet-snapshot.is-empty")).toContainText("Task list");
  await expect(guest.getByText("Record <the> video")).toHaveCount(0);
  await visitor.close();
  expect(errors).toEqual([]);
});
