import { test, expect, type Browser } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { bootstrapId } from "../helpers/bootstrap-result";

// "Olga schreibt …" (#951, modules/chat/chat-typing.ts): two members in the space's
// "Allgemein"; Olga types, Ben sees the line under the conversation; once
// she sends, it goes and her message is there. Then the same in a thread,
// and with "Anzeigen, wenn ich schreibe" off Ben sees nothing.
test("typing indicator: shown while one writes, gone after sending", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Once is enough.");
  test.setTimeout(180_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const person = (name: string) => {
    const uid = randomUUID(),
      token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `typing:${uid}`, name, `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
    return { uid, token, name };
  };
  const open = async (b: Browser, session: string) => {
    const context = await b.newContext({ locale: "de-DE", storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] } });
    await context.addCookies([{ name: "flowplan_session", value: session, url: origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    return { context, page, errors };
  };
  const olgaUser = person("Olga Ost"),
    benUser = person("Ben Bauer");
  const o = await open(browser, olgaUser.token);
  const b = await open(browser, benUser.token);
  try {
    await o.page.goto(`${origin}/#home`);
    await expect(o.page.locator(".workspace-switch").first()).toBeAttached({ timeout: 60_000 });
    const boot = await (await o.page.request.get("/api/bootstrap")).json();
    const wid = bootstrapId(boot.workspace);
    db.prepare("INSERT INTO members VALUES(?,?,?)").run(wid, benUser.uid, "editor");
    expect((await o.page.request.post("/api/command", { headers: { origin }, data: { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] } })).ok()).toBe(true);

    // Both in "Allgemein".
    await o.page.reload();
    await o.page.getByRole("tab", { name: /^Chat/ }).click(); // the sidebar's Chat tab (#1082)
    const oNav = o.page.locator("[data-chat-nav]");
    await expect(oNav).toBeVisible({ timeout: 60_000 });
    await oNav.getByRole("link", { name: /^Allgemein/ }).click();
    await b.page.goto(`${origin}/#workspace=${wid}`);
    await b.page.getByRole("tab", { name: /^Chat/ }).click(); // the sidebar's Chat tab (#1082)
    const bNav = b.page.locator("[data-chat-nav]");
    await expect(bNav).toBeVisible({ timeout: 60_000 });
    await bNav.getByRole("link", { name: /^Allgemein/ }).click();
    const bTyping = b.page.locator("[data-chat-typing]").first();
    await expect(b.page.getByRole("combobox", { name: "Nachricht an #Allgemein" })).toBeVisible();

    // Olga types: Ben sees it.
    const oField = o.page.getByRole("combobox", { name: "Nachricht an #Allgemein" });
    await oField.pressSequentially("Gleich kommt");
    await expect(bTyping).toHaveText("Olga Ost schreibt …", { timeout: 30_000 });
    // She sends: the line goes, the message is there.
    await oField.press("Enter");
    await expect(b.page.locator("[data-chat-message]").filter({ hasText: "Gleich kommt" })).toBeVisible({ timeout: 30_000 });
    await expect(bTyping).toHaveText("", { timeout: 15_000 });

    // A thread: Ben answers, Olga sees it in the thread only.
    const bMessage = b.page.locator("[data-chat-message]").filter({ hasText: "Gleich kommt" });
    await bMessage.hover();
    await bMessage.getByRole("button", { name: "Im Thread antworten" }).click();
    const oMessage = o.page.locator("[data-chat-message]").filter({ hasText: "Gleich kommt" });
    await oMessage.hover();
    await oMessage.getByRole("button", { name: "Im Thread antworten" }).click();
    const bThread = b.page.getByRole("complementary", { name: "Thread" });
    await bThread.getByRole("combobox", { name: "Antworten" }).pressSequentially("Moment");
    const oThread = o.page.getByRole("complementary", { name: "Thread" });
    await expect(oThread.locator("[data-chat-typing]")).toHaveText("Ben Bauer schreibt …", { timeout: 30_000 });
    // Leaving the field ends it.
    await bThread.getByRole("combobox", { name: "Antworten" }).blur();
    await expect(oThread.locator("[data-chat-typing]")).toHaveText("", { timeout: 15_000 });

    // "Anzeigen, wenn ich schreibe" off: Ben sees nothing of Olga's typing.
    expect((await o.page.request.post("/api/command", { headers: { origin }, data: { action: "chat.showTyping", on: false } })).ok()).toBe(true);
    await o.page.reload();
    await expect(oField).toBeVisible({ timeout: 60_000 });
    await oField.pressSequentially("Still und leise");
    await b.page.waitForTimeout(4000);
    await expect(bTyping).toHaveText("");
    expect(o.errors).toEqual([]);
    expect(b.errors).toEqual([]);
  } finally {
    await o.context.close();
    await b.context.close();
    db.close();
  }
});
