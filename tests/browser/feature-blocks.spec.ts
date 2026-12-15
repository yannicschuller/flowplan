import { test, expect, type Browser, type Page } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { FEATURE_BLOCKS } from "../../modules/feature-modules/feature-blocks";
import { FEATURE_MODULES, OPT_IN_MODULES } from "../../modules/instance/feature-modules";
import { createdResult } from "../helpers/created-result";
import { animationsDone } from "./frame-signals";

// #836: the building blocks as cards (Settings → Funktionen), the workspace's
// switches (Settings → Arbeitsbereich → Funktionen) and the hint on a page of
// a hidden block.
//
// Test plan
//   1. Cards: five groups, documents/databases/tasks "Immer an" without a
//      switch; a card toggles off and on (bootstrap `hidden` follows).
//   2. Warning: with a flashcard deck, switching "Lernkarten" off asks
//      "Du hast 1 Stapel – … trotzdem ausblenden?"; "Abbrechen" keeps it on.
//      "Weitere Ansichten" off names "Kalender-Abgleich" going along.
//   3. Hint: a whiteboard of a hidden block says "„Whiteboards“ ist für dich
//      ausgeblendet." – "Einschalten" turns it back on.
//   4. Workspace: the owner switches whiteboards off for the workspace; the
//      member's card is greyed ("In diesem Arbeitsbereich ausgeschaltet"),
//      "Neue Seite" has no whiteboard, the server refuses one (403), and the
//      existing whiteboard still opens with the workspace's note.
// Each account is its own (no shared demo state); screenshots for review
// with FEATURE836_SHOTS (a folder), light and dark.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;

