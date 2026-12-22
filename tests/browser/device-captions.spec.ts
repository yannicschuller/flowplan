import { test, expect, type Browser, type Page } from "@playwright/test";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { parsedJson, type JsonMembers, type JsonValue } from "../../modules/shared/json-value";
import type { SpeechEvent, SpeechRequest } from "../../modules/ui/native-speech";

// Live captions recognised on the device (#1481) through a stubbed
// window.FlowplanApp.speech – the contract of docs/specs/device-captions.md
// – with Chromium's fake microphone: in an ordinary space the words of
// someone with the bridge reach the others as text and no sound goes to the
// server; in an encrypted space they go encrypted; whoever's device cannot
// recognise is told so. And voice notes get their text from the same
// bridge. The launch options replace the config's, so they keep its browser.
test.use({
  launchOptions: {
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
  },
  permissions: ["microphone", "camera"],
});

const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
type Fake = { starts: Pick<SpeechRequest, "purpose" | "language">[]; stops: number; chunks: number; say: (event: SpeechEvent) => void };

// The shell: hears nothing by itself, says what the test tells it to.
async function stubBridge(page: Page) {
  await page.addInitScript(() => {
    let hear: ((event: SpeechEvent) => void) | null = null;
    const fake: Fake = { starts: [], stops: 0, chunks: 0, say: (event) => hear?.(event) };
    Object.assign(window, { __speech: fake });
    const app = {
      platform: "ios",
      version: "test",
      speech: {
        version: 1,
        availability: async () => ({ available: true, permission: "granted", audio: "page", languages: [{ tag: "de-DE", ready: true }, { tag: "en-US", ready: true }] }),
        start: async (request: SpeechRequest, onEvent: (event: SpeechEvent) => void) => {
          fake.starts.push({ purpose: request.purpose, language: request.language });
          hear = onEvent;
        },
        audio: () => {
          fake.chunks++;
        },
        stop: async () => {
          fake.stops++;
          hear = null;
        },
        cancel: () => {
          hear = null;
        },
      },
    };
    Object.assign(window, { FlowplanApp: app });
  });
}
const speech = (page: Page) =>
  page.evaluate(() => {
    const w: Window & { __speech?: Fake } = window;
    if (w.__speech === undefined) throw new Error("Missing __speech");
    return { starts: w.__speech.starts, stops: w.__speech.stops, chunks: w.__speech.chunks };
  });
const say = (page: Page, event: SpeechEvent) =>
  page.evaluate((heard) => {
    const w: Window & { __speech?: Fake } = window;
    if (w.__speech === undefined) throw new Error("Missing __speech");
    w.__speech.say(heard);
  }, event);

function database() {
  const dataDir = process.env.FLOWPLAN_DATA_DIR || "";
  if (!dataDir.startsWith("/tmp/")) throw new Error("This spec writes accounts into the server's database: it needs a throwaway data directory under /tmp.");
  const db = new DatabaseSync(join(dataDir, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  return db;
}
async function person(browser: Browser, db: DatabaseSync, name: string, workspace: string, role: string, options: { bridge?: boolean } = {}) {
  const uid = randomUUID();
  const token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,settings_level) VALUES(?,?,?,?,?,'expert')").run(uid, uid, name, `${uid}@test.invalid`, Date.now());
  db.prepare("INSERT INTO members VALUES(?,?,?)").run(workspace, uid, role);
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  const context = await browser.newContext({
    locale: "de-DE",
    viewport: { width: 1440, height: 1000 },
    permissions: ["microphone", "camera"],
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin }]);
  const page = await context.newPage();
  if (options.bridge) await stubBridge(page);
  // Everything this tab sends to the call's captions.
  const sent: JsonValue[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === "/api/calls/caption") sent.push(parsedJson.parse(r.postDataJSON()));
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { id: uid, page, context, sent, errors };
}
type Person = Awaited<ReturnType<typeof person>>;
// A workspace of its own with calls on, Ada (with the bridge) and Ben.
async function team(browser: Browser) {
  // The server creates its tables on the first request.
  const first = await browser.newContext();
  await first.request.get(`${origin}/api/bootstrap`);
  await first.close();
  const db = database();
  const workspace = randomUUID();
  const space = randomUUID();
  db.prepare("INSERT INTO workspaces(id,name) VALUES(?,?)").run(workspace, `Untertitel ${workspace.slice(0, 6)}`);
  const ada = await person(browser, db, "Ada Gerät", workspace, "owner", { bridge: true });
  const ben = await person(browser, db, "Ben Browser", workspace, "editor");
  db.prepare("UPDATE workspaces SET created_by=? WHERE id=?").run(ada.id, workspace);
  db.prepare("INSERT INTO spaces(id,workspace_id,name,visibility,owner_id) VALUES(?,?,?,?,?)").run(space, workspace, "Allgemein", "team", ada.id);
  await command(ada, { action: "workspace.modules", workspaceId: workspace, turnOn: ["calls"] });
  return { db, workspace, space, ada, ben, close: async () => (await ada.context.close(), await ben.context.close(), db.close()) };
}
async function command(who: Person, data: JsonMembers) {
  const r = await who.page.request.post(`${origin}/api/command`, { data, headers: { origin } });
  expect(r.ok(), await r.text()).toBe(true);
  return await r.json();
}
const panelOf = (who: Person) => who.page.locator(".side-panel-call");
const captionsBar = (who: Person) => panelOf(who).getByRole("status", { name: "Untertitel", exact: true });
const captionLines = (who: Person) => panelOf(who).getByRole("list", { name: "Untertitel", exact: true });
async function join_(who: Person, pageId: string, button: string) {
  if (!who.page.url().includes(pageId)) await who.page.goto(`${origin}/#page=${pageId}`);
  await who.page.getByRole("button", { name: button }).click({ timeout: 30_000 });
  await panelOf(who).getByRole("button", { name: "Direkt beitreten" }).click({ timeout: 15_000 });
}
async function captionsOn(who: Person) {
  await panelOf(who).getByRole("tab", { name: "Werkzeuge" }).click();
  // Not check(): the box follows the call's state from the server.
  const box = panelOf(who).getByRole("checkbox", { name: "Live-Untertitel für alle" });
  await expect(box).toBeEnabled({ timeout: 15_000 });
  await box.click();
  await expect(box).toBeChecked();
}
const micOn = (who: Person) => panelOf(who).getByRole("button", { name: "Mikrofon an", exact: true }).click();

