import { test, expect, type Browser } from "@playwright/test";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";

// A channel's settings (#951, components/chat/channel-settings.tsx): Olga
// opens the dialog of her channel, goes through its sections, renames it,
// makes it an announcement channel with replies in threads and links a
// page. Ben (an editor, no channel admin) sees the rules read-only, the
// composer says that only channel admins post, he still replies in a
// thread, and the linked page shows in the channel's header. On a phone
// the sections are tabs on top.
test("channel settings: sections, rules enforced in the composer, linked page", async ({ browser }, info) => {
  test.skip(!process.env.FLOWPLAN_DATA_DIR, "FLOWPLAN_DATA_DIR of the test server is required.");
  test.setTimeout(240_000);
  const phone = info.project.name !== "desktop";
  const origin = process.env.TEST_BASE_URL || "http://127.0.0.1:3000";
  const db = new DatabaseSync(join(process.env.FLOWPLAN_DATA_DIR!, "flowplan.sqlite"));
  db.exec("PRAGMA busy_timeout=5000;");
  const person = (name: string) => {
    const uid = randomUUID(),
      token = randomBytes(32).toString("hex");
    db.prepare("INSERT INTO users(id,subject,name,email,onboarded_at) VALUES(?,?,?,?,?)").run(uid, `channel-settings:${uid}`, name, `${uid}@example.test`, Date.now());
    db.prepare("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)").run(createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 600000);
    return { uid, token, name };
  };
  const open = async (b: Browser, session: string) => {
    const context = await b.newContext({
      locale: "de-DE",
      ...(phone ? {} : { viewport: { width: 1280, height: 860 } }),
      storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: "flowplan-offline-offer", value: "never" }] }] },
    });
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
    const wid = boot.workspace.id as string;
    db.prepare("INSERT INTO members VALUES(?,?,?)").run(wid, benUser.uid, "editor");
    const command = async (data: Record<string, unknown>) => {
      const answer = await o.page.request.post("/api/command", { headers: { origin }, data });
      expect(answer.ok(), await answer.text()).toBe(true);
      return await answer.json();
    };
    await command({ action: "workspace.modules", workspaceId: wid, turnOn: ["chat"] });
    const space = (boot.spaces as { id: string; deleted_at?: string | null; private?: number }[]).find((s) => !s.deleted_at && !s.private)!;
    // Into the conversation: on wide screens from the sidebar's chat, on
    // phones by its address.
    const enter = async (page: typeof o.page, name: RegExp) => {
      await page.goto(`${origin}/#chat/${channelId}`);
      await page.reload();
      if (phone) return;
      const nav = page.locator("[data-chat-nav]");
      await expect(nav).toBeVisible({ timeout: 60_000 });
      await nav.getByRole("link", { name }).click();
    };
    const channelId = (await command({ action: "chat.channel.create", spaceId: space.id, name: "projekt" })).id as string;
    const pageId = (await command({ action: "page.create", workspaceId: wid, spaceId: space.id, title: "Projektplan" })).id as string;

    // Olga (channel admin): the dialog with its six sections, Webhooks last (#1234).
    await enter(o.page, /^projekt/);
    await o.page.getByRole("button", { name: "Einstellungen der Unterhaltung" }).click({ timeout: 60_000 });
    const dialog = o.page.getByRole("dialog", { name: /Kanaleinstellungen/ });
    await expect(dialog).toBeVisible();
    const tabs = dialog.getByRole("tab");
    await expect(tabs).toHaveText(["Allgemein", "Mitglieder", "Rechte", "Benachrichtigungen", "Verlauf", "Webhooks"]);
    // Renaming: the footer appears only with a change.
    await expect(dialog.getByRole("button", { name: "Speichern" })).toHaveCount(0);
    await dialog.getByLabel("Name", { exact: true }).fill("projekt-alpha");
    await dialog.getByLabel("Beschreibung").fill("Alles zum Projekt Alpha.");
    // Another section and back keeps what was typed; closing asks first.
    await tabs.filter({ hasText: "Rechte" }).click();
    await o.page.keyboard.press("Escape");
    await o.page.getByRole("alertdialog", { name: /^Verwerfen\?/ }).getByRole("button", { name: "Weiter bearbeiten" }).click();
    await tabs.filter({ hasText: "Allgemein" }).click();
    await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue("projekt-alpha");
    await expect(dialog.getByLabel("Beschreibung")).toHaveValue("Alles zum Projekt Alpha.");
    await dialog.getByRole("button", { name: "Speichern" }).click();
    await expect(dialog.getByRole("status").filter({ hasText: "Gespeichert" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Speichern" })).toHaveCount(0);
    // The linked page.
    // By keyboard, with Escape closing the list before the dialog.
    const pages = dialog.getByRole("combobox", { name: "Seite verknüpfen" });
    await pages.fill("Gibt es nicht");
    await expect(dialog.getByText("Nichts gefunden.")).toBeVisible();
    await pages.fill("Projektpl");
    const found = dialog.getByRole("option").filter({ hasText: "Projektplan" });
    await expect(found.first()).toHaveAttribute("aria-selected", "true");
    await expect(pages).toHaveAttribute("aria-activedescendant", (await found.first().getAttribute("id"))!);
    await pages.press("Escape");
    await expect(dialog.getByRole("option")).toHaveCount(0);
    await expect(dialog).toBeVisible();
    await pages.press("ArrowDown");
    await expect(found.first()).toBeVisible();
    await pages.press("Enter");
    await expect(dialog.locator(".cs-linked-page")).toContainText("Projektplan");
    // Rights: an announcement channel, replies in threads.
    await tabs.filter({ hasText: "Rechte" }).click();
    await dialog.getByRole("radio", { name: /Nur Kanal-Admins/ }).check({ force: true });
    await expect(dialog.getByRole("status").filter({ hasText: "Gespeichert" })).toBeVisible();
    await dialog.getByRole("switch", { name: "Threads erzwingen" }).click();
    await expect(dialog.getByRole("switch", { name: "Threads erzwingen" })).toHaveAttribute("aria-checked", "true");
    // Notifications: a snooze.
    await tabs.filter({ hasText: "Benachrichtigungen" }).click();
    await dialog.getByRole("button", { name: "1 Stunde" }).click();
    await expect(dialog.getByRole("button", { name: "Aufheben" })).toBeVisible();
    // History: the export links.
    await tabs.filter({ hasText: "Verlauf" }).click();
    await expect(dialog.getByRole("link", { name: "Markdown" })).toHaveAttribute("href", `/api/chat/export?channel=${channelId}&format=md`);
    const md = await o.page.request.get(`/api/chat/export?channel=${channelId}&format=md`);
    expect(md.headers()["content-disposition"]).toContain("projekt-alpha-");
    // Keeping messages shorter deletes the older ones: asked, "Abbrechen" changes nothing.
    const retention = dialog.getByLabel("Nachrichten aufbewahren");
    const kept = () => (db.prepare("SELECT retention_days FROM chat_channels WHERE id=?").get(channelId) as { retention_days: number | null }).retention_days;
    const shown = dialog.locator(".fp-select", { has: o.page.getByLabel("Nachrichten aufbewahren") }).locator(".fp-select-value");
    await retention.selectOption("30");
    const shorten = o.page.getByRole("alertdialog", { name: /^Aufbewahrung auf 30 Tage verkürzen\?/ });
    await shorten.getByRole("button", { name: "Abbrechen" }).click();
    await expect(shorten).toHaveCount(0);
    // At once, not only after the Select's grace period for its owner.
    await expect(shown).toHaveText("Wie der Arbeitsbereich", { timeout: 1000 });
    await expect(retention).toHaveValue("");
    expect(kept()).toBeNull();
    // Read for longer than that period and confirmed: the new value is shown.
    await retention.focus();
    await retention.selectOption("30");
    await o.page.waitForTimeout(3000);
    await shorten.getByRole("button", { name: "Verkürzen" }).click();
    await expect.poll(kept).toBe(30);
    await expect(shown).toHaveText("30 Tage");
    // Longer again loses nothing and does not ask.
    await retention.selectOption("");
    await expect.poll(kept).toBeNull();
    await expect(shorten).toHaveCount(0);
    await o.page.keyboard.press("Escape");
    await o.page.locator("[data-chat-channel]").getByRole("textbox", { name: /Nachricht an/ }).pressSequentially("Kickoff am Montag");
    await o.page.keyboard.press("Enter");
    await expect(o.page.locator("[data-chat-message]").filter({ hasText: "Kickoff am Montag" })).toBeVisible({ timeout: 30_000 });
    // A message for later that is taken back is offered again, at its time.
    const sendAt = Date.now() + 3_600_000;
    await command({ action: "chat.schedule", channelId, text: "Bitte Unterlagen mitbringen", sendAt });
    await o.page.reload();
    const later = o.page.locator(".chat-scheduled");
    await later.locator("summary").click({ timeout: 60_000 });
    await later.getByRole("button", { name: "Nicht senden" }).click();
    await expect(later).toHaveCount(0);
    await o.page.locator(".toast", { hasText: "Nachricht wird nicht gesendet." }).getByRole("button", { name: "Rückgängig" }).click();
    await expect(later).toContainText("Bitte Unterlagen mitbringen");
    expect(db.prepare("SELECT send_at FROM chat_scheduled WHERE channel_id=?").all(channelId).map((s) => Number(s.send_at))).toEqual([sendAt]);

    // Ben: no composer for new posts, a hint instead; a reply in the thread.
    await enter(b.page, /^projekt-alpha/);
    await expect(b.page.locator("[data-chat-rule]")).toHaveText(/Neue Beiträge schreiben hier nur Kanal-Admins\. Du kannst in Threads antworten\./, { timeout: 60_000 });
    await expect(b.page.locator(".chat-bookmark")).toContainText(phone ? "" : "Projektplan");
    // The reply in a thread (on wide screens: the message's hover tools).
    if (!phone) {
      const message = b.page.locator("[data-chat-message]").filter({ hasText: "Kickoff am Montag" });
      await message.hover();
      await message.getByRole("button", { name: "Im Thread antworten" }).click();
      const thread = b.page.getByRole("complementary", { name: "Thread" });
      await expect(thread.getByText("Auch in den Kanal senden")).toHaveCount(0);
      await thread.getByRole("textbox", { name: "Antworten" }).pressSequentially("Bin dabei");
      await b.page.keyboard.press("Enter");
      await expect(thread.locator("[data-chat-message]").filter({ hasText: "Bin dabei" })).toBeVisible({ timeout: 30_000 });
      await thread.getByRole("button", { name: "Thread schließen" }).click();
    }
    // His view of the rights: read-only.
    await b.page.getByRole("button", { name: "Einstellungen der Unterhaltung" }).click();
    const his = b.page.getByRole("dialog", { name: /Kanaleinstellungen/ });
    await his.getByRole("tab", { name: "Rechte" }).click();
    await expect(his.getByRole("note")).toHaveText("Diese Rechte ändern die Kanal-Admins.");
    await expect(his.getByRole("radio", { name: /Nur Kanal-Admins/ })).toBeChecked();
    await expect(his.getByRole("radio", { name: /Nur Kanal-Admins/ })).toBeDisabled();
    // The dialog fits the screen: no sideways scrolling.
    const box = await his.boundingBox();
    const width = b.page.viewportSize()!.width;
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    expect(await his.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);

    // A new channel in an encrypted space takes no topic, so it asks for none.
    const safe = (await command({ action: "space.create", workspaceId: wid, name: "Tresor", private: true })).id as string;
    db.prepare("UPDATE spaces SET encrypted=1 WHERE id=?").run(safe);
    await o.page.goto(`${origin}/#chat`);
    await o.page.reload();
    await o.page.locator(".chat-overview").getByRole("button", { name: "Neuer Kanal" }).click({ timeout: 60_000 });
    const created = o.page.getByRole("dialog", { name: "Neuer Kanal" });
    await created.getByLabel("Bereich").selectOption(space.id);
    await expect(created.getByLabel("Thema (optional)")).toBeVisible();
    await created.getByLabel("Bereich").selectOption(safe);
    await expect(created.getByLabel("Thema (optional)")).toHaveCount(0);
    expect(o.errors).toEqual([]);
    expect(b.errors).toEqual([]);
  } finally {
    await o.context.close();
    await b.context.close();
    db.close();
  }
});
