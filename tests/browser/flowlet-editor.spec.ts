import { test, expect, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// The Flowlet editor (#1318): begun in the settings, written with a live
// preview on sample records, published with a note, changed from a block's
// "Bearbeiten" and rolled back in the settings; a block pinned to a version
// keeps it. And the AI's area (the model's answer stands in for the server's:
// tests/flowlet-editor.test.ts covers that) with "Änderung zurücknehmen".
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const post = async (page: Page, url: string, data: Record<string, unknown>) => {
  const response = await page.request.post(url, { headers: { origin }, data });
  expect(response.ok(), `${url} ${await response.text()}`).toBe(true);
  return await response.json();
};
// An account of its own (Flowlets are not written in the demo).
function account() {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const uid = randomUUID(),
    token = randomBytes(32).toString("hex");
  try {
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,email_verified) VALUES(?,?,?,?,?,1)").run(uid, `flowlet-editor:${uid}`, "Flo Writer", `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  } finally {
    db.close();
  }
  return token;
}
async function start(page: Page) {
  await page.context().addCookies([{ name: "flowplan_session", value: account(), url: origin, httpOnly: true, sameSite: "Lax" }]);
  const workspace = (await post(page, "/api/command", { action: "workspace.create", name: `Editor ${Date.now()}` })) as { id: string };
  const boot = await (await page.request.get(`/api/bootstrap?workspace=${workspace.id}`)).json();
  return { workspace: workspace.id as string, space: boot.spaces[0].id as string };
}
// The settings of the block extensions; they belong to the level "Experte".
async function openSettings(page: Page) {
  await page.goto("/#settings/extensions");
  const anyway = page.getByRole("button", { name: "Trotzdem zeigen" });
  await expect(anyway.or(page.getByRole("button", { name: "Neues Flowlet" }))).toBeVisible({ timeout: 20_000 });
  if (await anyway.isVisible()) await anyway.click();
}
const editorOf = (page: Page) => page.getByRole("dialog").filter({ has: page.locator(".flowlet-editor-body") });
// On a phone the editor shows one area at a time.
async function area(page: Page, mobile: boolean, name: string) {
  if (mobile) await editorOf(page).getByRole("group", { name: "Bereich" }).getByRole("button", { name, exact: true }).click();
}

