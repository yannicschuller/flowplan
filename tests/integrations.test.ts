import { z } from "zod";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHmac, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mapAsync } from "../modules/shared/each-async";
import { createdResult } from "./helpers/created-result";
import { tcpAddress } from "./helpers/tcp-address";
import { tokenResult } from "./helpers/token-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-integrations-"));
// The scheduled backups here are the portable SQLite copy on PostgreSQL too
// (the pg_dump archives: tests/pg-backup.test.ts).
process.env.FLOWPLAN_BACKUP_FORMAT = "sqlite";
process.env.APP_URL = "https://flowplan.example.test";
const { run, one, all, id } = await import("../modules/platform/db");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { command } = await import("../modules/api/api");
const { identityFromApiToken, listApiTokens } = await import("../modules/auth/api-tokens");
const { calendarFeed } = await import("../modules/calendar/calendar-feed");
const { createWebhook, flushWebhooks } = await import("../modules/notifications/webhooks");
const mail = await import("../modules/notifications/mail");
const { runScheduledBackup } = await import("../modules/admin/scheduled-backup");
const { disableInactiveAccounts } = await import("../modules/auth/inactive-accounts");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,locale) VALUES(?,?,?,?,'de')", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
const ana = await person("Ana"),
  ben = await person("Ben");
const wid = await createWorkspace(ana.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const db = await createPage(wid, space, ana.id, "Termine", "database");
// A calendar view on the due date.
const views = JSON.parse((await one<{ views: string }>("SELECT views FROM databases WHERE page_id=?", db))!.views);
views.push({ id: "cal", name: "Kalender", type: "calendar", filters: [], sorts: [], dateField: "date", calendar: { mode: "month", timeZone: "Europe/Berlin" } });
await run("UPDATE databases SET views=? WHERE page_id=?", JSON.stringify(views), db);

test("API tokens act as their owner; read tokens only read; nothing administrative", async () => {
  const read = tokenResult(await command(ana, { action: "token.create", name: "Skript", scope: "read" }));
  const write = z.object({ token: z.string(), id: z.string() }).parse(await command(ana, { action: "token.create", name: "n8n", scope: "write" }));
  assert.match(write.token, /^fp_/);
  assert.equal((await listApiTokens(ana)).length, 2);
  assert.equal(JSON.stringify(await listApiTokens(ana)).includes(write.token), false, "only a prefix is listed");
  const reader = (await identityFromApiToken(`Bearer ${read.token}`))!;
  const writer = (await identityFromApiToken(`Bearer ${write.token}`))!;
  assert.equal(writer.id, ana.id);
  assert.equal(writer.isAdmin, false);
  await assert.rejects(async () => await command(reader, { action: "row.create", pageId: db, cells: { title: "x" } }), /nur lesen/);
  const created = createdResult(await command(writer, { action: "row.create", pageId: db, cells: { title: "Per API" } }));
  assert.ok(await one("SELECT 1 FROM rows WHERE id=?", created.id));
  await assert.rejects(async () => await command(writer, { action: "admin.settings", settings: {} }), /API-Token/);
  await assert.rejects(async () => await command(writer, { action: "token.create", name: "x", scope: "write" }), /API-Token/);
  await command(ana, { action: "token.revoke", id: write.id });
  assert.equal(await identityFromApiToken(`Bearer ${write.token}`), null);
  assert.equal(await identityFromApiToken("Bearer fp_unknown_token_value_0000000000"), null);
});

test("calendar feeds list visible dated records with repeats and stop with access", async () => {
  const rows = await mapAsync([
    { title: "Termin", date: "2026-10-05T09:00:00+02:00" },
    { title: "Ganztag; mit, Zeichen", date: "2026-10-07" },
    { title: "Ohne Datum" },
  ], async (cells) => createdResult(await command(ana, { action: "row.create", pageId: db, cells })).id);
  await run("UPDATE rows SET recurrence=? WHERE id=?", JSON.stringify({ freq: "weekly", interval: 1, count: 4 }), rows[0]);
  // A private record of Ana stays out of Ben's feed.
  const secret = createdResult(await command(ana, { action: "row.create", pageId: db, cells: { title: "Privat", date: "2026-10-09" } })).id;
  await run("UPDATE rows SET access='private' WHERE id=?", secret);
  const feed = z.object({ url: z.string() });
  const { url } = feed.parse(await command(ben, { action: "calendar.feed", pageId: db, viewId: "cal" }));
  const token = url.split("/").pop()!.replace(/\.ics$/, "");
  const ics = await calendarFeed(token);
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /SUMMARY:Termin\r\n/);
  assert.match(ics, /DTSTART:20261005T070000Z/);
  assert.match(ics, /RRULE:FREQ=WEEKLY;INTERVAL=1;COUNT=4/);
  assert.ok(ics.includes("SUMMARY:Ganztag\\; mit\\, Zeichen"), "text is escaped");
  assert.match(ics, /DTSTART;VALUE=DATE:20261007\r\nDTEND;VALUE=DATE:20261008/);
  assert.doesNotMatch(ics, /Ohne Datum|Privat/);
  // A new link replaces the old one; leaving the workspace ends the feed.
  const again = feed.parse(await command(ben, { action: "calendar.feed", pageId: db, viewId: "cal" }));
  await assert.rejects(async () => await calendarFeed(token), /Unbekannter Kalender/);
  const token2 = again.url.split("/").pop()!.replace(/\.ics$/, "");
  await run("DELETE FROM members WHERE workspace_id=? AND user_id=?", wid, ben.id);
  await assert.rejects(async () => await calendarFeed(token2), /Unbekannter Kalender/);
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
});

