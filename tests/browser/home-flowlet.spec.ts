import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ZipFile } from "yazl";

// Flowlets on the start page (#1496): the example task list as a widget –
// approved with "Erlauben" in the widget itself (the workspace as host), then
// its records in the sandboxed frame – next to a widget whose Flowlet is gone,
// which shows a placeholder instead of breaking the page; the gallery offers
// the Flowlet under "Flowlets". Fixed task dates, nothing depends on today.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const command = async (page: Page, data: Record<string, unknown>) => {
  const response = await page.request.post("/api/command", { headers: { origin }, data });
  expect(response.ok(), JSON.stringify(data.action)).toBe(true);
  return await response.json();
};

// An account of its own (uploading Flowlets is not for the demo).
function account() {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  try {
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,email_verified) VALUES(?,?,?,?,?,1)").run(uid, `home-flowlet:${uid}`, "Flo Widget", `${uid}@example.test`, Date.now());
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

test("a Flowlet as a start page widget: approved there, records in its frame, a placeholder when it is gone", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.context().addCookies([{ name: "flowplan_session", value: account(), url: origin, httpOnly: true, sameSite: "Lax" }]);
  const workspace = (await command(page, { action: "workspace.create", name: `Flowlets ${Date.now()}` })) as { id: string };
  const boot = await (await page.request.get(`/api/bootstrap?workspace=${workspace.id}`)).json();
  // The example Flowlet and a task database for it.
  const uploaded = await page.request.post("/api/flowlets", {
    headers: { origin },
    multipart: { workspaceId: workspace.id, file: { name: "flowlet-tasks.zip", mimeType: "application/zip", buffer: await exampleZip() } },
  });
  expect(uploaded.ok()).toBe(true);
  const pluginId = ((await uploaded.json()) as { id: string }).id;
  const db = ((await command(page, { action: "page.create", workspaceId: workspace.id, spaceId: boot.spaces[0].id, title: "Launch tasks", kind: "database" })) as { id: string }).id;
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
  for (const [title, due] of [["Write the release notes", "2026-03-12"], ["Record the demo video", "2026-03-13"]])
    await command(page, { action: "row.create", pageId: db, cells: { title, done: false, due } });
  const layout = {
    version: 1,
    widgets: [
      { id: "tasks", kind: "flowlet", size: "m", config: { pluginId, blockType: "tasks", label: "Task list", bindings: JSON.stringify({ tasks: { database: db, properties: { title: "title", done: "done", due: "due" } } }) } },
      { id: "gone", kind: "flowlet", size: "s", config: { pluginId: randomUUID(), blockType: "poll", label: "Team poll" } },
    ],
    appearance: { header: { type: "none", value: "", position: 50 }, density: "comfortable", background: "none", icon: "", width: "normal" },
  };
  await command(page, { action: "home.save", workspaceId: workspace.id, layout });

  await page.goto("/#home");
  const widget = page.locator('[data-widget-id="tasks"]');
  await expect(widget.getByRole("heading", { name: "Task list" })).toBeVisible();
  // First the approval, in the widget itself.
  const consent = widget.getByRole("group", { name: "Berechtigungen freigeben" });
  await expect(consent).toBeVisible();
  await consent.getByRole("button", { name: "Erlauben" }).click();
  // Then the frame: sandboxed, with the records of the bound database.
  const frame = widget.locator("iframe.plugin-block-frame");
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  await expect(page.frameLocator('[data-widget-id="tasks"] iframe.plugin-block-frame').getByText("Record the demo video")).toBeVisible({ timeout: 20_000 });
  // Its dates read as the person writes them, not as they are stored.
  await expect(page.frameLocator('[data-widget-id="tasks"] iframe.plugin-block-frame').getByText("12.03.2026")).toBeVisible();
  // The widget is the frame (#1730): no caption, its actions in the heading.
  await expect(widget.locator(".flowlet-caption")).toHaveCount(0);
  await expect(widget.locator(".plugin-block-body")).toHaveCSS("border-top-width", "0px");
  // The card has the padding, the Flowlet leaves out its own (#2063).
  await expect(page.frameLocator('[data-widget-id="tasks"] iframe.plugin-block-frame').locator("body")).toHaveCSS("padding-left", "2px");
  // Over its heading: the frame below is a page of its own.
  await widget.getByRole("heading", { name: "Task list" }).hover();
  const more = widget.getByRole("button", { name: "Flowlet-Menü" });
  await expect(more).toHaveCSS("opacity", "1");
  await more.click();
  const menu = page.getByRole("menu", { name: "Flowlet-Menü" });
  await expect(menu.getByRole("menuitem", { name: /Task list/ })).toBeVisible();
  await menu.getByRole("menuitem", { name: "Datenquellen" }).click();
  const sources = widget.getByRole("group", { name: "Datenquellen verknüpfen" });
  await expect(sources).toBeVisible();
  await expect(more).toHaveCount(0);
  await sources.getByRole("button", { name: "Abbrechen" }).click();
  await expect(frame).toBeVisible();
  await expect(more).toHaveCount(1);
  // The one whose Flowlet is gone: a note, and the layout keeps it.
  const gone = page.locator('[data-widget-id="gone"]');
  await expect(gone.getByRole("heading", { name: "Team poll" })).toBeVisible();
  await expect(gone.getByText(/Dieses Flowlet ist nicht verfügbar/)).toBeVisible();
  const saved = (await (await page.request.get(`/api/bootstrap?workspace=${workspace.id}`)).json()).home.layout.widgets.map((w: { id: string }) => w.id);
  expect(saved).toEqual(["tasks", "gone"]);

  // The gallery offers it under "Flowlets".
  await page.getByRole("button", { name: "Anpassen", exact: true }).click();
  await page.getByRole("button", { name: "Widget hinzufügen" }).first().click();
  const gallery = page.getByRole("dialog", { name: "Widget hinzufügen" });
  await expect(gallery.getByRole("heading", { name: "Flowlets" })).toBeVisible();
  await expect(gallery.getByRole("button", { name: /Task list/ })).toBeVisible();

  if (info.project.name === "mobile") {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
  expect(errors).toEqual([]);
});
