import { parsedJson } from "../../modules/shared/json-value";
import { z } from "zod";
import { test, expect, type Browser, type Page, type TestInfo } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { decodeSetupConfig, encodeSetupConfig, setupCodeOf, type SetupConfig } from "../../modules/feature-modules/feature-assistant/setup-link";
import { TOTAL_BLOCKS, onCount } from "../../modules/feature-modules/feature-assistant";
import { openPasswordForm } from "./sign-in-form";
import { animationsDone } from "./frame-signals";
import type { JsonValue } from "../../modules/shared/json-value";

// #839: the setup link "#setup?config=v1.…" – a proposal of the feature
// assistant carried in the link (modules/feature-modules/feature-assistant/setup-link.ts).
//
// Test plan
//   1. An administrator opens a link (desktop and phone): the address loses
//      the link at once; "Was braucht deine Instanz?" opens at the
//      proposal under the banner "Vorschlag aus einem Link – prüfe ihn …"
//      with its source and what was left out (an unknown block); the cards
//      follow the link (with what needs a block), "Für alle abschalten" is
//      chosen, the protective settings are unticked lines. Opening and
//      "Abbrechen" change nothing (the instance's settings are compared).
//      Opened again: one line ticked, "Übernehmen", the question "… für die
//      ganze Instanz ausschalten?" – then exactly the link's blocks and the
//      ticked setting are saved, the unticked one is not.
//   2. "Als Link kopieren" in the link's proposal: the link shown and in
//      the clipboard decodes to the cards as they are (a switch changed,
//      the ticked line, source "app"), and opened in a new tab it shows the
//      same proposal. "Als Einstellungsdatei herunterladen" saves a
//      flowplan-settings file with the same lists.
//   3. Someone who is no administrator (German and English): the note
//      "Dieser Link richtet eine Instanz ein und ist für Admins gedacht";
//      a link that hides blocks for new accounts offers "Für mich
//      ausblenden" with the blocks (and what needs them) – only the
//      person's own list changes, the instance stays. A link that switches
//      off for everyone has nothing to offer.
//   4. Signed out: the sign-in page keeps the link; after signing in with
//      e-mail and password the app opens it (and takes it out of the
//      address).
//   5. A broken link: a clear error, nothing else.
// Screenshots for the review with ASSISTANT_SHOTS (a folder): light and
// dark, desktop and phone (the projects), German and English (3.).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;
const shotsDir = process.env.ASSISTANT_SHOTS || "";
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