test("captions from the device: text to everyone, no sound to the server, mute, failure and another try", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "The same call screen on phones.");
  const { ada, ben, workspace, space, close } = await team(browser);
  try {
    const doc = await command(ada, { action: "page.create", workspaceId: workspace, spaceId: space, title: "Runde" });
    await join_(ada, doc.id, "Anruf starten");
    // Alone already: nobody's joining later tells her tab that it can.
    await panelOf(ada).getByRole("tab", { name: "Werkzeuge" }).click();
    await expect(panelOf(ada).getByRole("checkbox", { name: "Live-Untertitel für alle" })).toBeEnabled({ timeout: 15_000 });
    await join_(ben, doc.id, "Anruf läuft – beitreten");
    await expect(panelOf(ada).locator(".call-tile")).toHaveCount(2, { timeout: 15_000 });
    // No Whisper on this server: Ada's device makes captions possible, and
    // anyone may switch them on.
    await captionsOn(ben);
    await expect(captionsBar(ada)).toContainText("Untertitel an");
    expect((await speech(ada.page)).starts).toEqual([]);
    await micOn(ada);
    await expect.poll(async () => (await speech(ada.page)).starts).toEqual([{ purpose: "captions", language: "de-DE" }]);
    // The page's microphone reaches the shell.
    await expect.poll(async () => (await speech(ada.page)).chunks, { timeout: 15_000 }).toBeGreaterThan(5);
    await say(ada.page, { type: "partial", text: "Willkommen zur" });
    await say(ada.page, { type: "final", text: "Willkommen zur <b>Runde</b>." });
    for (const who of [ada, ben]) {
      await expect(captionLines(who)).toContainText("Ada Gerät");
      await expect(captionLines(who)).toContainText("Willkommen zur <b>Runde</b>.");
    }
    expect(ada.sent.length).toBeGreaterThan(0);
    for (const body of ada.sent) expect(body).not.toHaveProperty("audio");
    // Ben speaks in a browser: nobody recognises him, and it says so.
    await micOn(ben);
    await expect(panelOf(ben).locator(".call-caption-notes")).toContainText("Von dir gibt es keine Untertitel.");
    await expect(panelOf(ada).locator(".call-caption-notes")).toContainText("Keine Untertitel von: Ben Browser");
    expect(ben.sent).toEqual([]);
    // Muted: the recognition stops; unmuted: a new one.
    await panelOf(ada).getByRole("button", { name: "Stummschalten", exact: true }).click();
    await expect.poll(async () => (await speech(ada.page)).stops).toBe(1);
    await micOn(ada);
    await expect.poll(async () => (await speech(ada.page)).starts.length).toBe(2);
    // It gives up: said plainly, with another try.
    await say(ada.page, { type: "error", code: "unavailable" });
    await expect(panelOf(ada).locator(".call-caption-notes")).toContainText("Die Spracherkennung auf diesem Gerät ist ausgefallen.");
    await panelOf(ada).locator(".call-caption-notes").getByRole("button", { name: "Erneut versuchen" }).click();
    await expect.poll(async () => (await speech(ada.page)).starts.length).toBe(3);
    expect([...ada.errors, ...ben.errors]).toEqual([]);
  } finally {
    await close();
  }
});

async function setUpKeys(page: Page, passphrase: string) {
  const dialog = page.getByRole("dialog", { name: "Verschlüsselung einrichten" });
  await dialog.getByLabel("Passphrase", { exact: true }).fill(passphrase);
  await dialog.getByLabel("Passphrase wiederholen").fill(passphrase);
  await dialog.getByRole("button", { name: "Weiter" }).click();
  await expect(dialog.getByTestId("recovery-key")).toBeVisible({ timeout: 20_000 });
  await dialog.getByRole("checkbox", { name: /sicher aufbewahrt/ }).check();
  await dialog.getByRole("button", { name: "Einrichtung abschließen" }).click();
  await expect(dialog).toBeHidden();
}

