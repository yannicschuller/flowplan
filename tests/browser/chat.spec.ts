import { test, expect, type Browser } from "@playwright/test";
import { pageErrors } from "./engines";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// The chat (#951) with two members of one workspace: Olga switches chat on
// and writes in the space's "Allgemein", mentioning Ben through the "@"
// picker; Ben sees the mention as an unread badge in the sidebar's Chat
// section, opens the channel (the badge goes), reacts and answers in a
// thread "also to the channel"; Olga sees reaction and reply live. Then a
// direct message from Olga reaches Ben's sidebar, Ben answers with a file
// from his device (uploaded into the conversation) and sets his status.
test("two members chat: post, mention, unread, reaction, thread and a direct message", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.skip(info.project.name !== "desktop", "Once is enough.");
  test.setTimeout(240_000);
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const person = (name: string) => {
    const uid = randomUUID(),
      token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `chat:${uid}`, name, `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
    return { uid, token, name };
  };
  const open = async (b: Browser, session: string) => {
    const context = await b.newContext({ locale: "de-DE", storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] } });
    await context.addCookies([{ name: "flowplan_session", value: session, url: origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    const errors = pageErrors(page);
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
    const wid = boot.workspace.id as string;
    db.prepare("INSERT INTO members VALUES(?,?,?)").run(wid, benUser.uid, "editor");
    expect((await o.page.request.post("/api/command", { headers: { origin }, data: { action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] } })).ok()).toBe(true);

    // Olga: the sidebar's Chat section, "Allgemein", a message with a mention.
    await o.page.reload();
    await o.page.getByRole("tab", { name: /^Chat/ }).click(); // the sidebar's Chat tab (#1082)
    const oNav = o.page.locator("[data-chat-nav]");
    await expect(oNav).toBeVisible({ timeout: 60_000 });
    await oNav.getByRole("link", { name: /^Allgemein/ }).click();
    const oField = o.page.getByRole("textbox", { name: "Nachricht an #Allgemein" });
    await oField.fill("Hallo @Ben");
    await o.page.getByRole("option", { name: /@Ben Bauer/ }).click();
    await oField.pressSequentially("schau mal **hier**");
    await oField.press("Enter");
    const oMessage = o.page.locator("[data-chat-message]").filter({ hasText: "schau mal" });
    await expect(oMessage).toBeVisible();
    await expect(oMessage.locator(".chat-mention")).toHaveText("@Ben Bauer");
    // The mentioned person's card with the keyboard, and back (#2081).
    const mention = oMessage.getByRole("button", { name: "@Ben Bauer", exact: true });
    await mention.press("Enter");
    const card = o.page.getByRole("dialog", { name: "Ben Bauer", exact: true });
    await expect(card).toBeFocused();
    await expect(card).toContainText(`${benUser.uid}@example.test`);
    await o.page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(mention).toBeFocused();
    await expect(oMessage.locator("strong", { hasText: "hier" })).toBeVisible();

    // Ben: the mention as a badge, read once opened.
    await b.page.goto(`${origin}/#workspace=${wid}`);
    await b.page.getByRole("tab", { name: /^Chat/ }).click(); // the sidebar's Chat tab (#1082)
    const bNav = b.page.locator("[data-chat-nav]");
    await expect(bNav).toBeVisible({ timeout: 60_000 });
    const bRow = bNav.getByRole("link", { name: /^Allgemein/ });
    await expect(bRow.locator(".chat-nav-count")).toHaveText("1", { timeout: 30_000 });
    await bRow.click();
    const bMessage = b.page.locator("[data-chat-message]").filter({ hasText: "schau mal" });
    await expect(bMessage.locator(".chat-mention.self")).toBeVisible();
    await expect(bRow.locator(".chat-nav-count")).toHaveCount(0, { timeout: 15_000 });

    // A reaction, seen by Olga without reloading.
    await bMessage.hover();
    await bMessage.getByRole("button", { name: "Reagieren" }).click();
    await bMessage.getByRole("button", { name: "Mit 👍 reagieren" }).click();
    await expect(oMessage.getByRole("button", { name: /👍 1/ })).toBeVisible({ timeout: 30_000 });

    // "Weitere Aktionen" opens its menu next to the button, also once the
    // pointer has left the message (it opened in the top left corner).
    await bMessage.hover();
    const more = bMessage.getByRole("button", { name: "Weitere Aktionen" });
    await more.click();
    await b.page.mouse.move(5, 5);
    const menu = b.page.getByRole("menu");
    await expect(menu).toBeVisible();
    const trigger = (await more.boundingBox())!,
      box = (await menu.boundingBox())!;
    expect(Math.abs(box.x + box.width - (trigger.x + trigger.width))).toBeLessThan(40);
    expect(box.y).toBeGreaterThan(trigger.y - box.height - 40);
    await b.page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);

    // A reply in the thread, also sent to the channel.
    await bMessage.hover();
    await bMessage.getByRole("button", { name: "Im Thread antworten" }).click();
    const thread = b.page.getByRole("complementary", { name: "Thread" });
    await thread.getByRole("textbox", { name: "Antworten" }).fill("Mach ich!");
    await thread.getByLabel("Auch in den Kanal senden").check();
    await thread.getByRole("textbox", { name: "Antworten" }).press("Enter");
    await expect(thread.locator("[data-chat-message]").filter({ hasText: "Mach ich!" })).toBeVisible();
    // Escape closes the thread; its message has the focus.
    await thread.getByRole("textbox", { name: "Antworten" }).press("Escape");
    await expect(thread).toHaveCount(0);
    await expect(bMessage).toBeFocused();
    await expect(oMessage.getByRole("button", { name: "1 Antwort" })).toBeVisible({ timeout: 30_000 });
    await expect(o.page.locator("[data-chat-message]").filter({ hasText: "Mach ich!" })).toBeVisible({ timeout: 30_000 });

    // A direct message from Olga lands in Ben's sidebar with a badge.
    await o.page.goto(`${origin}/#chat`);
    await o.page.getByRole("button", { name: "Neue Direktnachricht" }).click();
    const dialog = o.page.getByRole("dialog", { name: "Neue Direktnachricht" });
    // The members are listed before anything is typed; Ben becomes a chip.
    await dialog.getByRole("option", { name: /Ben Bauer/ }).click();
    await expect(dialog.getByRole("button", { name: "Ben Bauer entfernen" })).toBeVisible();
    await dialog.getByRole("button", { name: "Unterhaltung starten" }).click();
    const dmField = o.page.getByRole("textbox", { name: "Nachricht an Ben Bauer" });
    await dmField.fill("Nur für dich");
    await dmField.press("Enter");
    await expect(o.page.locator("[data-chat-message]").filter({ hasText: "Nur für dich" })).toBeVisible();
    await b.page.goto(`${origin}/#home`);
    await b.page.getByRole("tab", { name: /^Chat/ }).click(); // the sidebar's Chat tab (#1082)
    const dmRow = b.page.locator("[data-chat-nav]").getByRole("link", { name: /^Olga Ost/ });
    await expect(dmRow.locator(".chat-nav-count")).toHaveText("1", { timeout: 30_000 });
    await dmRow.click();
    await expect(b.page.locator("[data-chat-message]").filter({ hasText: "Nur für dich" })).toBeVisible();

    // A file from Ben's device goes into the conversation; Olga sees it live.
    await b.page.locator(".chat-composer input[type=file]").first().setInputFiles({ name: "notiz.txt", mimeType: "text/plain", buffer: Buffer.from("Hallo Olga") });
    // Uploaded, not only on its way (its chip then says "… abbrechen").
    await expect(b.page.locator(".chat-composer-files").getByRole("button", { name: "notiz.txt entfernen" })).toBeVisible({ timeout: 30_000 });
    const bDm = b.page.getByRole("textbox", { name: "Nachricht an Olga Ost" });
    await bDm.fill("Die Notiz");
    await bDm.press("Enter");
    const withFile = o.page.locator("[data-chat-message]").filter({ hasText: "Die Notiz" });
    await expect(withFile.locator(".chat-files")).toContainText("notiz.txt", { timeout: 30_000 });
    const fileUrl = await withFile.locator(".chat-files a").first().getAttribute("href");
    expect((await o.page.request.get(fileUrl!)).ok()).toBe(true);

    // Ben's status: a preset with do not disturb.
    await b.page.locator("[data-chat-nav]").getByRole("button", { name: "Dein Status" }).click();
    const statusDialog = b.page.getByRole("dialog", { name: "Status" });
    await statusDialog.getByRole("button", { name: /Im Urlaub/ }).click();
    await statusDialog.getByLabel("Pausieren").selectOption("1h");
    await statusDialog.getByRole("button", { name: "Speichern" }).click();
    await expect(statusDialog).toHaveCount(0);
    const own = await (await b.page.request.get("/api/chat/status")).json();
    expect(own.text).toBe("Im Urlaub");
    expect(own.silenced).toBe(true);
    // Olga sees it in the people picker of a new direct message.
    await o.page.goto(`${origin}/#chat`);
    await o.page.getByRole("button", { name: "Neue Direktnachricht" }).click();
    const again = o.page.getByRole("dialog", { name: "Neue Direktnachricht" });
    await expect(again.getByRole("option", { name: /Ben Bauer/ }).locator(".chat-status-emoji")).toContainText("🌴", { timeout: 30_000 });
    // With Ben chosen again, the conversation they already have is opened.
    await again.getByRole("combobox", { name: "An" }).fill("ben");
    await again.getByRole("combobox", { name: "An" }).press("Enter");
    await expect(again.getByRole("button", { name: "Unterhaltung öffnen" })).toBeEnabled();
    // Many unread messages: Ben's conversation opens with the "Neu" line at
    // the top of the list, and the header stays whole.
    const dm = await b.page.locator("[data-chat-channel]").first().getAttribute("data-chat-channel");
    await b.page.goto(`${origin}/#home`);
    await expect(b.page.locator("[data-chat-channel]")).toHaveCount(0);
    for (let i = 0; i < 40; i++)
      expect((await o.page.request.post("/api/command", { headers: { origin }, data: { action: "chat.send", channelId: dm, messageId: randomUUID(), text: `Nachtrag ${i}` } })).ok()).toBe(true);
    await b.page.reload();
    await expect(dmRow.locator(".chat-nav-count")).toHaveText("40", { timeout: 30_000 });
    await dmRow.click();
    const newLine = b.page.locator(".chat-new-line");
    await expect(newLine).toBeInViewport({ ratio: 1, timeout: 30_000 });
    expect(
      await b.page.evaluate(() => {
        const at = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const list = at(".chat-messages"),
          line = at(".chat-new-line");
        return line.top >= list.top && line.bottom <= list.bottom && at(".chat-header").bottom <= list.top + 1 && at(".chat-header").top >= at(".chat-main").top - 1;
      }),
    ).toBe(true);
    expect(o.errors).toEqual([]);
    expect(b.errors).toEqual([]);
  } finally {
    await o.context.close();
    await b.context.close();
    db.close();
  }
});