function database() {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  return db;
}
function account(name: string, options: { groups?: string[] } = {}) {
  const db = database();
  const uid = randomUUID();
  const token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,email_verified) VALUES(?,?,?,?,?,1)").run(uid, `setup-link:${uid}`, name, `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(options.groups ?? []), Date.now() + 900_000);
  db.close();
  return { uid, token };
}
const isMobile = (info: TestInfo) => info.project.name === "mobile";
async function context(browser: Browser, info: TestInfo, language: "de" | "en" = "de", token?: string) {
  const ctx = await browser.newContext({
    locale: language === "de" ? "de-DE" : "en-GB",
    extraHTTPHeaders: { "Accept-Language": language === "de" ? "de-DE,de;q=0.9" : "en-GB,en;q=0.9" },
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
    acceptDownloads: true,
    ...(isMobile(info) ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 1000 } }),
  });
  if (token) await ctx.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { context: ctx, page, errors };
}
const command = async <Input extends { action: string }>(page: Page, data: Input) => {
  const response = await page.request.post(`${origin}/api/command`, { headers: { origin }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
};
const bootOf = async (page: Page) => await (await page.request.get(`${origin}/api/bootstrap`)).json();
const adminSettings = async (page: Page) => z.record(z.string(), parsedJson.optional()).parse((await (await page.request.get(`${origin}/api/admin`)).json()).settings);
const PROTECTED = ["modulesOff", "modulesDefault", "allowSignup", "publicMinAgeDays", "publicDailyLimit"] as const;
const pick = (settings: Record<string, JsonValue | undefined>) => Object.fromEntries(PROTECTED.map((k) => [k, settings[k]]));
const START = { modulesOff: [], modulesDefault: [], allowSignup: true, publicMinAgeDays: 0, publicDailyLimit: 0 };
// The code of any JSON (as a website or a newer version would write it).
const raw = (value: z.JSONType) => `v1.${Buffer.from(JSON.stringify(value), "utf8").toString("base64url")}`;
const linkTo = (code: string) => `${origin}/#setup?config=${code}`;
// Opened as a link from outside is: a new load of the app with the link
// in its address (a change of the hash alone is covered in 1.; before the
// app has started, the server-rendered page does not listen yet).
const open = async (page: Page, code: string) => {
  await page.goto("about:blank");
  await page.goto(linkTo(code));
};

async function shot(page: Page, info: TestInfo, name: string) {
  if (!shotsDir) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await animationsDone(page);
    await page.screenshot({ path: join(shotsDir, `${name}-${info.project.name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}
// The address no longer carries the link.
const linkGone = async (page: Page) => await expect.poll(() => page.url()).not.toContain("config=");

test("an administrator: the proposal pre-filled from the link, nothing applied before Übernehmen and the question", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const ada = account("Ada Admin", { groups: ["flowplan-admins"] });
  const { context: ctx, page, errors } = await context(browser, info, "de", ada.token);
  let before: Record<string, JsonValue | undefined> | null = null;
  try {
    await page.goto(`${origin}/`);
    await expect(page.locator(".sidebar").first()).toBeAttached({ timeout: LOAD });
    before = pick(await adminSettings(page));
    await command(page, { action: "admin.settings", settings: START });
    const code = raw({
      level: "instance-off",
      off: ["flashcards", "views", "hologram-notes"],
      settings: { allowSignup: false, publicDailyLimit: 10 },
      answers: { purpose: ["work"] },
      source: "website",
    });
    await page.goto("about:blank");
    await page.goto(linkTo(code));
    const assistant = page.getByRole("dialog", { name: "Was braucht deine Instanz?" });
    await expect(assistant).toBeVisible({ timeout: LOAD });
    await linkGone(page);
    const banner = assistant.getByRole("note");
    await expect(banner).toContainText("Vorschlag aus einem Link – prüfe ihn, bevor du ihn übernimmst.");
    await expect(banner).toContainText("Quelle: flowplan.org-Konfigurator");
    await expect(banner).toContainText("Unbekannte Funktion „hologram-notes“ – ausgelassen");
    // At the proposal, not the first question.
    await expect(assistant.locator(".assistant-count", { hasText: "Vorschlag" })).toBeVisible();
    await expect(assistant.getByRole("radio", { name: /Für alle abschalten/ })).toBeChecked();
    await expect(assistant.getByRole("switch", { name: "Lernkarten", exact: true })).not.toBeChecked();
    await expect(assistant.getByRole("switch", { name: "Weitere Ansichten", exact: true })).not.toBeChecked();
    await expect(assistant.getByRole("switch", { name: "Kalender-Abgleich", exact: true })).not.toBeChecked();
    await expect(assistant.getByRole("switch", { name: "KI", exact: true })).toBeChecked();
    await expect(assistant.getByText("Im Link ausgeschaltet").first()).toBeVisible();
    // Flashcards and views off, with what needs them.
    const on = onCount({ instanceOff: ["flashcards", "views"] });
    expect(on).toBe(TOTAL_BLOCKS - 3);
    await expect(assistant.getByRole("status").filter({ hasText: `${on} von ${TOTAL_BLOCKS} Funktionen auf dieser Instanz` })).toBeVisible();
    const checklist = assistant.getByRole("group", { name: "Schutz-Einstellungen" });
    await expect(checklist.getByRole("checkbox")).toHaveCount(2);
    for (const box of await checklist.getByRole("checkbox").all()) await expect(box).not.toBeChecked();
    await shot(page, info, "839-admin-link");
    await banner.scrollIntoViewIfNeeded();
    // Opening changed nothing; "Abbrechen" neither.
    expect(pick(await adminSettings(page))).toEqual(pick({ ...START }));
    await assistant.getByRole("button", { name: "Abbrechen" }).click();
    await expect(assistant).toBeHidden();
    expect(pick(await adminSettings(page))).toEqual(pick({ ...START }));

    // Again: one line ticked, applied with the question.
    await page.goto(linkTo(code));
    await expect(assistant).toBeVisible({ timeout: LOAD });
    await linkGone(page);
    await checklist.getByRole("checkbox", { name: /Höchstens 10 öffentliche Links/ }).check();
    await assistant.getByRole("button", { name: "Übernehmen" }).click();
    const ask = page.getByRole("alertdialog");
    await expect(ask).toContainText("Funktionen für die ganze Instanz ausschalten?");
    await shot(page, info, "839-admin-link-confirm");
    expect(pick(await adminSettings(page)), "nothing before the answer").toEqual(pick({ ...START }));
    await ask.getByRole("button", { name: "Ausschalten" }).click();
    await expect(assistant).toBeHidden();
    await expect.poll(async () => pick(await adminSettings(page))).toEqual(
      pick({ ...START, modulesOff: ["flashcards", "views", "calendar"], publicDailyLimit: 10 }),
    );
    expect(errors).toEqual([]);
  } finally {
    if (before) await page.request.post(`${origin}/api/command`, { headers: { origin }, data: { action: "admin.settings", settings: before } });
    await ctx.close();
  }
});

test("Als Link kopieren: the link round-trips into the same proposal; the settings file has the same lists", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const olga = account("Olga Admin", { groups: ["flowplan-admins"] });
  const { context: ctx, page, errors } = await context(browser, info, "de", olga.token);
  let before: Record<string, JsonValue | undefined> | null = null;
  try {
    if (!isMobile(info)) await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
    await page.goto(`${origin}/`);
    await expect(page.locator(".sidebar").first()).toBeAttached({ timeout: LOAD });
    before = pick(await adminSettings(page));
    await command(page, { action: "admin.settings", settings: START });
    const config: SetupConfig = { level: "default-hidden", off: ["whiteboards"], settings: { allowSignup: false, publicMinAgeDays: 7 }, answers: { team: ["alone"] }, source: "mcp" };
    await page.goto("about:blank");
    await page.goto(linkTo(encodeSetupConfig(config)));
    const assistant = page.getByRole("dialog", { name: "Was braucht deine Instanz?" });
    await expect(assistant).toBeVisible({ timeout: LOAD });
    await expect(assistant.getByRole("note")).toContainText("Quelle: ein KI-Assistent über MCP");
    await expect(assistant.getByRole("radio", { name: /Nur für neue Konten ausblenden/ })).toBeChecked();
    // Adjusted: journal off as well, the age limit ticked.
    await assistant.getByRole("switch", { name: "Journal", exact: true }).click();
    await assistant.getByRole("group", { name: "Schutz-Einstellungen" }).getByRole("checkbox", { name: /Veröffentlichen erst 7 Tage/ }).check();
    await assistant.getByRole("button", { name: "Als Link kopieren" }).click();
    const field = assistant.getByRole("textbox", { name: "Einrichtungslink" });
    await expect(field).toBeVisible();
    const link = await field.inputValue();
    expect(link.startsWith(`${origin}/#setup?config=v1.`)).toBe(true);
    if (!isMobile(info)) {
      await expect(assistant.getByText("Link kopiert – wer ihn als Admin öffnet, sieht diesen Vorschlag zum Prüfen.")).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
    }
    await shot(page, info, "839-admin-export");
    const back = decodeSetupConfig(setupCodeOf(new URL(link).hash)!);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    // The instance allows sign-up and "closed" stayed unticked: not part of
    // what the instance would have. The ticked age limit is.
    expect(back.config).toEqual({ level: "default-hidden", off: ["whiteboards", "journal"], settings: { publicMinAgeDays: 7 }, answers: { team: ["alone"] }, source: "app" });
    // The settings file: the same lists.
    const download = page.waitForEvent("download");
    await assistant.getByRole("button", { name: "Als Einstellungsdatei herunterladen" }).click();
    const file = JSON.parse(readFileSync((await (await download).path())!, "utf8"));
    expect(file.format).toBe("flowplan-settings");
    expect(file.instance).toEqual({ modulesDefault: ["whiteboards", "journal"], publicMinAgeDays: 7 });
    // Nothing applied by exporting.
    expect(pick(await adminSettings(page))).toEqual(pick({ ...START }));
    await assistant.getByRole("button", { name: "Abbrechen" }).click();

    // The copied link opened in a new tab: the same proposal.
    const second = await ctx.newPage();
    await second.goto(link);
    const again = second.getByRole("dialog", { name: "Was braucht deine Instanz?" });
    await expect(again).toBeVisible({ timeout: LOAD });
    await linkGone(second);
    await expect(again.getByRole("note")).toContainText("Quelle: der Funktionsassistent einer K-Note-Instanz");
    await expect(again.getByRole("switch", { name: "Journal", exact: true })).not.toBeChecked();
    await expect(again.getByRole("switch", { name: "Whiteboards", exact: true })).not.toBeChecked();
    await expect(again.getByRole("switch", { name: "Lernkarten", exact: true })).toBeChecked();
    await expect(again.getByRole("group", { name: "Schutz-Einstellungen" }).getByRole("checkbox")).toHaveCount(1);
    expect(errors).toEqual([]);
  } finally {
    if (before) await page.request.post(`${origin}/api/command`, { headers: { origin }, data: { action: "admin.settings", settings: before } });
    await ctx.close();
  }
});

for (const language of ["de", "en"] as const)
  test(`someone who is no administrator (${language}): the note, and hiding the proposal's blocks for themselves only`, async ({ browser }, info) => {
    test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
    const mia = account(language === "de" ? "Mia Mitglied" : "Mia Member");
    const { context: ctx, page, errors } = await context(browser, info, language, mia.token);
    const say = (de: string, en: string) => (language === "de" ? de : en);
    try {
      await page.goto(`${origin}/`);
      await expect(page.locator(".sidebar").first()).toBeAttached({ timeout: LOAD });
      await command(page, { action: "profile.modules", hidden: ["ai"] });
      const instanceBefore = z.looseObject({ off: z.array(z.string()).optional(), standard: z.array(z.string()) }).parse((await bootOf(page)).modules);
      await open(page, encodeSetupConfig({ level: "default-hidden", off: ["flashcards", "views"], settings: { allowSignup: false }, answers: {}, source: "website" }));
      const dialog = page.getByRole("dialog", { name: say("Einrichtungslink", "Setup link") });
      await expect(dialog).toBeVisible({ timeout: LOAD });
      await linkGone(page);
      await expect(dialog).toContainText(say("Dieser Link richtet eine Instanz ein und ist für Admins gedacht.", "This link sets up an instance and is meant for administrators."));
      await expect(dialog).toContainText(say("Quelle: flowplan.org-Konfigurator", "Source: flowplan.org configurator"));
      const list = dialog.getByRole("list", { name: say("Für dich ausblenden", "Hide for you") });
      await expect(list.getByRole("listitem")).toHaveText([say("Lernkarten", "Flashcards"), say("Weitere Ansichten", "More views"), say("Kalender-Abgleich", "Calendar sync")]);
      // No assistant for the instance, no administration.
      await expect(page.getByRole("dialog", { name: say("Was braucht deine Instanz?", "What does your instance need?") })).toHaveCount(0);
      await shot(page, info, `839-member-note-${language}`);
      await dialog.getByRole("button", { name: say("Für mich ausblenden", "Hide for me") }).click();
      // The starter content has a board: asked first, as in Settings → Funktionen.
      const ask = page.getByRole("alertdialog");
      await expect(ask).toContainText(say("Datenbank mit weiteren Ansichten – „Weitere Ansichten“ trotzdem ausblenden?", "database with more views – hide “More views” anyway?"));
      await shot(page, info, `839-member-content-${language}`);
      await ask.getByRole("button", { name: say("Ausblenden", "Hide"), exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect.poll(async () => z.looseObject({ hidden: z.array(z.string()) }).parse((await bootOf(page)).modules).hidden).toEqual(["flashcards", "ai", "views", "calendar"]);
      const after = z.looseObject({ off: z.array(z.string()).optional(), standard: z.array(z.string()), own: z.boolean() }).parse((await bootOf(page)).modules);
      expect([after.off, after.standard, after.own]).toEqual([instanceBefore.off, instanceBefore.standard, true]);

      // Opened again: nothing left to hide. A link for everyone: nothing to offer.
      await open(page, encodeSetupConfig({ level: "default-hidden", off: ["flashcards"], settings: {}, answers: {} }));
      await expect(dialog).toContainText(say("Was der Link für neue Konten ausblendet, ist für dich schon ausgeblendet.", "What the link hides for new accounts is hidden for you already."), { timeout: LOAD });
      await dialog.locator(".modal-actions").getByRole("button", { name: say("Schließen", "Close") }).click();
      await open(page, encodeSetupConfig({ level: "instance-off", off: ["whiteboards"], settings: {}, answers: {} }));
      await expect(dialog).toContainText(say("Dieser Link richtet eine Instanz ein", "This link sets up an instance"), { timeout: LOAD });
      await expect(dialog.getByRole("button", { name: say("Für mich ausblenden", "Hide for me") })).toHaveCount(0);
      await shot(page, info, `839-member-instance-off-${language}`);
      await dialog.locator(".modal-actions").getByRole("button", { name: say("Schließen", "Close") }).click();
      expect(z.looseObject({ hidden: z.array(z.string()) }).parse((await bootOf(page)).modules).hidden).toEqual(["flashcards", "ai", "views", "calendar"]);
      expect(errors).toEqual([]);
    } finally {
      await ctx.close();
    }
  });

test("signed out: the link waits for the sign-in and opens afterwards", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(isMobile(info), "One run covers the redirect.");
  const email = `setup-link-${Date.now()}@example.test`;
  const password = "ein-langes-passwort";
  const db = database();
  const signup = (on: boolean) =>
    db.prepare("INSERT INTO instance_settings(key,value) VALUES('allowSignup',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(on));
  const signupBefore = z.looseObject({ value: z.string().optional() }).optional().parse(db.prepare("SELECT value FROM instance_settings WHERE key='allowSignup'").get())?.value ?? "false";
  // The instance is set up already (otherwise the account would be its first).
  db.prepare("INSERT OR IGNORE INTO users(id,subject,name,email) VALUES(?,?,?,?)").run("00000000-0000-4000-8000-0000000000aa", "seed:existing", "Bestehend", "existing@example.test");
  const setup = await browser.newContext();
  try {
    signup(true);
    const registered = await setup.request.post(`${origin}/api/auth/register`, { headers: { origin }, data: { name: "Sina Später", email, password } });
    expect(registered.ok(), await registered.text()).toBe(true);
  } finally {
    db.prepare("UPDATE instance_settings SET value=? WHERE key='allowSignup'").run(signupBefore);
    await setup.close();
  }
  db.prepare("UPDATE users SET onboarded_at=?,email_verified=1 WHERE email=?").run(Date.now(), email);
  db.close();
  const { context: ctx, page, errors } = await context(browser, info, "de");
  try {
    const code = encodeSetupConfig({ level: "default-hidden", off: ["flashcards"], settings: {}, answers: {} });
    await page.goto(linkTo(code));
    await openPasswordForm(page);
    // The link is still in the address of the sign-in page.
    expect(page.url()).toContain(`config=${code}`);
    await page.locator("input[name=email]").fill(email);
    await page.locator("input[name=password]").fill(password);
    await page.locator("input[name=password]").press("Enter");
    const dialog = page.getByRole("dialog", { name: "Einrichtungslink" });
    await expect(dialog).toBeVisible({ timeout: LOAD });
    await expect(dialog).toContainText("Dieser Link richtet eine Instanz ein und ist für Admins gedacht.");
    await linkGone(page);
    expect(errors).toEqual([]);
  } finally {
    await ctx.close();
  }
});

test("a broken link: a clear error and nothing else", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const ada = account("Bea Admin", { groups: ["flowplan-admins"] });
  const { context: ctx, page, errors } = await context(browser, info, "de", ada.token);
  try {
    await page.goto(`${origin}/`);
    await expect(page.locator(".sidebar").first()).toBeAttached({ timeout: LOAD });
    const dialog = page.getByRole("dialog", { name: "Einrichtungslink" });
    const secret = "sk-123";
    for (const [code, text] of [
      [raw({ level: "default-hidden", apiKey: secret }), "Dieser Einrichtungslink enthält ein Feld für ein Geheimnis („apiKey“)."],
      [`v2.${Buffer.from("{}").toString("base64url")}`, "Dieser Einrichtungslink stammt aus einer neueren K-Note-Version (Format v2). Aktualisiere K-Note, um ihn zu öffnen."],
      ["v1.%%%", "Dieser Einrichtungslink ist beschädigt"],
      [`v1.${"A".repeat(2100)}`, "Dieser Einrichtungslink ist zu lang (höchstens 2048 Zeichen)"],
    ] as const) {
      await open(page, code);
      await expect(dialog.getByRole("alert")).toContainText(text, { timeout: LOAD });
      await expect(dialog).not.toContainText(secret);
      await linkGone(page);
      await expect(page.getByRole("dialog", { name: "Was braucht deine Instanz?" })).toHaveCount(0);
      if (code.includes("v2.")) await shot(page, info, "839-broken-link");
      await dialog.locator(".modal-actions").getByRole("button", { name: "Schließen" }).click();
      await expect(dialog).toBeHidden();
    }
    expect(errors).toEqual([]);
  } finally {
    await ctx.close();
  }
});
