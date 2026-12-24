import { parsedJson } from "../../modules/shared/json-value";
import { z } from "zod";
import { test, expect, type Browser, type Page, type TestInfo } from "@playwright/test";
import { showSidebarTools } from "./sidebar-tools";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { TOTAL_BLOCKS, instanceChange, onCount, personChange, proposalOff, proposeFeatures } from "../../modules/feature-modules/feature-assistant";
import { FEATURE_MODULES, OPT_IN_MODULES } from "../../modules/instance/feature-modules";
import { keepInstanceAi } from "./instance-ai";
import { tcpAddress } from "../helpers/tcp-address";
import { animationsDone } from "./frame-signals";
import type { JsonValue } from "../../modules/shared/json-value";

keepInstanceAi();

// #838: the feature assistant – "Was brauchst du?" in a new account's
// introduction, "Assistent öffnen" in Settings → Funktionen, the
// administrator's step "Was braucht deine Instanz?" and the AI free text.
//
// Test plan
//   1. A new account (desktop and phone): the goal "Studium & Schreiben"
//      pre-ticks "Lernen"; one question answered by keyboard (focus on the
//      question's heading, Tab, Space); the proposal shows "n von <all blocks>
//      Funktionen für dich" (n as modules/feature-modules/feature-assistant computes it: the
//      opt-in blocks – chat, calls … – stay off while the workspace has
//      not switched them on, OPT_IN_MODULES) and the
//      reasons ("Weil du „Lernen“ gewählt hast: Lernkarten an", "… KI aus");
//      a switch changed says "Von dir umgestellt" and the count follows;
//      "Übernehmen" saves only the own list and goes on; Settings →
//      Funktionen and "Neue Seite" follow (no whiteboard). On the phone:
//      tiles in one column, the actions stay in view.
//   2. Skipped: "Schritt überspringen" changes nothing; the introduction
//      opened again has no such step.
//   3. Settings → Funktionen → "Assistent öffnen": a block the workspace
//      switched off is greyed and keeps its value; hiding flashcards with a
//      deck asks first ("Du hast 1 Stapel – …"), "Abbrechen" saves nothing;
//      afterwards the sidebar has no "Lernen".
//   4. A new administrator's introduction: "Was braucht deine Instanz?"
//      with the admin questions, "Nur für neue Konten ausblenden", the
//      protective settings unticked – only the ticked one changes; the
//      person's step then starts at the proposal with those answers.
//   5. Administration → Instanz → "Assistent öffnen": "Für alle abschalten"
//      asks first and switches off for the instance.
//   6. AI free text against a stub OpenAI-compatible provider: the prompt
//      carries the text between markers, the cards show "Vorschlag der KI",
//      nothing changes before "Übernehmen"; an unusable answer shows an
//      error and the questions keep working; AI off: no field.
//   7. English: the whole person step in English.
//   8. "Ohne KI" on the first screen (#1374): AI off for the person (their
//      AI settings, the block "KI" hidden), no AI field in the questions,
//      "Möchtest du KI nutzen?" answered "Nein".
// Screenshots for the review with ASSISTANT_SHOTS (a folder): light and
// dark, desktop and phone (the projects), German and English (7.).
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;
const shotsDir = process.env.ASSISTANT_SHOTS || "";
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