test("webhooks are signed, refuse internal addresses and retry failures", async () => {
  const received: { body: string; signature: string }[] = [];
  let fail = true;
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (fail) {
        fail = false;
        res.writeHead(500).end();
        return;
      }
      received.push({ body, signature: String(req.headers["x-flowplan-signature"]) });
      res.writeHead(204).end();
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  after(() => server.close());
  const target = `http://127.0.0.1:${tcpAddress(server.address()).port}/hook`;
  await assert.rejects(createWebhook(ana, { workspaceId: wid, url: target, events: ["row.created"] }), /HTTPS|Interne/);
  await assert.rejects(createWebhook(ben, { workspaceId: wid, url: "https://example.com", events: ["row.created"] }), /Eigentümer/);
  process.env.FLOWPLAN_WEBHOOK_ALLOW_PRIVATE = "true";
  const hook = await createWebhook(ana, { workspaceId: wid, url: target, events: ["row.created", "row.updated"] });
  const row = createdResult(await command(ben, { action: "row.create", pageId: db, cells: { title: "Neu" } })).id;
  // The first attempt goes out right away and fails; the retry delivers.
  const firstAttempt = Promise.withResolvers<number>();
  setTimeout(() => firstAttempt.resolve(received.length), 100);
  assert.equal(await firstAttempt.promise, 0, "first attempt failed");
  await flushWebhooks(Date.now() + 3600_000);
  assert.equal(received.length, 1, "retried");
  const payload = JSON.parse(received[0].body);
  assert.equal(payload.event, "row.created");
  assert.equal(payload.data.rowId, row);
  assert.equal(payload.data.cells.title, "Neu");
  assert.equal(received[0].signature, `sha256=${createHmac("sha256", hook.secret).update(received[0].body).digest("hex")}`);
  delete process.env.FLOWPLAN_WEBHOOK_ALLOW_PRIVATE;
});

test("invitations and unread notifications go out by e-mail when SMTP is set", async () => {
  const sent: { to: string; subject: string; text: string }[] = [];
  mail.setMailSender(async (m) => {
    sent.push(m);
  });
  // Without SMTP nothing is queued.
  await command(ana, { action: "member.invite", workspaceId: wid, email: "neu@example.test", role: "editor" });
  await mail.flushMailQueue();
  assert.equal(sent.length, 0);
  process.env.SMTP_HOST = "smtp.example.test";
  process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
  await command(ana, { action: "member.invite", workspaceId: wid, email: "gast@example.test", role: "viewer", guest: true });
  // The invitation goes out right away; a parallel run does not send it twice.
  await Promise.all([mail.dispatchMail(), mail.flushMailQueue()]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "gast@example.test");
  assert.match(sent[0].subject, /Ana hat dich als Gast zu „Team“ eingeladen/);
  assert.match(sent[0].text, /https:\/\/flowplan\.example\.test/);
  // Two unread notifications for Ben become one summary; read ones do not.
  const old = "2020-01-01 00:00:00";
  for (const body of ["Ana hat dich erwähnt", "Neue Antwort"])
    await run("INSERT INTO notifications(id,user_id,body,page_id,kind,created_at) VALUES(?,?,?,?,?,?)", id(), ben.id, body, db, "mention", old);
  await run("INSERT INTO notifications(id,user_id,body,page_id,kind,created_at,read_at) VALUES(?,?,?,?,?,?,?)", id(), ben.id, "Gelesen", db, "mention", old, old);
  assert.equal(await mail.queueNotificationDigests(), 1);
  assert.equal(await mail.queueNotificationDigests(), 0, "each notification is sent once");
  await mail.flushMailQueue();
  const digest = sent.at(-1)!;
  assert.equal(digest.to, "ben@example.test");
  assert.match(digest.subject, /2 neue Benachrichtigungen/);
  assert.doesNotMatch(digest.text, /Gelesen/);
  // Someone who uses Flowplan in English gets the summary in English.
  await run("UPDATE users SET locale='en' WHERE id=?", ben.id);
  await run("INSERT INTO notifications(id,user_id,body,page_id,kind,created_at) VALUES(?,?,?,?,?,?)", id(), ben.id, "Ana hat dich in „Plan“ erwähnt", db, "mention", old);
  assert.equal(await mail.queueNotificationDigests(), 1);
  await mail.flushMailQueue();
  assert.equal(sent.at(-1)!.subject, "Ana mentioned you in “Plan”");
  assert.match(sent.at(-1)!.text, /^Hello Ben,/);
  await run("UPDATE users SET locale=NULL WHERE id=?", ben.id);
  // Switched off: no e-mail for that kind.
  await command(ben, { action: "notification.prefs", kind: "comment", inbox: true, push: true, email: false });
  await run("INSERT INTO notifications(id,user_id,body,page_id,kind,created_at) VALUES(?,?,?,?,?,?)", id(), ben.id, "Kommentar", db, "comment", old);
  assert.equal(await mail.queueNotificationDigests(), 0);
  // A failing server is retried later, not lost.
  mail.setMailSender(async () => {
    throw new Error("451 try again");
  });
  await mail.queueMail("x@example.test", "Test", "Text", "<p>Text</p>");
  await mail.flushMailQueue();
  assert.equal((await mail.mailStatus()).pending, 1);
  assert.match(String((await mail.mailStatus()).lastError), /451/);
  mail.setMailSender(undefined);
  delete process.env.SMTP_HOST;
});