test("Flowlet editor: write with a live preview, publish, edit from a block, pin and roll back", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(180_000);
  const mobile = info.project.name === "mobile";
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { workspace, space } = await start(page);
  // Nothing may reach the block's own record route from the preview.
  const records: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/flowlets/records")) records.push(r.url());
  });

  await openSettings(page);
  await page.getByRole("button", { name: "Neues Flowlet" }).click();
  await page.getByRole("textbox", { name: "Wie soll das Flowlet heißen?" }).fill("Leseliste");
  await page.getByRole("button", { name: "Erstellen", exact: true }).click();
  const editor = editorOf(page);
  await expect(editor).toBeVisible();
  const code = editor.getByRole("textbox", { name: "Code von app.js" });
  await expect(code).toHaveValue(/flowlet\.records\.subscribe/);

  // The preview: sandboxed, from the signed path, with sample records.
  await area(page, mobile, "Vorschau");
  const frame = page.locator(".flowlet-preview iframe.plugin-block-frame");
  await expect(frame).toHaveAttribute("sandbox", "allow-scripts");
  await expect(frame).toHaveAttribute("src", /\/ext\/draft\//);
  const inner = page.frameLocator(".flowlet-preview iframe.plugin-block-frame");
  await expect(inner.getByText("Title 1", { exact: true })).toBeVisible({ timeout: 20_000 });

  // Typing saves the draft and runs it.
  await area(page, mobile, "Code");
  await code.fill((await code.inputValue()).replace("record.values.title;", '"Buch: " + record.values.title;'));
  await expect(editor.getByText("Entwurf gespeichert")).toBeVisible({ timeout: 15_000 });
  await area(page, mobile, "Vorschau");
  await expect(inner.getByText("Buch: Title 1", { exact: true })).toBeVisible({ timeout: 20_000 });

  // A manifest that does not fit: named, the text stays, nothing is saved.
  await area(page, mobile, "Dateien");
  await editor.getByRole("button", { name: "Manifest", exact: true }).click();
  const manifest = editor.getByRole("textbox", { name: "Code von flowplan-plugin.json" });
  const valid = await manifest.inputValue();
  await manifest.fill(valid.slice(0, 20));
  await expect(editor.getByRole("alert")).toBeVisible({ timeout: 15_000 });
  await expect(manifest).toHaveValue(valid.slice(0, 20));
  await manifest.fill(valid);
  await expect(editor.getByRole("alert")).toHaveCount(0, { timeout: 15_000 });

  // Published with a note.
  await editor.getByRole("button", { name: "Veröffentlichen …" }).click();
  const publish = page.getByRole("dialog", { name: "Version veröffentlichen" });
  await expect(publish.getByText("Datensätze der verknüpften Datenbanken lesen")).toBeVisible();
  await publish.getByLabel("Was ist neu? (freiwillig)").fill("Erste Fassung");
  await publish.getByRole("button", { name: "Veröffentlichen", exact: true }).click();
  await expect(editorOf(page)).toHaveCount(0);
  await expect(page.getByText("Leseliste 1.0.0")).toBeVisible();
  await expect(page.getByText("Erste Fassung")).toBeVisible();
  expect(records).toEqual([]);

  // In a page: approved, then edited from the block.
  const plugin = (await (await page.request.get(`/api/plugins?workspace=${workspace}`)).json()).plugins[0] as { id: string; hash: string };
  const doc = (await post(page, "/api/command", { action: "page.create", workspaceId: workspace, spaceId: space, title: "Bücher", kind: "document" })) as { id: string };
  const db = (await post(page, "/api/command", { action: "page.create", workspaceId: workspace, spaceId: space, title: "Regal", kind: "database" })) as { id: string };
  await post(page, "/api/command", { action: "row.create", pageId: db.id, cells: { title: "Momo" } });
  await post(page, "/api/command", { action: "flowlet.approve", pluginId: plugin.id, hash: plugin.hash, pageId: doc.id });
  const { htmlState } = await import("../../lib/document-server");
  const generation = (await (await page.request.get(`/api/pages/${doc.id}`)).json()).generation;
  const bindings = JSON.stringify({ items: { database: db.id, properties: { title: "title" } } }).replace(/"/g, "&quot;");
  const html = `<p>Oben</p><div data-plugin="${plugin.id}" data-plugin-type="main" data-plugin-label="Leseliste" data-plugin-data="null" data-plugin-bindings="${bindings}" class="plugin-block">Leseliste</div><p>Unten</p>`;
  await post(page, "/api/command", { action: "document.sync", pageId: doc.id, generation, update: Buffer.from(htmlState(html)).toString("base64") });
  await page.goto(`/#page=${doc.id}`);
  const block = page.locator(".document-editor .flowlet-block");
  const inBlock = page.frameLocator(".document-editor .flowlet-block iframe.plugin-block-frame");
  await expect(inBlock.getByText("Buch: Momo", { exact: true })).toBeVisible({ timeout: 20_000 });
  // Pinned to this version.
  await block.getByRole("button", { name: "Version", exact: true }).click();
  await block.getByRole("combobox", { name: "Version" }).selectOption(plugin.hash);
  await block.getByRole("button", { name: "Übernehmen" }).click();
  await expect(block.getByRole("button", { name: "Version 1.0.0 (angeheftet)" })).toBeVisible();

  await block.getByRole("button", { name: "Bearbeiten", exact: true }).click();
  await expect(code).toHaveValue(/Buch: /);
  await code.fill((await code.inputValue()).replace("Buch: ", "Roman: "));
  await editor.getByRole("button", { name: "Veröffentlichen …" }).click();
  await expect(publish.getByLabel("Versionsnummer")).toHaveValue("1.0.1");
  await expect(publish.getByText("app.js")).toBeVisible();
  await publish.getByRole("button", { name: "Veröffentlichen", exact: true }).click();
  await expect(editorOf(page)).toHaveCount(0);
  // The pinned block stays, one that follows the active version changes.
  await expect(inBlock.getByText("Buch: Momo", { exact: true })).toBeVisible({ timeout: 20_000 });
  await block.getByRole("button", { name: "Version 1.0.0 (angeheftet)" }).click();
  await block.getByRole("combobox", { name: "Version" }).selectOption("");
  await block.getByRole("button", { name: "Übernehmen" }).click();
  await expect(inBlock.getByText("Roman: Momo", { exact: true })).toBeVisible({ timeout: 20_000 });

  // Rolled back in the settings.
  await openSettings(page);
  const older = page.locator(".flowlet-version").filter({ hasText: "Erste Fassung" });
  await older.getByRole("button", { name: "Aktivieren" }).click();
  await expect(older.getByText("Aktiv", { exact: true })).toBeVisible();
  // Deleting the other one asks, names it and says that it worked.
  const versions = page.locator(".flowlet-version");
  await versions.filter({ hasNotText: "Erste Fassung" }).getByRole("button", { name: "Löschen" }).click();
  const ask = page.getByRole("alertdialog", { name: /^Version 1\.0\.1 löschen\?/ });
  await ask.getByRole("button", { name: "Abbrechen" }).click();
  await expect(ask).toHaveCount(0);
  await expect(versions).toHaveCount(2);
  await versions.filter({ hasNotText: "Erste Fassung" }).getByRole("button", { name: "Löschen" }).click();
  await ask.getByRole("button", { name: "Löschen" }).click();
  await expect(page.locator(".toast", { hasText: "Version 1.0.1 gelöscht." })).toBeVisible();
  await expect(versions).toHaveCount(1);
  if (mobile) expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("Flowlet editor: a change from a description lands in the draft and can be taken back", async ({ page }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.setTimeout(120_000);
  const mobile = info.project.name === "mobile";
  const { workspace, space } = await start(page);
  const made = await post(page, "/api/flowlets/drafts/new", { workspaceId: workspace, name: "Karten" });
  // AI on in this browser only; the "model" writes a card list into the draft.
  await page.route("**/api/bootstrap?*", async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    await route.fulfill({ response, json: { ...(await response.json()), ai: { enabled: true, features: { flowlets: { ok: true } }, provider: { kind: "ollama", model: "local-model", host: "localhost", source: "instance", local: true }, userProviders: false, scope: "all", excludedPages: [], device: null } } });
  });
  await page.route("**/api/ai/flowlet", async (route) => {
    const sent = route.request().postDataJSON() as { prompt: string; pluginId: string; files: { path: string; text?: string }[]; base: string; expect: string };
    expect(sent.prompt).toBe("Zeig Karten");
    const state = await post(page, "/api/flowlets/drafts", { pluginId: sent.pluginId, base: sent.base, expect: sent.expect, files: sent.files.map((f) => (f.path === "app.js" ? { path: f.path, text: "// Karten" } : f)) });
    await route.fulfill({ json: { state, explanation: "Karten statt Liste.", changed: ["app.js"], removed: [], skipped: [], network: ["network:https://api.example.org"] } });
  });
  await page.goto("/#tasks");
  await expect(page.getByRole("heading", { name: "Meine Aufgaben" })).toBeVisible({ timeout: 30_000 });
  // The first page brings its workspace data along; a change elsewhere makes
  // it ask again at once (without one it does so every minute). Repeated in
  // case the page does not listen yet.
  await expect(async () => {
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/bootstrap?"), { timeout: 5_000 }),
      post(page, "/api/command", { action: "page.create", workspaceId: workspace, spaceId: space, title: "Anderswo", kind: "document" }),
    ]);
  }).toPass({ timeout: 40_000 });
  await page.evaluate((pluginId) => window.dispatchEvent(new CustomEvent("flowplan:flowlet-editor", { detail: { pluginId } })), made.pluginId);
  const editor = editorOf(page);
  const code = editor.getByRole("textbox", { name: "Code von app.js" });
  await expect(code).toHaveValue(/subscribe/);
  const before = await code.inputValue();
  await area(page, mobile, "KI");
  await editor.getByLabel("Was soll das Flowlet tun?").fill("Zeig Karten");
  await editor.getByRole("button", { name: "Ändern", exact: true }).click();
  await expect(editor.getByText("Karten statt Liste.")).toBeVisible();
  await expect(editor.getByText(/Netzwerkzugriff wurde aus dem Entwurf entfernt/)).toBeVisible();
  await area(page, mobile, "Code");
  await expect(code).toHaveValue("// Karten");
  await area(page, mobile, "KI");
  await editor.getByRole("button", { name: "Änderung zurücknehmen" }).click();
  await area(page, mobile, "Code");
  await expect(code).toHaveValue(before);
  await expect(editor.getByText("Entwurf gespeichert")).toBeVisible({ timeout: 15_000 });
});