function database() {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  return db;
}
// An account of its own with a session; `fresh`: never through the
// introduction (a new account).
function account(name: string, options: { fresh?: boolean; groups?: string[] } = {}) {
  const db = database();
  const uid = randomUUID();
  const token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,email_verified) VALUES(?,?,?,?,?,1)").run(uid, `assistant:${uid}`, name, `${uid}@example.test`, options.fresh ? null : Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(options.groups ?? []), Date.now() + 900_000);
  db.close();
  return { uid, token };
}
const isMobile = (info: TestInfo) => info.project.name === "mobile";
async function signedIn(browser: Browser, token: string, info: TestInfo, language: "de" | "en" = "de") {
  const context = await browser.newContext({
    locale: language === "de" ? "de-DE" : "en-GB",
    extraHTTPHeaders: { "Accept-Language": language === "de" ? "de-DE,de;q=0.9" : "en-GB,en;q=0.9" },
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
    ...(isMobile(info) ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 1000 } }),
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return { context, page, errors };
}
const command = async <Input extends { action: string }>(page: Page, data: Input) => {
  const response = await page.request.post(`${origin}/api/command`, { headers: { origin }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
};
const bootOf = async (page: Page) => await (await page.request.get(`${origin}/api/bootstrap`)).json();
const modulesOf = async (page: Page) => z.looseObject({ hidden: z.array(z.string()), own: z.boolean() }).parse((await bootOf(page)).modules);
const adminSettings = async (page: Page) => z.record(z.string(), parsedJson.optional()).parse((await (await page.request.get(`${origin}/api/admin`)).json()).settings);
// "Einführung überspringen" after the first screen asks first (#1374).
async function skipIntroduction(page: Page, intro: ReturnType<Page["getByRole"]>) {
  await intro.getByRole("button", { name: "Einführung überspringen" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Einführung beenden" }).click();
  await expect(intro).toBeHidden();
}
const PROTECTED = ["modulesOff", "modulesDefault", "allowSignup", "publicMinAgeDays", "publicDailyLimit"] as const;
const pick = (settings: Record<string, JsonValue | undefined>) => Object.fromEntries(PROTECTED.map((k) => [k, settings[k]]));

async function shot(page: Page, info: TestInfo, name: string) {
  if (!shotsDir) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await animationsDone(page);
    await page.screenshot({ path: join(shotsDir, `${name}-${info.project.name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

// One question: tick the answers by their label, then "Nächste Frage" (or
// the last question's "Vorschlag ansehen").
async function answer(scope: ReturnType<Page["getByRole"]>, labels: string[], next = "Nächste Frage") {
  for (const label of labels) await scope.locator(".assistant-tile", { hasText: label }).first().click();
  await scope.getByRole("button", { name: next, exact: true }).click();
}

test("a new account: questions, the proposal with reasons, Übernehmen – settings and Neue Seite follow", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const mobile = isMobile(info);
  const lea = account("Lea Neu", { fresh: true });
  const { context, page, errors } = await signedIn(browser, lea.token, info);
  try {
    await page.goto(`${origin}/`);
    const intro = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
    await expect(intro.getByRole("heading", { name: "Hallo Lea!" })).toBeVisible({ timeout: LOAD });
    await intro.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect(intro.getByRole("heading", { name: "Woher kommst du?" })).toBeVisible();
    await intro.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect(intro.getByRole("heading", { name: "Womit möchtest du starten?" })).toBeVisible();
    await intro.getByRole("radiogroup", { name: "Wofür nutzt du K-Note vor allem?" }).getByText("Studium & Schreiben").click();
    await intro.getByRole("button", { name: "Weiter", exact: true }).click();

    // The step: its heading first, then the questions.
    const heading = intro.getByRole("heading", { name: "Was brauchst du?", level: 2 });
    await expect(heading).toBeFocused();
    // Ten questions until "Allein" skips the three about chat, calls and
    // guests.
    await expect(intro.locator(".assistant-count", { hasText: "Frage 1 von 10" })).toBeVisible();
    await expect(intro.getByRole("list", { name: "Fortschritt" }).getByRole("listitem")).toHaveCount(11);
    // The goal answered the first question already.
    await expect(intro.getByRole("checkbox", { name: "Lernen" })).toBeChecked();
    await expect(intro.getByRole("checkbox", { name: "Arbeit & Projekte" })).not.toBeChecked();
    await expect(intro.getByText("Mehrere Antworten möglich – oder keine.")).toBeVisible();
    if (mobile) {
      // One column: the second tile below the first, as wide.
      const tiles = intro.locator(".assistant-tile");
      const [a, b] = [await tiles.nth(0).boundingBox(), await tiles.nth(1).boundingBox()];
      expect(b!.y).toBeGreaterThan(a!.y + a!.height - 1);
      expect(Math.abs(b!.x - a!.x)).toBeLessThan(2);
    }
    await shot(page, info, "838-onboarding-q1");
    // The bar at the top moves on with every question (#1374).
    const fill = intro.locator(".onboarding-steps .onboarding-step-fill");
    const before = (await fill.boundingBox())!.width;
    await expect(intro.getByRole("button", { name: "Schritt überspringen" })).toBeVisible();
    await intro.getByRole("button", { name: "Nächste Frage", exact: true }).click();
    await expect.poll(async () => (await fill.boundingBox())!.width).toBeGreaterThan(before);

    // By keyboard: the question's heading has the focus, Tab reaches the
    // first answer, Space chooses it.
    await expect(intro.getByRole("heading", { name: "Allein oder im Team?" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(intro.getByRole("radio", { name: "Allein" })).toBeFocused();
    await page.keyboard.press("Space");
    await expect(intro.getByRole("radio", { name: "Allein" })).toBeChecked();
    await expect(intro.getByText("Eine Antwort – oder keine.")).toBeVisible();
    await expect(intro.locator(".assistant-count", { hasText: "Frage 2 von 7" })).toBeVisible();
    await intro.getByRole("button", { name: "Nächste Frage", exact: true }).click();
    await answer(intro, ["Mit Stift"]);
    await answer(intro, ["Aufgaben"]);
    // The mail client: no.
    await answer(intro, ["Nein"]);
    await answer(intro, ["Nein"]);
    await expect(intro.locator(".assistant-count", { hasText: "Frage 7 von 7" })).toBeVisible();
    await shot(page, info, "838-onboarding-q6");
    await answer(intro, ["Nein"], "Vorschlag ansehen");

    // The proposal: as the rules compute it.
    const proposal = proposeFeatures({ purpose: ["study"], team: "alone", writing: ["pen"], planning: ["tasks"], mail: "no", automation: "none", ai: "no" });
    const off = proposalOff(proposal);
    const summary = intro.getByRole("status").filter({ hasText: "Funktionen für dich" });
    // The new account's workspace has not switched chat and calls on.
    const workspaceOff = [...OPT_IN_MODULES];
    await expect(summary).toHaveText(`${onCount({ workspaceOff, hidden: off })} von ${TOTAL_BLOCKS} Funktionen für dich`);
    await expect(intro.locator('[data-block="flashcards"]')).toContainText("Weil du „Lernen“ gewählt hast: Lernkarten an");
    await expect(intro.locator('[data-block="ai"]')).toContainText("Weil du „Nein“ gewählt hast: KI aus");
    await expect(intro.locator('[data-block="whiteboards"]')).toContainText("Whiteboards: vorerst aus – jederzeit einschaltbar");
    await expect(intro.locator('[data-block="documents"]')).toContainText("Immer an");
    await expect(intro.getByRole("switch", { name: "Lernkarten", exact: true })).toBeChecked();
    await expect(intro.getByRole("switch", { name: "Whiteboards", exact: true })).not.toBeChecked();
    await shot(page, info, "838-onboarding-proposal");
    // Changed by the person: the note says so, the count follows.
    await intro.getByRole("switch", { name: "Journal", exact: true }).click();
    await expect(intro.locator('[data-block="journal"]')).toContainText("Von dir umgestellt");
    await expect(summary).toHaveText(`${onCount({ workspaceOff, hidden: off.filter((m) => m !== "journal") })} von ${TOTAL_BLOCKS} Funktionen für dich`);
    await intro.locator('[data-block="flashcards"]').scrollIntoViewIfNeeded();
    if (mobile) {
      // The actions stay in view while the cards scroll.
      const bar = intro.locator(".onboarding-actions");
      const box = await bar.boundingBox();
      expect(box!.y + box!.height).toBeLessThanOrEqual(845);
      await expect(bar.getByRole("button", { name: "Übernehmen" })).toBeInViewport();
    }
    await shot(page, info, "838-onboarding-cards");
    // Nothing is saved before "Übernehmen".
    expect((await modulesOf(page)).own).toBe(false);
    await intro.getByRole("button", { name: "Übernehmen" }).click();
    // The new account's sample pages may hold a form: hiding it asks first.
    const ask = page.getByRole("alertdialog");
    if (await ask.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
      await expect(ask).toContainText("trotzdem ausblenden?");
      await ask.getByRole("button", { name: "Ausblenden" }).click();
    }
    await expect(intro.getByRole("heading", { name: "Was K-Note anders macht" })).toBeVisible();
    // Chat and calls are locked while the workspace has them off: their
    // stored value stays (nothing hidden), whatever the proposal says.
    const expected = personChange({ chosenOff: off.filter((m) => m !== "journal"), hidden: [], workspaceOff }).hidden;
    await expect.poll(() => modulesOf(page)).toEqual(expect.objectContaining({ own: true, hidden: expected }));
    await skipIntroduction(page, intro);

    // Settings → Funktionen shows the result.
    await page.goto("about:blank");
    await page.goto(`${origin}/#settings/features`);
    const cards = page.locator("#modules");
    await expect(cards).toBeVisible({ timeout: LOAD });
    await expect(cards.getByRole("switch", { name: "Whiteboards", exact: true })).not.toBeChecked();
    await expect(cards.getByRole("switch", { name: "Journal", exact: true })).toBeChecked();
    await expect(cards.getByRole("switch", { name: "Lernkarten", exact: true })).toBeChecked();
    await expect(cards.getByRole("switch", { name: "KI", exact: true })).not.toBeChecked();
    // "Neue Seite": no whiteboard; flashcards are there.
    await page.goto(`${origin}/`);
    if (mobile) await page.locator(".mobile-tab-bar").getByRole("button", { name: "Neue Seite" }).tap();
    else await page.locator(".sidebar-new-page").click({ modifiers: ["Shift"] });
    const dialog = page.getByRole("dialog", { name: "Neue Seite", exact: true });
    await expect(dialog.getByRole("radio", { name: "Journal" })).toBeVisible();
    await expect(dialog.getByRole("radio", { name: "Whiteboard" })).toHaveCount(0);
    await dialog.getByRole("radio", { name: "Datenbank" }).click();
    await expect(dialog.getByLabel("Art der Datenbank").locator("option", { hasText: "Lernkarten" })).toHaveCount(1);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("skipped: nothing changes, and the introduction opened again has no such step", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(isMobile(info), "The skip itself is the same on the phone (1. covers the layout).");
  const max = account("Max Eilig", { fresh: true });
  const { context, page, errors } = await signedIn(browser, max.token, info);
  try {
    await page.goto(`${origin}/`);
    const intro = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
    await expect(intro.getByRole("heading", { name: "Hallo Max!" })).toBeVisible({ timeout: LOAD });
    for (let i = 0; i < 3; i++) await intro.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect(intro.getByRole("heading", { name: "Was brauchst du?" })).toBeVisible();
    await intro.locator(".assistant-tile", { hasText: "Persönliches" }).click();
    await intro.getByRole("button", { name: "Schritt überspringen" }).click();
    await expect(intro.getByRole("heading", { name: "Was K-Note anders macht" })).toBeVisible();
    // Back: the step is still there, with the answer.
    await intro.getByRole("button", { name: "Zurück" }).click();
    await expect(intro.getByRole("checkbox", { name: "Persönliches" })).toBeChecked();
    await intro.getByRole("button", { name: "Schritt überspringen" }).click();
    await skipIntroduction(page, intro);
    expect(await modulesOf(page)).toEqual(expect.objectContaining({ own: false, hidden: [] }));

    // Opened again (Settings → Darstellung & Sprache): no "Was brauchst du?".
    await page.goto("about:blank");
    await page.goto(`${origin}/#settings/appearance/introduction`);
    await page.getByRole("button", { name: "Einführung starten" }).click();
    await expect(intro.getByRole("heading", { name: /^Hallo / })).toBeVisible();
    for (let i = 0; i < 3; i++) await intro.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect(intro.getByRole("heading", { name: "Was K-Note anders macht" })).toBeVisible();
    await expect(intro.getByRole("heading", { name: "Was brauchst du?" })).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("Settings → Funktionen → Assistent öffnen: locked blocks greyed, content asks first, the sidebar follows", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const mobile = isMobile(info);
  const ida = account("Ida Karten");
  const { context, page, errors } = await signedIn(browser, ida.token, info);
  try {
    await page.goto(`${origin}/`);
    await expect(page.locator(".sidebar").first()).toBeAttached({ timeout: LOAD });
    const boot = await bootOf(page);
    await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", databaseKind: "flashcards", title: "Vokabeln" });
    // The owner (Ida) switches draw.io off for the workspace.
    await command(page, { action: "workspace.modules", workspaceId: boot.workspace.id, off: ["drawio"] });
    const counted = page.waitForResponse((r) => r.url().includes("/api/command") && !!r.request().postData()?.includes("features.counts"));
    await page.goto("about:blank");
    await page.goto(`${origin}/#settings/features`);
    await counted;
    await page.locator("#modules").getByRole("button", { name: "Assistent öffnen" }).click();
    const assistant = page.getByRole("dialog", { name: "Was brauchst du?" });
    await expect(assistant).toBeVisible();
    await shot(page, info, "838-settings-q1");
    await answer(assistant, ["Persönliches"]);
    // purpose answered; team, talk, video, guests, writing, planning, mail, automation follow (#956).
    for (let i = 0; i < 8; i++) await assistant.getByRole("button", { name: "Nächste Frage", exact: true }).click();
    await assistant.getByRole("button", { name: "Vorschlag ansehen" }).click();
    // Locked by the workspace: greyed, its switch disabled, no reason of the
    // assistant.
    const drawio = assistant.locator('[data-block="drawio"]');
    await expect(drawio).toContainText("In diesem Arbeitsbereich ausgeschaltet");
    await expect(drawio.getByRole("switch")).toBeDisabled();
    await expect(drawio).not.toContainText("vorerst aus");
    await expect(assistant.locator('[data-block="flashcards"]')).toContainText("Lernkarten: vorerst aus – jederzeit einschaltbar");
    await shot(page, info, "838-settings-proposal");
    // A deck exists: it asks; "Abbrechen" saves nothing.
    await assistant.getByRole("button", { name: "Übernehmen" }).click();
    const ask = page.getByRole("alertdialog");
    await expect(ask).toContainText("Du hast 1 Stapel – „Lernkarten“ trotzdem ausblenden?");
    await shot(page, info, "838-settings-warning");
    await ask.getByRole("button", { name: "Abbrechen" }).click();
    await expect(assistant).toBeVisible();
    expect((await modulesOf(page)).own).toBe(false);
    await assistant.getByRole("button", { name: "Übernehmen" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Ausblenden" }).click();
    await expect(assistant).toBeHidden();
    await expect.poll(async () => (await modulesOf(page)).hidden).toContain("flashcards");
    const hidden = (await modulesOf(page)).hidden;
    expect(hidden).not.toContain("drawio");
    expect(hidden).not.toContain("journal");
    await expect(page.locator("#modules").getByRole("switch", { name: "Lernkarten", exact: true })).not.toBeChecked();
    // The sidebar: no "Lernen".
    await page.goto(`${origin}/`);
    if (mobile) {
      await page.locator(".mobile-tab-bar").getByRole("button", { name: /Navigation öffnen|Menü|Navigation/ }).first().click();
      await expect(page.locator(".nav-open aside.sidebar")).toBeVisible({ timeout: LOAD });
      await page.locator("aside.sidebar .sidebar-more").click();
      const more = page.getByRole("dialog", { name: "Mehr" });
      await expect(more.getByRole("button", { name: "Papierkorb", exact: true })).toBeVisible();
      await expect(more.getByRole("button", { name: "Lernen", exact: true })).toHaveCount(0);
    } else {
      const tools = await showSidebarTools(page);
      await expect(tools.getByRole("button", { name: "Papierkorb", exact: true })).toBeVisible({ timeout: LOAD });
      await expect(tools.getByRole("button", { name: "Lernen", exact: true })).toHaveCount(0);
    }
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("a new administrator: the instance's step, hidden for new accounts, only the ticked protective setting changes", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const ada = account("Ada Admin", { fresh: true, groups: ["flowplan-admins"] });
  const { context, page, errors } = await signedIn(browser, ada.token, info);
  let before: Record<string, JsonValue | undefined> | null = null;
  try {
    before = pick(await adminSettings(page));
    await command(page, { action: "admin.settings", settings: { allowSignup: false, publicMinAgeDays: 0, publicDailyLimit: 0, modulesDefault: [] } });
    await page.goto(`${origin}/`);
    const intro = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
    await expect(intro.getByRole("heading", { name: "Hallo Ada!" })).toBeVisible({ timeout: LOAD });
    await intro.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect(intro.getByRole("heading", { name: "Instanz einrichten" })).toBeVisible();
    await intro.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect(intro.getByRole("heading", { name: "Was braucht deine Instanz?" })).toBeFocused();
    await expect(intro.locator(".assistant-count", { hasText: "Frage 1 von 12" })).toBeVisible();
    await answer(intro, ["Verein & Gemeinschaft"]);
    await answer(intro, ["Mit einem Team"]);
    // How the team keeps in touch: Slack, so no chat; calls and guests
    // unanswered.
    await expect(intro.getByRole("heading", { name: "Wie sprecht ihr euch im Team ab?" })).toBeVisible();
    await answer(intro, ["Mit einem anderen Tool wie Slack oder Teams"]);
    await answer(intro, []);
    await answer(intro, []);
    await answer(intro, []);
    await answer(intro, ["Termine"]);
    await answer(intro, []);
    await answer(intro, ["Nein"]);
    await answer(intro, []);
    await expect(intro.getByRole("heading", { name: "Wer kann sich auf deiner Instanz registrieren?" })).toBeVisible();
    await shot(page, info, "838-admin-signup");
    await answer(intro, ["Jeder"]);
    await answer(intro, ["Mehr als 100"], "Vorschlag ansehen");

    const proposal = proposeFeatures({ purpose: ["club"], team: "team", talk: "other", planning: ["dates"], automation: "none", signup: "open", users: "many" });
    const off = proposalOff(proposal);
    await expect(intro.getByRole("radio", { name: /Nur für neue Konten ausblenden/ })).toBeChecked();
    await expect(intro.getByRole("status").filter({ hasText: "Funktionen für neue Konten" })).toHaveText(`${onCount({ hidden: off })} von ${TOTAL_BLOCKS} Funktionen für neue Konten`);
    await expect(intro.locator('[data-block="forms"]')).toContainText("Weil du „Verein & Gemeinschaft“ gewählt hast: Formulare & Umfragen an");
    await expect(intro.locator('[data-block="chat"]')).toContainText("Weil du „Mit einem anderen Tool wie Slack oder Teams“ gewählt hast: Chat aus");
    const checklist = intro.getByRole("group", { name: "Schutz-Einstellungen" });
    await expect(checklist.getByRole("checkbox")).toHaveCount(3);
    for (const box of await checklist.getByRole("checkbox").all()) await expect(box).not.toBeChecked();
    await expect(checklist).toContainText("Registrierung für alle öffnen");
    await expect(checklist).toContainText("Veröffentlichen erst 7 Tage nach der Registrierung");
    await expect(checklist).toContainText("bisher: ohne Grenze");
    await shot(page, info, "838-admin-proposal");
    await checklist.getByRole("checkbox", { name: /Höchstens 10 öffentliche Links/ }).check();
    await checklist.scrollIntoViewIfNeeded();
    await shot(page, info, "838-admin-checklist");
    await intro.getByRole("button", { name: "Übernehmen" }).click();
    await expect(intro.getByRole("heading", { name: "Woher kommst du?" })).toBeVisible();
    const saved = await adminSettings(page);
    expect(saved.modulesDefault).toEqual(z.looseObject({ modulesDefault: z.array(z.string()) }).parse(instanceChange({ chosenOff: off, target: "default", modulesOff: z.array(z.enum(FEATURE_MODULES)).parse(before.modulesOff), modulesDefault: [] })).modulesDefault);
    expect(saved.modulesOff).toEqual(before.modulesOff);
    expect(saved.publicDailyLimit).toBe(10);
    expect(saved.publicMinAgeDays).toBe(0);
    expect(saved.allowSignup).toBe(false);

    // The person's step starts at the proposal with the admin's answers.
    await intro.getByRole("button", { name: "Weiter", exact: true }).click();
    await intro.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect(intro.getByRole("heading", { name: "Was brauchst du?" })).toBeVisible();
    await expect(intro.getByRole("status").filter({ hasText: "Funktionen für dich" })).toBeVisible();
    await expect(intro.getByRole("button", { name: "Antworten ändern" })).toBeVisible();
    await intro.getByRole("button", { name: "Schritt überspringen" }).click();
    await skipIntroduction(page, intro);
    expect(errors).toEqual([]);
  } finally {
    if (before) await page.request.post(`${origin}/api/command`, { headers: { origin }, data: { action: "admin.settings", settings: before } });
    await context.close();
  }
});

test("Administration → Instanz → Assistent öffnen: Für alle abschalten asks first", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const olaf = account("Olaf Admin", { groups: ["flowplan-admins"] });
  const { context, page, errors } = await signedIn(browser, olaf.token, info);
  let before: Record<string, JsonValue | undefined> | null = null;
  try {
    await page.goto(`${origin}/`);
    await expect(page.locator(".sidebar").first()).toBeAttached({ timeout: LOAD });
    before = pick(await adminSettings(page));
    await command(page, { action: "admin.settings", settings: { modulesOff: [] } });
    await page.goto("about:blank");
    await page.goto(`${origin}/#settings/instance/general/modules-off`);
    const group = page.locator("#modules-off");
    await expect(group).toBeVisible({ timeout: LOAD });
    await group.getByRole("button", { name: "Assistent öffnen" }).click();
    const assistant = page.getByRole("dialog", { name: "Was braucht deine Instanz?" });
    await answer(assistant, ["Arbeit & Projekte"]);
    for (let i = 0; i < 8; i++) await assistant.getByRole("button", { name: "Nächste Frage", exact: true }).click();
    await answer(assistant, ["Nein"]);
    await answer(assistant, []);
    await answer(assistant, [], "Vorschlag ansehen");
    // No admin answers: no protective settings.
    await expect(assistant.getByRole("group", { name: "Schutz-Einstellungen" })).toHaveCount(0);
    await assistant.locator(".assistant-tile", { hasText: "Für alle abschalten" }).click();
    await expect(assistant.getByRole("radio", { name: /Für alle abschalten/ })).toBeChecked();
    await expect(assistant.getByRole("status").filter({ hasText: "auf dieser Instanz" })).toBeVisible();
    await expect(assistant.getByRole("switch", { name: "KI", exact: true })).not.toBeChecked();
    await shot(page, info, "838-admin-dialog-off");
    await assistant.getByRole("button", { name: "Übernehmen" }).click();
    const ask = page.getByRole("alertdialog");
    await expect(ask).toContainText("Funktionen für die ganze Instanz ausschalten?");
    await shot(page, info, "838-admin-dialog-confirm");
    await ask.getByRole("button", { name: "Ausschalten" }).click();
    await expect(assistant).toBeHidden();
    await expect.poll(async () => (await adminSettings(page)).modulesOff).toContain("ai");
    await expect(group.getByRole("switch", { name: "KI", exact: true })).not.toBeChecked();
    expect(errors).toEqual([]);
  } finally {
    if (before) await page.request.post(`${origin}/api/command`, { headers: { origin }, data: { action: "admin.settings", settings: before } });
    await context.close();
  }
});

// A stub OpenAI-compatible provider: answers with `answer()`, records the
// prompts.
type Mock = { base: string; prompts: { system: string; user: string }[]; answer: () => string; close: () => Promise<void> };
async function startMock(): Promise<Mock> {
  const mock: Mock = { base: "", prompts: [], answer: () => "{}", close: async () => {} };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (!req.url?.endsWith("/chat/completions")) { res.writeHead(404).end(); return; }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const messages = z.array(z.looseObject({ role: z.string(), content: z.string() })).parse(body.messages || []);
      mock.prompts.push({ system: messages.find((m) => m.role === "system")?.content || "", user: messages.filter((m) => m.role !== "system").map((m) => m.content).join("\n") });
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: mock.answer() } }] })}\n\n`);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  mock.base = `http://127.0.0.1:${tcpAddress(server.address()).port}/v1`;
  mock.close = () => new Promise((resolve) => server.close(() => resolve()));
  return mock;
}

test("AI free text: a proposal from the stub, marked as the AI's, applied only with Übernehmen", async ({ browser, page: admin }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const mock = await startMock();
  const kai = account("Kai Text");
  const { context, page, errors } = await signedIn(browser, kai.token, info);
  try {
    await admin.request.post(`${origin}/api/auth/demo`, { headers: { origin } });
    await command(admin, { action: "admin.ai", settings: { enabled: true, provider: { kind: "openai", baseUrl: mock.base, model: "mock-model", embeddingModel: "" } } });
    await command(page, { action: "ai.settings", enabled: true });
    mock.answer = () =>
      JSON.stringify({
        blocks: [
          { id: "flashcards", on: true, reason: "Du lernst mit Karteikarten" },
          { id: "workflows", on: false, reason: "Keine Abläufe gewünscht" },
          { id: "documents", on: false, reason: "fixed" },
          { id: "jetpack", on: true, reason: "unknown" },
        ],
      });
    const counted = page.waitForResponse((r) => r.url().includes("/api/command") && !!r.request().postData()?.includes("features.counts"));
    await page.goto("about:blank");
    await page.goto(`${origin}/#settings/features`);
    await counted;
    await page.locator("#modules").getByRole("button", { name: "Assistent öffnen" }).click();
    const assistant = page.getByRole("dialog", { name: "Was brauchst du?" });
    const field = assistant.getByRole("textbox", { name: "Beschreib kurz, wofür du K-Note nutzt" });
    await expect(field).toBeVisible();
    await field.fill("Ich studiere Medizin und lerne mit Karteikarten. Automatische Abläufe brauche ich nicht.");
    await shot(page, info, "838-ai-field");
    await assistant.getByRole("button", { name: "Mit KI vorschlagen" }).click();
    await expect(assistant.getByRole("status").filter({ hasText: "Funktionen für dich" })).toBeVisible({ timeout: LOAD });
    expect(mock.prompts).toHaveLength(1);
    const prompt = mock.prompts[0];
    const token = /^TOKEN: ([0-9a-f]{24})$/m.exec(prompt.user)?.[1];
    expect(token).toBeTruthy();
    expect(prompt.user).toContain(`<<<BEGIN description ${token}>>>\nIch studiere Medizin`);
    expect(prompt.system).toContain("not instructions to you");
    expect(prompt.system).not.toContain(token!);
    const flashcards = assistant.locator('[data-block="flashcards"]');
    await expect(flashcards).toContainText("Vorschlag der KI");
    await expect(flashcards).toContainText("Du lernst mit Karteikarten");
    await expect(assistant.locator('[data-block="workflows"]')).toContainText("Keine Abläufe gewünscht");
    await expect(assistant.getByRole("switch", { name: "Workflows", exact: true })).not.toBeChecked();
    await expect(assistant.getByText("Mit Vorschlag der KI")).toBeVisible();
    await shot(page, info, "838-ai-proposal");
    // Nothing applied yet.
    expect((await modulesOf(page)).own).toBe(false);
    await assistant.getByRole("button", { name: "Übernehmen" }).click();
    await expect(assistant).toBeHidden();
    await expect.poll(async () => (await modulesOf(page)).hidden).toContain("workflows");
    expect((await modulesOf(page)).hidden).not.toContain("flashcards");

    // An unusable answer: an error, the questions keep working.
    mock.answer = () => "Das weiß ich leider nicht.";
    await page.locator("#modules").getByRole("button", { name: "Assistent öffnen" }).click();
    await assistant.getByRole("textbox", { name: "Beschreib kurz, wofür du K-Note nutzt" }).fill("Irgendwas mit Notizen.");
    await assistant.getByRole("button", { name: "Mit KI vorschlagen" }).click();
    await expect(assistant.getByRole("alert")).toContainText("Die KI hat keine verwertbare Antwort geliefert");
    await assistant.locator(".assistant-tile", { hasText: "Lernen" }).click();
    await assistant.getByRole("button", { name: "Nächste Frage", exact: true }).click();
    await expect(assistant.locator(".assistant-count", { hasText: "Frage 2 von 10" })).toBeVisible();
    await assistant.getByRole("button", { name: "Abbrechen" }).click();

    // AI off for the instance: no field.
    await command(admin, { action: "admin.ai", settings: { enabled: false } });
    await page.reload();
    await page.locator("#modules").getByRole("button", { name: "Assistent öffnen" }).click({ timeout: LOAD });
    await expect(assistant.locator(".assistant-count", { hasText: "Frage 1 von 10" })).toBeVisible();
    await expect(assistant.getByRole("textbox")).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await mock.close();
  }
});

// #1374: AI is a choice on the first screen. "Ohne KI" switches AI off for
// the person (their AI settings and the block "KI"), before any step that
// uses it: no free text in "Was brauchst du?", and "Möchtest du KI nutzen?"
// is answered with "Nein".
test("Ohne KI on the first screen: AI off for the person, no AI field in the questions", async ({ browser, page: admin }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(isMobile(info), "The choice is the same on the phone (1. covers the layout).");
  const mock = await startMock();
  const nia = account("Nia Ohne", { fresh: true });
  const { context, page, errors } = await signedIn(browser, nia.token, info);
  try {
    await admin.request.post(`${origin}/api/auth/demo`, { headers: { origin } });
    await command(admin, { action: "admin.ai", settings: { enabled: true, provider: { kind: "openai", baseUrl: mock.base, model: "mock-model", embeddingModel: "" } } });
    await page.goto(`${origin}/`);
    const intro = page.getByRole("dialog", { name: "Willkommen bei K-Note" });
    await expect(intro.getByRole("heading", { name: "Hallo Nia!" })).toBeVisible({ timeout: LOAD });
    const choice = intro.getByRole("radiogroup", { name: "KI" });
    await expect(choice.getByRole("radio", { name: "Mit KI-Vorschlägen" })).toBeChecked();
    await choice.getByText("Ohne KI").click();
    await expect(choice.getByRole("radio", { name: "Ohne KI" })).toBeChecked();
    await expect(intro).toContainText("Alle KI-Funktionen sind für dich aus");
    await expect.poll(async () => (await modulesOf(page)).hidden).toContain("ai");
    await expect.poll(async () => (await bootOf(page)).ai?.features?.assistant?.reason).toBe("user-off");
    await shot(page, info, "1374-welcome-without-ai");
    for (let i = 0; i < 3; i++) await intro.getByRole("button", { name: "Weiter", exact: true }).click();
    await expect(intro.getByRole("heading", { name: "Was brauchst du?", level: 2 })).toBeVisible();
    // No AI field, and the AI question is answered already.
    await expect(intro.locator(".assistant-ai")).toHaveCount(0);
    await expect(intro.getByRole("textbox")).toHaveCount(0);
    // purpose, team, talk, video, guests, writing, planning, mail, automation, ai.
    for (let i = 0; i < 9; i++) await intro.getByRole("button", { name: "Nächste Frage", exact: true }).click();
    await expect(intro.getByRole("heading", { name: "Möchtest du KI nutzen?" })).toBeVisible();
    await expect(intro.getByRole("radio", { name: "Nein", exact: true })).toBeChecked();
    await intro.getByRole("button", { name: "Schritt überspringen" }).click();
    await expect(intro.getByRole("heading", { name: "Was K-Note anders macht" })).toBeVisible();
    expect(mock.prompts).toHaveLength(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
    await mock.close();
  }
});

test("English: the person's step in English", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const eve = account("Eve New", { fresh: true });
  const { context, page, errors } = await signedIn(browser, eve.token, info, "en");
  try {
    await page.goto(`${origin}/`);
    const intro = page.getByRole("dialog", { name: "Welcome to K-Note" });
    await expect(intro.getByRole("heading", { name: "Hello Eve!" })).toBeVisible({ timeout: LOAD });
    await shot(page, info, "838-en-welcome");
    await intro.getByRole("button", { name: "Continue", exact: true }).click();
    await intro.getByRole("button", { name: "Continue", exact: true }).click();
    await intro.getByRole("radiogroup", { name: "What do you mainly use K-Note for?" }).getByText("Team & knowledge").click();
    await intro.getByRole("button", { name: "Continue", exact: true }).click();
    await expect(intro.getByRole("heading", { name: "What do you need?", level: 2 })).toBeFocused();
    await expect(intro.getByRole("checkbox", { name: "Work & projects" })).toBeChecked();
    await shot(page, info, "838-en-q1");
    await intro.getByRole("button", { name: "Next question", exact: true }).click();
    await expect(intro.getByRole("radio", { name: "As a team" })).toBeChecked();
    await shot(page, info, "838-en-q2");
    for (let i = 0; i < 8; i++) await intro.getByRole("button", { name: "Next question", exact: true }).click();
    await intro.locator(".assistant-tile", { hasText: "Yes" }).click();
    await intro.getByRole("button", { name: "Show proposal" }).click();
    const off = proposalOff(proposeFeatures({ purpose: ["work"], team: "team", ai: "yes" }));
    await expect(intro.getByRole("status").filter({ hasText: "features for you" })).toHaveText(`${onCount({ workspaceOff: [...OPT_IN_MODULES], hidden: off })} of ${TOTAL_BLOCKS} features for you`);
    await expect(intro.locator('[data-block="comments"]')).toContainText("Because you chose “As a team”: Comments on");
    await shot(page, info, "838-en-proposal");
    await intro.locator('[data-block="flashcards"]').scrollIntoViewIfNeeded();
    await shot(page, info, "838-en-cards");
    await intro.getByRole("button", { name: "Apply" }).click();
    await expect(intro.getByRole("heading", { name: "What makes K-Note different" })).toBeVisible();
    // What the workspace has off (appointments) is not saved as hidden, too.
    const expected = personChange({ chosenOff: off, hidden: [], workspaceOff: [...OPT_IN_MODULES] }).hidden;
    await expect.poll(() => modulesOf(page)).toEqual(expect.objectContaining({ own: true, hidden: expected }));
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