test("scheduled backups keep the newest copies; inactive accounts are disabled", async () => {
  await saveInstanceSettings({ backupKeep: 2 });
  for (const at of [1, 2, 3].map((d) => Date.UTC(2026, 8, d)))
    assert.equal((await runScheduledBackup(at)).error, null);
  const folder = join(process.env.FLOWPLAN_DATA_DIR!, "backups");
  assert.ok(existsSync(folder));
  assert.deepEqual(readdirSync(folder).sort(), ["flowplan-2026-09-02-00-00.sqlite", "flowplan-2026-09-03-00-00.sqlite"]);
  // Inactivity: off by default, then after the chosen days.
  await run("UPDATE users SET last_login_at=? WHERE id=?", Date.now() - 400 * 86400_000, ben.id);
  assert.deepEqual(await disableInactiveAccounts(), []);
  await saveInstanceSettings({ inactiveDays: 365 });
  await run("UPDATE users SET last_login_at=? WHERE id<>?", Date.now(), ben.id);
  // A session in use counts as activity (stay signed in, the apps).
  await run("UPDATE sessions SET last_seen=? WHERE user_id=?", Date.now(), ben.id);
  assert.deepEqual(await disableInactiveAccounts(), []);
  await run("UPDATE sessions SET last_seen=? WHERE user_id=?", Date.now() - 400 * 86400_000, ben.id);
  assert.deepEqual(await disableInactiveAccounts(), [ben.id]);
  assert.equal((await one<{ disabled: number }>("SELECT disabled FROM users WHERE id=?", ben.id))!.disabled, 1);
  assert.equal((await all("SELECT 1 FROM sessions WHERE user_id=?", ben.id)).length, 0);
});

test("owners register and remove webhooks with a write API token (n8n trigger); read tokens cannot", async () => {
  const { listWebhooks } = await import("../modules/notifications/webhooks");
  const write = tokenResult(await command(ana, { action: "token.create", name: "n8n trigger", scope: "write" }));
  const read = tokenResult(await command(ana, { action: "token.create", name: "n8n read", scope: "read" }));
  const writer = (await identityFromApiToken(`Bearer ${write.token}`))!;
  const reader = (await identityFromApiToken(`Bearer ${read.token}`))!;
  await assert.rejects(createWebhook(reader, { workspaceId: wid, url: "https://example.com/hook", events: ["row.created"] }), /nur lesen/);
  process.env.FLOWPLAN_WEBHOOK_ALLOW_PRIVATE = "true";
  try {
    const hook = await createWebhook(writer, { workspaceId: wid, url: "http://n8n.internal:5678/webhook/abc", events: ["row.created", "page.created"], pageId: db });
    assert.match(hook.secret, /^[A-Za-z0-9_-]{20,}$/);
    const listed = (await listWebhooks(writer, wid)).find((h) => h.id === hook.id);
    assert.deepEqual(listed?.events, ["row.created", "page.created"]);
    assert.equal(listed?.page_id, db);
    await command(writer, { action: "webhook.delete", workspaceId: wid, id: hook.id });
    assert.equal((await listWebhooks(ana, wid)).some((h) => h.id === hook.id), false);
  } finally {
    delete process.env.FLOWPLAN_WEBHOOK_ALLOW_PRIVATE;
  }
});
