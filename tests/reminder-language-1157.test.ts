// #1157: a reminder reaches the phone (push) and the desktop app (its
// notification feed) in the recipient's language – the "!" reminders of My
// tasks and quick capture (a page reminder with the task as its note), a
// page's or record's reminder without a note, and a date property's
// reminder. English with English quotes, German as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-reminder-language-1157-"));
const { id, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setPageReminder, processPageReminders } = await import("../modules/notifications/page-reminders");
const { flushPushQueue } = await import("../modules/notifications/push");
const { registerMobileDevice } = await import("../modules/mobile/mobile-devices");
const { notificationFeed } = await import("../modules/notifications/notification-feed");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { localizedMessage } = await import("../modules/i18n/i18n-errors");

async function account(name: string, locale: string) {
  const uid = id(),
    token = id();
  await run("INSERT INTO users(id,subject,name,email,locale) VALUES(?,?,?,?,?)", uid, uid, name, `${name}@example.test`, locale);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", token, uid, "[]", Date.now() + 3600000);
  const user: Identity = { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const pushToken = `ExponentPushToken[${randomUUID().replaceAll("-", "").slice(0, 22)}]`;
  await registerMobileDevice(user, token, { installationId: randomUUID(), platform: "android", pushToken });
  return user;
}
const emma = await account("Emma", "en"),
  dirk = await account("Dirk", "de");
const wid = await createWorkspace(emma.id, "Hjem");
await run("INSERT INTO members VALUES(?,?,?)", wid, dirk.id, "editor");
const space = (await bootstrap(emma, wid)).spaces[0].id;
const pageId = createdResult(await command(emma, { action: "page.create", workspaceId: wid, spaceId: space, title: "Opgaver", kind: "document" })).id;
const untitled = createdResult(await command(emma, { action: "page.create", workspaceId: wid, spaceId: space, title: "Tom", kind: "document" })).id;
await run("UPDATE pages SET title='' WHERE id=?", untitled);

async function pushes() {
  const sent: { body: string }[] = [];
  process.env.MOBILE_PUSH_CONTENT = "on";
  try {
    await flushPushQueue(
      async () => assert.fail("No Web Push"),
      async (message) => {
        sent.push(message);
      },
    );
  } finally {
    delete process.env.MOBILE_PUSH_CONTENT;
  }
  return sent.map((m) => m.body);
}
async function remind(user: Identity, page: string, note: string) {
  const now = Date.now();
  await setPageReminder(user, { pageId: page, at: now, timeZone: "Europe/Copenhagen", note }, now);
}

test("a task's reminder (the \"!\" of My tasks and quick capture): English for an English reader, German for a German one", async () => {
  await remind(emma, pageId, "Ring til tandlægen");
  await remind(dirk, pageId, "Zahnarzt anrufen");
  assert.equal(await processPageReminders(Date.now() + 1000), 2);
  const bodies = await pushes();
  assert.deepEqual(bodies.sort(), ["Erinnerung: „Opgaver“ – Zahnarzt anrufen", "Reminder: “Opgaver” – Ring til tandlægen"]);
  // The desktop app's feed: in the language of its request.
  const feed = await withContentLocale("en", () => notificationFeed(emma, null));
  assert.equal(feed.notifications[0].text, "Reminder: “Opgaver” – Ring til tandlægen");
});

test("without a note, untitled, and a note over several lines", async () => {
  await remind(emma, pageId, "");
  await remind(emma, untitled, "");
  await remind(emma, untitled, "Køb mælk\nog brød");
  await remind(dirk, untitled, "");
  assert.equal(await processPageReminders(Date.now() + 1000), 4);
  assert.deepEqual((await pushes()).sort(), [
    "Erinnerung: „Ohne Titel“",
    "Reminder: “Opgaver”",
    "Reminder: “Untitled”",
    "Reminder: “Untitled” – Køb mælk\nog brød",
  ]);
});

test("a date property's reminder and a note with a colon read the same way", () => {
  assert.equal(localizedMessage("Erinnerung: „Møde“ – Dato: 16. Dez. 2026, 08:00 (UTC+01:00)", "en"), "Reminder: “Møde” – Dato: 16. Dez. 2026, 08:00 (UTC+01:00)");
  assert.equal(localizedMessage("Erinnerung: „Opgaver“ – Note: ring", "en"), "Reminder: “Opgaver” – Note: ring");
  assert.equal(localizedMessage("Erinnerung: „Ohne Titel“ – Fällig: 16. Dez. 2026", "en"), "Reminder: “Untitled” – Fällig: 16. Dez. 2026");
  assert.equal(localizedMessage("Erinnerung: „Opgaver“ – Ring", "de"), "Erinnerung: „Opgaver“ – Ring");
});