function database() {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  return db;
}
function account(name: string) {
  const db = database();
  const uid = randomUUID();
  const token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,email_verified) VALUES(?,?,?,?,?,1)").run(uid, `blocks:${uid}`, name, `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600_000);
  db.close();
  return { uid, token };
}
function addMember(workspace: string, uid: string) {
  const db = database();
  db.prepare("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')").run(workspace, uid);
  db.close();
}
async function signedIn(browser: Browser, token: string, home = true) {
  const context = await browser.newContext({
    locale: "de-DE",
    extraHTTPHeaders: { "Accept-Language": "de-DE,de;q=0.9" },
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
    viewport: { width: 1440, height: 1000 },
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  // The first visit makes the account's workspace (a member of another one
  // opens a page of that one instead).
  if (!home) return { context, page };
  await page.goto(`${origin}/`);
  await expect(page.getByRole("button", { name: /Neue Seite/ }).first()).toBeVisible({ timeout: LOAD });
  return { context, page };
}
const command = <Input extends { action: string }>(page: Page, data: Input) => page.request.post(`${origin}/api/command`, { headers: { origin }, data });
const bootOf = async (page: Page) => await (await page.request.get(`${origin}/api/bootstrap`)).json();
async function shot(page: Page, name: string) {
  const dir = process.env.FEATURE836_SHOTS;
  if (!dir) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await animationsDone(page);
    await page.screenshot({ path: join(dir, `${name}-${scheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
}
// `counted`: wait until what exists is counted (features.counts), so the
// question before switching off can name it.
async function openSettings(page: Page, hash: string, anchor: string, counted = true) {
  await page.goto("about:blank");
  const counts = counted ? page.waitForResponse((r) => r.url().includes("/api/command") && !!r.request().postData()?.includes("features.counts")) : null;
  await page.goto(`${origin}/#settings/${hash}`);
  await counts;
  const group = page.locator(`#${anchor}`);
  await expect(group).toBeVisible({ timeout: LOAD });
  return group;
}

test("cards: groups, always-on blocks, toggling, the warning, what goes along and the hint", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(info.project.name !== "desktop", "One account flow; the cards' layout is covered by the gallery.");
  test.setTimeout(150_000);
  const anna = account("Anna Karten");
  const { context, page } = await signedIn(browser, anna.token);
  try {
    const boot = await bootOf(page);
    const made = await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "database", databaseKind: "flashcards", title: "Vokabeln" });
    expect(made.ok(), await made.text()).toBe(true);
    const board = createdResult(await (await command(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "whiteboard", title: "Tafel" })).json());

    // 1. Five groups; the fixed blocks without a switch.
    const cards = await openSettings(page, "features", "modules");
    for (const group of ["Schreiben", "Ordnen", "Planen & Team", "Lernen", "Teilen & Erweitern"]) await expect(cards.getByRole("heading", { name: group, exact: true })).toBeVisible();
    const documents = cards.locator('[data-block="documents"]');
    await expect(documents).toContainText("Immer an");
    await expect(documents.getByRole("switch")).toHaveCount(0);
    await expect(cards.locator(".feature-card")).toHaveCount(FEATURE_BLOCKS.length);
    await cards.getByRole("switch", { name: "Whiteboards", exact: true }).click();
    // A whiteboard exists: it asks.
    await expect(page.getByRole("alertdialog")).toContainText("Du hast 1 Whiteboard – „Whiteboards“ trotzdem ausblenden?");
    await page.getByRole("alertdialog").getByRole("button", { name: "Ausblenden" }).click();
    await expect.poll(async () => (await bootOf(page)).modules.hidden).toEqual(["whiteboards"]);
    await expect(cards.locator('[data-block="whiteboards"]')).toHaveClass(/\boff\b/);
    await shot(page, "feature836-cards-1440");

    // 2. Content: it asks; "Abbrechen" keeps it on.
    await cards.getByRole("switch", { name: "Lernkarten", exact: true }).click();
    const ask = page.getByRole("alertdialog");
    await expect(ask).toContainText("Du hast 1 Stapel – „Lernkarten“ trotzdem ausblenden?");
    await shot(page, "feature836-warning-1440");
    await ask.getByRole("button", { name: "Abbrechen" }).click();
    await expect(cards.getByRole("switch", { name: "Lernkarten", exact: true })).toBeChecked();
    // What needs a block goes with it, and says so.
    await cards.getByRole("switch", { name: "Weitere Ansichten", exact: true }).click();
    await expect(ask).toContainText("Damit geht auch: „Kalender-Abgleich“.");
    await ask.getByRole("button", { name: "Ausblenden" }).click();
    await expect.poll(async () => (await bootOf(page)).modules.hidden).toEqual(["whiteboards", "views", "calendar"]);
    await expect(cards.getByRole("switch", { name: "Kalender-Abgleich", exact: true })).not.toBeChecked();
    // On again brings what it needs.
    await cards.getByRole("switch", { name: "Kalender-Abgleich", exact: true }).click();
    await expect.poll(async () => (await bootOf(page)).modules.hidden).toEqual(["whiteboards"]);

    // 3. The whiteboard of a hidden block: the hint, "Einschalten".
    await page.goto(`${origin}/#page=${board.id}`);
    const hint = page.locator(".hidden-feature-hint");
    await expect(hint).toContainText("„Whiteboards“ ist für dich ausgeblendet.", { timeout: LOAD });
    await shot(page, "feature836-hint-1440");
    await hint.getByRole("button", { name: "Einschalten" }).click();
    await expect.poll(async () => (await bootOf(page)).modules.hidden).toEqual([]);
    await expect(hint).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test("workspace: the owner switches a block off – the member can't create it, existing ones still open", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  test.skip(info.project.name !== "desktop", "One account flow.");
  test.setTimeout(150_000);
  const owner = account("Olga Eigen");
  const o = await signedIn(browser, owner.token);
  const member = account("Max Mitglied");
  try {
    const boot = await bootOf(o.page);
    addMember(boot.workspace.id, member.uid);
    const board = createdResult(await (await command(o.page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "whiteboard", title: "Altes Brett" })).json());

    // The owner: Settings → Arbeitsbereich → Funktionen.
    const switches = await openSettings(o.page, "workspacefeatures", "workspace-modules");
    await switches.getByRole("switch", { name: "Whiteboards", exact: true }).click();
    // One whiteboard exists: it asks.
    const ask = o.page.getByRole("alertdialog");
    await expect(ask).toContainText("Dieser Arbeitsbereich hat 1 Whiteboard");
    await ask.getByRole("button", { name: "Ausschalten" }).click();
    // The opt-in blocks (chat, calls …) stay off as well: never switched on.
    const off = FEATURE_MODULES.filter((m) => m === "whiteboards" || OPT_IN_MODULES.includes(m));
    await expect.poll(async () => (await bootOf(o.page)).modules.workspaceOff).toEqual(off);
    await shot(o.page, "feature836-workspace-1440");

    // The member, in the owner's workspace.
    const m = await signedIn(browser, member.token, false);
    try {
      await m.page.goto(`${origin}/#page=${board.id}`);
      // The existing board opens, with the workspace's note.
      await expect(m.page.locator(".hidden-feature-hint")).toContainText("„Whiteboards“ ist in diesem Arbeitsbereich ausgeschaltet.", { timeout: LOAD });
      await expect(m.page.locator(".hidden-feature-hint").getByRole("button")).toHaveCount(0);
      // "Neue Seite": no whiteboard.
      // From the start page of the same workspace (the whiteboard fills the window).
      await m.page.goto(`${origin}/#home`);
      await m.page.reload();
      await m.page.getByRole("button", { name: /Neue Seite/ }).first().click({ timeout: LOAD });
      const dialog = m.page.getByRole("dialog", { name: "Neue Seite", exact: true });
      await expect(dialog.getByRole("radio", { name: "Dokument" })).toBeVisible();
      await expect(dialog.getByRole("radio", { name: "Whiteboard" })).toHaveCount(0);
      await dialog.getByRole("button", { name: "Abbrechen" }).click();
      // The server refuses it as well.
      const refused = await command(m.page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, kind: "whiteboard", title: "Neu" });
      expect(refused.status()).toBe(403);
      expect((await refused.json()).error).toContain("Whiteboards sind in diesem Arbeitsbereich ausgeschaltet");
      // Their own card: greyed with the reason, the switch disabled.
      const cards = await openSettings(m.page, "features", "modules");
      const card = cards.locator('[data-block="whiteboards"]');
      await expect(card).toHaveClass(/\blocked\b/);
      await expect(card).toContainText("In diesem Arbeitsbereich ausgeschaltet");
      await expect(card.getByRole("switch")).toBeDisabled();
      await shot(m.page, "feature836-member-1440");
      // The workspace's page: read-only for a member.
      const theirs = await openSettings(m.page, "workspacefeatures", "workspace-modules", false);
      await expect(theirs.getByText("Nur Eigentümer können das ändern")).toBeVisible();
      await expect(theirs.getByRole("switch", { name: "Whiteboards", exact: true })).toBeDisabled();
    } finally {
      await m.context.close();
    }
  } finally {
    await o.context.close();
  }
});
