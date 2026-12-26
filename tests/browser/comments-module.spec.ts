import { test, expect, type Browser, type Page, type TestInfo } from "@playwright/test";
import { openCommentsPanel } from "./page-top-bar";
import type { Editor } from "@tiptap/core";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// #794: comments as a feature. Switched off for the instance (Administration
// → Instanz → Funktionen dieser Instanz) nobody sees the comment bar below
// documents, the comments button and panel or a record's "Kommentare";
// hidden by one person (Einstellungen → Funktionen) only they lose them.
// Switched on again, the old comments are all there.
const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
const LOAD = 30_000;

function database() {
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;");
  return db;
}
function account(name: string, groups: string[] = [], workspace?: string) {
  const db = database();
  const uid = randomUUID();
  const token = randomBytes(32).toString("hex");
  db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at,email_verified) VALUES(?,?,?,?,?,1)").run(uid, `comments:${uid}`, name, `${uid}@example.test`, Date.now());
  db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, JSON.stringify(groups), Date.now() + 600_000);
  if (workspace) db.prepare("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')").run(workspace, uid);
  db.close();
  return { uid, token };
}
async function signedIn(browser: Browser, token: string, mobile: boolean) {
  const context = await browser.newContext({
    locale: "de-DE",
    extraHTTPHeaders: { "Accept-Language": "de-DE,de;q=0.9" },
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
    ...(mobile ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 1000 } }),
  });
  await context.addCookies([{ name: "flowplan_session", value: token, url: origin, httpOnly: true, sameSite: "Lax" }]);
  return context;
}
async function send<Input extends { action: string }>(page: Page, data: Input) {
  const response = await page.request.post(`${origin}/api/command`, { headers: { origin }, data });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

// What a person sees of comments on the document and in the record.
async function documentComments(page: Page, docId: string) {
  await page.goto("about:blank");
  await page.goto(`${origin}/#page=${docId}`);
  await expect(page.getByLabel("Dokumentinhalt", { exact: true })).toContainText("Alpha Bravo", { timeout: LOAD });
  // Give the comment bar its time to come (it loads with the editor).
  await page.waitForTimeout(800);
  return {
    bar: await page.getByRole("button", { name: /^Textkommentare \(/ }).count(),
    button: await page.locator(".comments-button").count(),
  };
}
async function recordComments(page: Page, dbId: string, rowId: string) {
  await page.goto("about:blank");
  await page.goto(`${origin}/#page=${dbId}&row=${rowId}`);
  const entry = page.getByRole("dialog", { name: "Eintrag", exact: true });
  await expect(entry.getByLabel("Dokumentinhalt", { exact: true })).toBeVisible({ timeout: LOAD });
  await page.waitForTimeout(500);
  const heading = entry.getByRole("heading", { name: "Kommentare", exact: true });
  return { section: await heading.count(), text: (await entry.textContent()) || "" };
}

// An owner (in a context of their own) whose document and record each have
// an old comment.
async function commented(browser: Browser, info: TestInfo) {
  const mobile = info.project.name === "mobile";
  const owner = account("Kim Kommentar");
  const ownerContext = await signedIn(browser, owner.token, mobile);
  const page = await ownerContext.newPage();
  try {
    // The first visit makes the account's workspace.
    await page.goto(`${origin}/`);
    await expect(page.locator(".app-shell, main").first()).toBeVisible({ timeout: LOAD });
    await expect.poll(async () => (await (await page.request.get(`${origin}/api/bootstrap`)).json()).workspace?.id, { timeout: LOAD }).toBeTruthy();
    const boot = await (await page.request.get(`${origin}/api/bootstrap`)).json();
    await send(page, { action: "profile.commentMargin", commentMargin: false });
    const doc = await send(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Bericht ${info.project.name}` });
    const db = await send(page, { action: "page.create", workspaceId: boot.workspace.id, spaceId: boot.spaces[0].id, title: `Aufgaben ${info.project.name}`, kind: "database" });
    const row = await send(page, { action: "row.create", pageId: db.id, cells: { title: "Angebot prüfen" } });
    await page.request.get(`${origin}/api/pages/${db.id}/rows/${row.id}`);
    const { htmlState } = await import("../../modules/document-model/document-server");
    const html = "<p>Alpha Bravo Charlie Delta</p>";
    const sql = database();
    sql.prepare("UPDATE documents SET state=?,html=? WHERE page_id=?").run(htmlState(html), html, doc.id);
    sql.prepare("UPDATE row_documents SET state=?,html=? WHERE row_id=?").run(htmlState(html), html, row.id);
    sql.close();
    await send(page, { action: "comment.create", pageId: doc.id, body: "Alter Seitenkommentar" });
    await send(page, { action: "comment.create", pageId: db.id, rowId: row.id, body: "Alter Eintragskommentar" });
    // An open text comment: the bar below the document shows only with one (#1284).
    await page.goto(`${origin}/#page=${doc.id}`);
    const editor = page.locator(".tiptap.document-editor");
    await expect(editor).toContainText("Alpha Bravo", { timeout: LOAD });
    const passage = page.getByLabel("Kommentar zur Textstelle", { exact: true });
    // Right after opening, the document may still be connecting or the editor
    // not focused yet: again until the form is there.
    await expect(async () => {
      await editor.evaluate((el) => {
        const { editor: tiptap }: Element & { editor?: Editor } = el;
        if (!tiptap) throw new Error("Missing ProseMirror editor");
        tiptap.commands.focus();
        tiptap.commands.setTextSelection({ from: 7, to: 12 });
      });
      await expect(editor).toBeFocused({ timeout: 2_000 });
      await page.keyboard.press("ControlOrMeta+Alt+m");
      await expect(passage).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: LOAD });
    await passage.fill("Offene Textstelle");
    await page.getByRole("button", { name: "Kommentar senden", exact: true }).click();
    await expect(page.locator(".inline-comment-message")).toContainText("Offene Textstelle");
    return { mobile, ownerContext, page, boot, doc, db, row };
  } catch (error) {
    await ownerContext.close();
    throw error;
  }
}

test("comments off for the instance: no bar, button or record section; back with every old comment", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const { mobile, ownerContext, page, doc, db, row } = await commented(browser, info);
  const admin = account("Instanz Admin", ["flowplan-admins"]);
  const adminContext = await signedIn(browser, admin.token, false);
  const adminPage = await adminContext.newPage();
  const setOff = (off: string[]) => send(adminPage, { action: "admin.settings", settings: { modulesOff: off } });
  try {
    // On: everything shows.
    expect(await documentComments(page, doc.id)).toEqual({ bar: 1, button: 1 });
    expect((await recordComments(page, db.id, row.id)).section).toBe(1);

    // Off for the instance: gone, and the server refuses new comments.
    await setOff(["comments"]);
    expect(await documentComments(page, doc.id)).toEqual({ bar: 0, button: 0 });
    // The selection menu offers no "Kommentieren" either.
    if (!mobile) {
      await page.getByLabel("Dokumentinhalt", { exact: true }).click({ button: "right" });
      await expect(page.getByRole("menuitem").first()).toBeVisible();
      await expect(page.getByRole("menuitem", { name: "Kommentieren" })).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
    const record = await recordComments(page, db.id, row.id);
    expect(record.section).toBe(0);
    expect(record.text).not.toContain("Alter Eintragskommentar");
    const refused = await page.request.post(`${origin}/api/command`, { headers: { origin }, data: { action: "comment.create", pageId: doc.id, body: "Neu" } });
    expect(refused.status()).toBe(403);
    expect((await refused.json()).error).toContain("Kommentare sind auf dieser Instanz ausgeschaltet");
    // The person's switch shows it as switched off by the administration.
    await page.goto("about:blank");
    await page.goto(`${origin}/#settings/features`);
    const own = page.locator("#modules").getByRole("switch", { name: "Kommentare", exact: true });
    await expect(own).toBeDisabled({ timeout: LOAD });
    await expect(own).not.toBeChecked();

    // On again: the old comments are all there.
    await setOff([]);
    expect(await documentComments(page, doc.id)).toEqual({ bar: 1, button: 1 });
    await openCommentsPanel(page);
    await expect(page.locator(".comments-panel")).toContainText("Alter Seitenkommentar");
    const back = await recordComments(page, db.id, row.id);
    expect(back.section).toBe(1);
    expect(back.text).toContain("Alter Eintragskommentar");
  } finally {
    await Promise.allSettled([setOff([])]);
    await adminContext.close();
    await ownerContext.close();
  }
});

test("comments hidden by one person: gone for them, not for a colleague; back with every old comment", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "Needs the test server data directory.");
  const { mobile, ownerContext, page, boot, doc, db, row } = await commented(browser, info);
  try {
    // A colleague in the same workspace.
    const colleague = account("Lea Kollegin", [], boot.workspace.id);
    // Hidden by the owner (Einstellungen → Funktionen): gone for them …
    await page.goto("about:blank");
    await page.goto(`${origin}/#settings/features`);
    const mine = page.locator("#modules").getByRole("switch", { name: "Kommentare", exact: true });
    await expect(mine).toBeChecked({ timeout: LOAD });
    await mine.click();
    // Hiding for oneself deletes nothing: no question.
    await expect.poll(async () => (await (await page.request.get(`${origin}/api/bootstrap`)).json()).modules.hidden).toContain("comments");
    expect(await documentComments(page, doc.id)).toEqual({ bar: 0, button: 0 });
    expect((await recordComments(page, db.id, row.id)).section).toBe(0);
    // … not for the colleague, who still comments.
    const colleagueContext = await signedIn(browser, colleague.token, mobile);
    const other = await colleagueContext.newPage();
    try {
      // Text comments below the document, as for the first person (with the
      // margin they show beside the text instead, #1332).
      await send(other, { action: "profile.commentMargin", commentMargin: false });
      expect(await documentComments(other, doc.id)).toEqual({ bar: 1, button: 1 });
      expect((await recordComments(other, db.id, row.id)).section).toBe(1);
      await send(other, { action: "comment.create", pageId: doc.id, body: "Von Lea" });
    } finally {
      await colleagueContext.close();
    }
    // Shown again: the old comments and the colleague's.
    await send(page, { action: "profile.modules", hidden: [] });
    expect(await documentComments(page, doc.id)).toEqual({ bar: 1, button: 1 });
    await openCommentsPanel(page);
    await expect(page.locator(".comments-panel")).toContainText("Alter Seitenkommentar");
    await expect(page.locator(".comments-panel")).toContainText("Von Lea");
  } finally {
    await ownerContext.close();
  }
});
