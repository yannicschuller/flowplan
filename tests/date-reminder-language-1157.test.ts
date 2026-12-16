// #1157 (follow-up): a date property's reminder words its date in the
// recipient's language and clock when it is sent or shown – push in the
// person's language and "Uhrzeit", the desktop app's feed in the request's
// language, the inbox with the page's – from the raw date the notification
// keeps (params value, zone). Notifications stored before keep their text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-date-reminder-language-1157-"));
const { id, one, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { setDateReminder, processDateReminders } = await import("../modules/databases/date-reminders");
const { flushPushQueue } = await import("../modules/notifications/push");
const { registerMobileDevice } = await import("../modules/mobile/mobile-devices");
const { notificationFeed } = await import("../modules/notifications/notification-feed");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { setUserClock } = await import("../modules/appearance/user-clock");
const { notificationLine } = await import("../modules/notifications/notification-display");
const { formatDateValueFor } = await import("../modules/shared/date-values-for");
const { notificationFields, NOTIFICATION_FIELDS, NOTIFICATION_FIELD_VALUES } = await import("../modules/platform/notification-fields");

async function account(name: string, locale: string, clock: "12" | "24" | "auto") {
  const uid = id(),
    token = id();
  await run("INSERT INTO users(id,subject,name,email,locale) VALUES(?,?,?,?,?)", uid, uid, name, `${name}@example.test`, locale);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", token, uid, "[]", Date.now() + 3600000);
  const user = { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
  await setUserClock(user, clock);
  await registerMobileDevice(user, token, { installationId: randomUUID(), platform: "android", pushToken: `ExponentPushToken[${randomUUID().replaceAll("-", "").slice(0, 22)}]` });
  return user;
}
const emma = await account("Emma", "en", "12"),
  dirk = await account("Dirk", "de", "24");
const wid = await createWorkspace(emma.id, "Hjem");
await run("INSERT INTO members VALUES(?,?,?)", wid, dirk.id, "editor");
const space = (await bootstrap(emma, wid)).spaces[0].id;
const pageId = ((await command(emma, { action: "page.create", workspaceId: wid, spaceId: space, title: "Aftaler", kind: "database" })) as { id: string }).id;
const version = (await one<{ version: number }>("SELECT version FROM databases WHERE page_id=?", pageId))!.version;
await command(emma, {
  action: "database.update",
  pageId,
  version,
  fields: [
    { id: "title", name: "Navn", type: "text" },
    { id: "due", name: "Dato", type: "date" },
  ],
  views: [{ id: "t", name: "Tabel", type: "table", filters: [], sorts: [] }],
});
const row = async (title: string, due: string) => ((await command(emma, { action: "row.create", pageId, cells: { title, due } })) as { id: string }).id;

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
  return sent.map((m) => m.body).sort();
}
const AT = Date.parse("2030-01-15T07:00:00Z");

test("push: English with 12 hours, German with 24 hours – the same reminder", async () => {
  const rowId = await row("Tandlæge", "2030-01-15T08:00");
  for (const user of [emma, dirk]) await setDateReminder(user, { pageId, rowId, fieldId: "due", offset: 0, timeZone: "Europe/Berlin" });
  assert.equal(await processDateReminders(AT + 60_000), 2);
  assert.deepEqual(await pushes(), [
    "Erinnerung: „Tandlæge“ – Dato: 15. Jan. 2030, 08:00 (UTC+01:00)",
    "Reminder: “Tandlæge” – Dato: 15 Jan 2030, 8:00 am (UTC+01:00)",
  ]);
  // The raw date is kept with the notification.
  const stored = (await one<{ params: string }>("SELECT params FROM notifications WHERE user_id=? AND subtype='date_reminder'", emma.id))!;
  assert.deepEqual({ value: JSON.parse(stored.params).value, zone: JSON.parse(stored.params).zone }, { value: "2030-01-15T08:00", zone: "Europe/Berlin" });
});

test("the desktop app's feed and the inbox word it for their reader", async () => {
  // English ("en") writes dates as en-GB does; English (US) as en-US (the inbox check below).
  // The feed: the request's language, the person's clock.
  const feed = await withContentLocale("en", () => notificationFeed(emma, null));
  assert.equal(feed.notifications[0].text, "Reminder: “Tandlæge” – Dato: 15 Jan 2030, 8:00 am (UTC+01:00)");
  // Dirk's 24 hours also on an English request.
  const dirkFeed = await withContentLocale("en", () => notificationFeed(dirk, null));
  assert.equal(dirkFeed.notifications[0].text, "Reminder: “Tandlæge” – Dato: 15 Jan 2030, 08:00 (UTC+01:00)");
  // On automatic: the regional format of the request (en-GB: 24 hours).
  await setUserClock(emma, "auto");
  const gb = await withContentLocale("en", () => notificationFeed(emma, null, { acceptLanguage: "en-GB,en;q=0.9" }));
  assert.equal(gb.notifications[0].text, "Reminder: “Tandlæge” – Dato: 15 Jan 2030, 08:00 (UTC+01:00)");
  await setUserClock(emma, "12");
  // The inbox line: the page's language and clock.
  const n = (await one<{ id: string; body: string; kind: string; subtype: string; params: string }>("SELECT id,body,kind,subtype,params FROM notifications WHERE user_id=? AND subtype='date_reminder'", emma.id))!;
  const en = (de: string, english: string) => (void de, english);
  const line = notificationLine(n as never, en, [], (s) => s, (value, zone) => formatDateValueFor(value, zone, "en-US", 12));
  assert.equal(line.detail, "Dato: Jan 15, 2030, 8:00 AM (UTC+01:00)");
  const de = (german: string) => german;
  assert.equal(notificationLine(n as never, de, [], (s) => s, (value, zone) => formatDateValueFor(value, zone, "de-DE", 24)).detail, "Dato: 15. Jan. 2030, 08:00 (UTC+01:00)");
});

test("a date without a time, and a notification stored before keeps its text", async () => {
  const rowId = await row("Fødselsdag", "2030-02-01");
  await setDateReminder(emma, { pageId, rowId, fieldId: "due", offset: 0, timeZone: "Europe/Berlin" });
  assert.equal(await processDateReminders(Date.parse("2030-02-01T12:00:00Z")), 1);
  assert.deepEqual(await pushes(), ["Reminder: “Fødselsdag” – Dato: 1 Feb 2030"]);
  // Stored before the raw date was kept: its German date stays.
  await run(
    `INSERT INTO notifications(id,user_id,body,page_id,kind,${NOTIFICATION_FIELDS}) VALUES(?,?,?,?,'reminder',${NOTIFICATION_FIELD_VALUES})`,
    id(),
    emma.id,
    "Erinnerung: „Gammel“ – Dato: 3. März 2030",
    pageId,
    ...notificationFields({ subtype: "date_reminder", params: { record: "Gammel", field: "Dato", date: "3. März 2030" } }),
  );
  assert.deepEqual(await pushes(), ["Reminder: “Gammel” – Dato: 3. März 2030"]);
});