test("an encrypted space: the server passes on encrypted lines only", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "The same call screen on phones.");
  const { db, ada, ben, workspace, close } = await team(browser);
  try {
    await ben.page.goto(`${origin}/#settings/account`);
    await ben.page.getByRole("button", { name: "Verschlüsselung einrichten" }).click();
    await setUpKeys(ben.page, "ben sein langer satz");
    await ada.page.goto(`${origin}/`);
    await ada.page.locator(".add-space").click();
    const create = ada.page.getByRole("dialog", { name: "Bereich hinzufügen" });
    await create.getByLabel("Name").fill("Tresor");
    await create.getByRole("checkbox", { name: "Verschlüsselter Bereich" }).check();
    await create.getByRole("button", { name: "Bereich erstellen" }).click();
    await setUpKeys(ada.page, "ada ihr langer satz");
    await create.getByRole("button", { name: "Bereich erstellen" }).click();
    await expect(create).toBeHidden();
    const vault = z.object({ id: z.string() }).parse(db.prepare("SELECT id FROM spaces WHERE workspace_id=? AND name='Tresor'").get(workspace));
    const doc = await command(ada, { action: "page.create", workspaceId: workspace, spaceId: vault.id, title: "Vertraulich" });
    await ada.page.getByRole("button", { name: "Mitglieder und Schlüssel von Tresor" }).click();
    const members = ada.page.getByRole("dialog", { name: "Mitglieder und Schlüssel" });
    await members.locator("li").filter({ hasText: "Ben Browser" }).getByRole("button", { name: "Schlüssel geben" }).click();
    await expect(members.locator("ul.e2ee-members").first().locator("li").filter({ hasText: "Ben Browser" })).toBeVisible();
    await ada.page.keyboard.press("Escape");

    await join_(ada, doc.id, "Anruf starten");
    await join_(ben, doc.id, "Anruf läuft – beitreten");
    await expect(panelOf(ada).locator(".call-tile")).toHaveCount(2, { timeout: 15_000 });
    await captionsOn(ada);
    await expect(panelOf(ben).locator(".call-caption-notes")).toContainText("Ende-zu-Ende-verschlüsselt");
    await micOn(ada);
    await expect.poll(async () => (await speech(ada.page)).starts.length).toBe(1);
    await say(ada.page, { type: "final", text: "Das bleibt unter uns 4711." });
    await expect(captionLines(ben)).toContainText("Das bleibt unter uns 4711.");
    await expect(captionLines(ada)).toContainText("Das bleibt unter uns 4711.");
    expect(ada.sent.length).toBeGreaterThan(0);
    for (const body of ada.sent) {
      expect(body).toHaveProperty("cipher");
      expect(body).not.toHaveProperty("text");
      expect(body).not.toHaveProperty("audio");
      expect(JSON.stringify(body)).not.toContain("4711");
    }
    // Ben's browser recognises nothing: no captions of him, no sound sent.
    await micOn(ben);
    await expect(panelOf(ben).locator(".call-caption-notes")).toContainText("Von dir gibt es keine Untertitel.");
    expect(ben.sent).toEqual([]);
    expect([...ada.errors, ...ben.errors]).toEqual([]);
  } finally {
    await close();
  }
});

test("a voice note gets its text from the device, without speech recognition on the server", async ({ browser }, info) => {
  test.skip(info.project.name !== "desktop", "Same recorder on mobile.");
  const { ada, workspace, space, close } = await team(browser);
  try {
    const doc = await command(ada, { action: "page.create", workspaceId: workspace, spaceId: space, title: "Notiz" });
    await ada.page.goto(`${origin}/#page=${doc.id}`);
    const editor = ada.page.getByLabel("Dokumentinhalt", { exact: true });
    await editor.click();
    await ada.page.keyboard.type("/sprachnotiz");
    await ada.page.keyboard.press("Enter");
    const dialog = ada.page.getByRole("dialog", { name: "Sprachnotiz" });
    await dialog.getByRole("button", { name: "Aufnahme starten" }).click();
    await expect.poll(async () => (await speech(ada.page)).starts).toEqual([{ purpose: "transcript", language: "de-DE" }]);
    await expect.poll(async () => (await speech(ada.page)).chunks, { timeout: 15_000 }).toBeGreaterThan(5);
    await say(ada.page, { type: "final", text: "Milch und Brot kaufen.", start: 200, end: 900 });
    await dialog.getByRole("button", { name: "Aufnahme beenden" }).click();
    await expect(dialog).toContainText("Der Text wurde auf diesem Gerät erkannt.");
    await dialog.getByRole("button", { name: "Einfügen" }).click();
    await expect(editor.locator("audio")).toBeVisible();
    await expect(editor).toContainText("Milch und Brot kaufen.");
    expect(ada.errors).toEqual([]);
  } finally {
    await close();
  }
});
