import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ZipFile } from "yazl";

// Flowlets and the Marketplace (#1318, components/flowlet-import.tsx,
// components/flowlet-settings.tsx): a package without a trusted signature is
// refused by the real server; a signed one (its answer is put in here – the
// test server trusts no key, the signature itself is tested in
// tests/flowlet-marketplace.test.ts) says who published it, what it asks for
// and that an update waits; the settings mark the update and activate it;
// one's own is published from its card.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const database = () => {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  return db;
};
function account() {
  const db = database();
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  try {
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,email_verified,settings_level) VALUES(?,?,?,?,?,1,'expert')").run(uid, `flowlet-market:${uid}`, "Flo Market", `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  } finally {
    db.close();
  }
  return token;
}
const zipOf = (files: Record<string, Buffer>): Promise<Buffer> => {
  const zip = new ZipFile();
  for (const [name, bytes] of Object.entries(files)) zip.addBuffer(bytes, name);
  zip.end();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
    zip.outputStream.on("error", reject);
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
  });
};
function example(version: string) {
  const dir = join(process.cwd(), "examples/flowlet-tasks");
  const files = Object.fromEntries(readdirSync(dir).map((name) => [name, readFileSync(join(dir, name))]));
  files["flowplan-plugin.json"] = Buffer.from(JSON.stringify({ ...JSON.parse(files["flowplan-plugin.json"].toString("utf8")), version }));
  return zipOf(files);
}
async function start(page: Page) {
  await page.context().addCookies([{ name: "flowplan_session", value: account(), url: origin, httpOnly: true, sameSite: "Lax" }]);
  const response = await page.request.post("/api/command", { headers: { origin }, data: { action: "workspace.create", name: `Flowlets ${Date.now()}` } });
  expect(response.ok()).toBe(true);
  const { id } = (await response.json()) as { id: string };
  // The one the app opens.
  await page.request.get(`/api/bootstrap?workspace=${id}`);
  return id;
}
const upload = async (page: Page, workspaceId: string, version: string, flowletId?: string) => {
  const response = await page.request.post("/api/flowlets", {
    headers: { origin },
    multipart: { workspaceId, ...(flowletId ? { flowletId } : {}), file: { name: "flowlet.zip", mimeType: "application/zip", buffer: await example(version) } },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()) as { id: string; hash: string };
};
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

// A file dropped from the computer onto `target`.
const dropFile = async (page: Page, target: string, name: string) => {
  const transfer = await page.evaluateHandle((name) => {
    const data = new DataTransfer();
    data.items.add(new File(["PK"], name, { type: "application/zip" }));
    return data;
  }, name);
  for (const type of ["dragenter", "dragover", "drop"]) await page.locator(target).first().dispatchEvent(type, { dataTransfer: transfer });
};

test("a package dropped into Flowplan opens its preview, in a document and in the import too", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const workspaceId = await start(page);
  const boot = await (await page.request.get(`/api/bootstrap?workspace=${workspaceId}`)).json();
  const response = await page.request.post("/api/command", { headers: { origin }, data: { action: "page.create", workspaceId, spaceId: boot.spaces[0].id, title: "Notizen", kind: "document" } });
  const pageId = ((await response.json()) as { id: string }).id;
  let uploads = 0;
  page.on("request", (r) => r.url().endsWith("/api/upload") && uploads++);
  await page.route("**/api/marketplace/import", (route) =>
    route.fulfill({
      json: {
        kind: "flowlet", title: "Task list", summary: { de: "", en: "" }, tags: [], language: "en", minVersion: "0.16.0", license: "MIT", author: "mara", url: null, previews: [], size: 100, creates: { name: "Task list", files: 5 },
        flowlet: { version: "1.0.0", blocks: [{ label: "Task list", icon: "" }], files: 5, size: 100, publisher: "mara", problem: null, url: null, workspaces: { [workspaceId]: { state: "new", installed: null, wider: [], may: true } }, grants: [] },
      },
    }),
  );
  const dialog = page.getByRole("dialog", { name: "Flowlet installieren" });
  const discard = async () => {
    await expect(dialog.getByRole("button", { name: "Installieren" })).toBeEnabled({ timeout: 30_000 });
    await dialog.getByRole("button", { name: "Verwerfen" }).click();
    await expect(dialog).toHaveCount(0);
  };

  // Onto a document one writes in: no attachment, the preview.
  await page.goto(`/#page=${pageId}`);
  const editor = page.locator(".ProseMirror[contenteditable=true]").first();
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await dropFile(page, ".ProseMirror[contenteditable=true]", "task-list.flowplan-template");
  await discard();
  expect(uploads).toBe(0);
  await expect(editor).not.toContainText("task-list");

  // Into the import: it closes, the preview takes over.
  await page.goto("/#settings/data");
  await page.getByRole("button", { name: "Importieren …", exact: true }).click();
  await expect(page.locator(".import-wizard-drop")).toBeVisible();
  await dropFile(page, ".import-wizard-drop", "task-list.flowplan-template");
  await discard();
  await expect(page.locator(".import-wizard-drop")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("importing a Flowlet: refused without a trusted signature; a signed update says what is new", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await start(page);
  await page.goto("/#settings/data");
  const template = {
    format: "flowplan-marketplace-1",
    kind: "flowlet",
    title: "Task list",
    summary: { en: "Tasks." },
    category: "other",
    tags: [],
    minVersion: "0.16.0",
    language: "en",
    payload: "payload/flowlet.zip",
    author: { name: "Flowplan Team", handle: "flowplan" },
  };
  const file = page.getByLabel("Vorlage aus Datei importieren …");
  await file.setInputFiles({
    name: "task-list.flowplan-template",
    mimeType: "application/zip",
    buffer: await zipOf({ "template.json": Buffer.from(JSON.stringify(template)), "payload/flowlet.zip": await example("1.0.0") }),
  });
  const dialog = page.getByRole("dialog", { name: "Flowlet installieren" });
  await expect(dialog.getByRole("alert")).toContainText(/keinen Schlüssel des Marketplace|nicht vom Marketplace signiert/, { timeout: 30_000 });
  await expect(dialog.getByText("Flowplan Team")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Installieren" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Verwerfen" }).click();
  await expect(dialog).toHaveCount(0);

  // A signed update: the answer of a server that trusts the key.
  const boot = await (await page.request.get("/api/bootstrap")).json();
  const all = Object.fromEntries((boot.workspaces as { id: string }[]).map((w) => [w.id, { state: "update", installed: "1.0.0", wider: ["network:https://api.example.org"], may: true }]));
  let imported = 0;
  await page.route("**/api/marketplace/import", async (route) => {
    if (!(route.request().postData() || "").includes('name="preview"')) {
      imported++;
      return route.fulfill({ json: { kind: "flowlet", flowletId: randomUUID(), updated: true, active: false } });
    }
    return route.fulfill({
      json: {
        kind: "flowlet", title: "Task list", summary: { de: "", en: "" }, tags: [], language: "en", minVersion: "0.16.0", license: "MIT", author: "mara",
        url: "https://marketplace.flowplan.org/t/task-list", previews: [], size: 100, creates: { name: "Task list", files: 5 },
        flowlet: {
          version: "1.1.0", blocks: [{ label: "Task list", icon: "" }], files: 5, size: 100, publisher: "mara", problem: null, url: null, workspaces: all,
          grants: [{ grant: "records.read", blocked: false }, { grant: "network:https://api.example.org", blocked: true }],
        },
      },
    });
  });
  await file.setInputFiles({ name: "task-list.flowplan-template", mimeType: "application/zip", buffer: Buffer.from("PK") });
  await expect(dialog.getByText("Version 1.1.0 des Flowlets „Task list“ – aktiv ist Version 1.0.0.")).toBeVisible();
  await expect(dialog.getByText(/von mara/)).toBeVisible();
  await expect(dialog.getByRole("listitem").filter({ hasText: "https://api.example.org" })).toContainText(/neu.*von der Administration nicht erlaubt/);
  await noOverflow(page);
  await dialog.getByRole("button", { name: "Neue Version holen" }).click();
  await expect(page.getByText("Neue Version geladen. Aktiviere sie unter Einstellungen → Block-Erweiterungen.")).toBeVisible();
  expect(imported).toBe(1);
  expect(errors).toEqual([]);
});

test("the settings: publisher and update of an installed Flowlet, publishing one's own", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const workspaceId = await start(page);
  const first = await upload(page, workspaceId, "1.0.0");
  await page.goto("/#settings/extensions");
  const card = page.locator(`#flowlet-${first.id}`);
  await card.getByRole("button", { name: "Im Marketplace veröffentlichen …" }).click();
  const publish = page.getByRole("dialog", { name: "Im Marketplace veröffentlichen" });
  await expect(publish.getByText(/Alle 5 Dateien des Flowlets werden öffentlich/)).toBeVisible({ timeout: 30_000 });
  // The English title and a summary are required.
  await publish.getByLabel("Titel (Englisch)").fill("Task list");
  await publish.getByLabel("Kurzbeschreibung (Englisch)").fill("Tasks of a database.");
  await expect(publish.getByRole("button", { name: "Herunterladen", exact: true })).toBeEnabled();

  // As if both versions had come from the Marketplace.
  const second = await upload(page, workspaceId, "1.1.0", first.id);
  const db = database();
  const from = (version: number) => JSON.stringify({ slug: "task-list", version, publisher: "mara" });
  try {
    db.prepare("UPDATE plugins SET marketplace=? WHERE id=?").run(from(2), first.id);
    db.prepare("UPDATE plugin_versions SET source='marketplace',signature=? WHERE plugin_id=? AND hash=?").run(from(1), first.id, first.hash);
    db.prepare("UPDATE plugin_versions SET source='marketplace',signature=? WHERE plugin_id=? AND hash=?").run(from(2), first.id, second.hash);
  } finally {
    db.close();
  }
  await page.goto("about:blank");
  await page.goto("/#settings/extensions");
  await expect(card.getByText("Marketplace, von mara", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(card.getByRole("link", { name: "Im Marketplace ansehen" })).toHaveAttribute("href", /^https:\/\/marketplace\.flowplan\.org\/t\/task-list(#|$)/);
  await expect(card.getByRole("button", { name: "Im Marketplace veröffentlichen …" })).toHaveCount(0);
  const update = card.locator(".flowlet-version").filter({ hasText: "1.1.0" });
  await expect(update.getByText("Update", { exact: true })).toBeVisible();
  await noOverflow(page);
  await update.getByRole("button", { name: "Aktivieren" }).click();
  await expect(update.getByText("Update", { exact: true })).toHaveCount(0);
  await expect(update.getByText("Aktiv", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("looking for updates finds a new version, and the card gets it", async ({ page }) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const workspaceId = await start(page);
  const flowlet = await upload(page, workspaceId, "1.0.0");
  const db = database();
  const from = JSON.stringify({ slug: "task-list", version: 1, publisher: "mara" });
  try {
    db.prepare("UPDATE plugins SET marketplace=? WHERE id=?").run(from, flowlet.id);
    db.prepare("UPDATE plugin_versions SET source='marketplace',signature=? WHERE plugin_id=?").run(from, flowlet.id);
  } finally {
    db.close();
  }
  // Asking the Marketplace is put in here (the server's part:
  // tests/flowlet-updates.test.ts); switching the daily check is real.
  await page.route("**/api/flowlets/updates", (route) =>
    "daily" in route.request().postDataJSON()
      ? route.fallback()
      : route.fulfill({ json: { may: true, daily: true, checkedAt: Date.now(), reached: true, updates: { [flowlet.id]: { version: 2, needs: null } } } }),
  );
  let downloads = 0;
  await page.route("https://marketplace.flowplan.org/api/templates/task-list/download**", (route) => {
    downloads++;
    return route.fulfill({ body: Buffer.from("PK"), contentType: "application/zip", headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.route("**/api/marketplace/import", (route) => route.fulfill({ status: 400, json: { error: "Vorschau erreicht." } }));
  await page.goto("/#settings/extensions");
  const daily = page.getByRole("switch", { name: "Täglich nachsehen" });
  await expect(daily).not.toBeChecked({ timeout: 30_000 });
  await daily.click();
  await expect(daily).toBeChecked();
  await page.reload();
  await expect(daily).toBeChecked({ timeout: 30_000 });
  const card = page.locator(`#flowlet-${flowlet.id}`);
  await expect(card.getByText("Neue Version verfügbar")).toHaveCount(0);
  await page.getByRole("button", { name: "Nach Updates suchen" }).click();
  await expect(card.getByText("Neue Version verfügbar")).toBeVisible();
  await noOverflow(page);
  await card.getByRole("button", { name: "Neue Version holen" }).click();
  await expect(page.getByText("Vorschau erreicht.")).toBeVisible();
  expect(downloads).toBe(1);
  expect(errors).toEqual([]);
});
