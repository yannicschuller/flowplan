import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mail-failures-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
const { one, all, run, id } = await import("../modules/platform/db");
const mail = await import("../modules/notifications/mail");
const failures = await import("../modules/notifications/mail-failures");
const { monitoringEvents } = await import("../modules/admin-console/admin-monitoring");
import type { Identity } from "../modules/shared/types";

// Given-up e-mails can be resolved, sent again and discarded (#1208).
let smtpDown = true;
const sent: { to: string }[] = [];
mail.setMailSender(async (m) => {
  if (smtpDown) throw new Error("connect ECONNREFUSED 127.0.0.1:25");
  sent.push({ to: m.to });
});

const adminId = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", adminId, `local:${adminId}`, "Ada Admin", "ada@example.test");
const admin: Identity = { id: adminId, name: "Ada Admin", email: "ada@example.test", isAdmin: true, groups: [], disabled: 0, created_at: "" };

// Queues one e-mail and runs it through all eight attempts while SMTP is down.
async function giveUp(to: string) {
  assert.ok(await mail.queueMail(to, "Einladung", "Text", "<p>Text</p>"));
  const row = (await one<{ id: string }>("SELECT id FROM mail_queue WHERE recipient=? ORDER BY next_at DESC LIMIT 1", to))!;
  for (let i = 0; i < mail.MAIL_ATTEMPTS; i++) {
    await run("UPDATE mail_queue SET next_at=0 WHERE id=?", row.id);
    await mail.flushMailQueue(Date.now());
  }
  const after = await one<{ attempts: number; failed_at: number | null }>("SELECT attempts,failed_at FROM mail_queue WHERE id=?", row.id);
  assert.equal(after?.attempts, mail.MAIL_ATTEMPTS);
  assert.ok(after?.failed_at);
  return row.id;
}
const auditOf = (action: string) => all<{ resource_id: string; detail: string }>("SELECT resource_id,detail FROM audit WHERE action=? ORDER BY created_at", action);

test("a given-up e-mail counts until it is marked as resolved; the history keeps it", async () => {
  const first = await giveUp("lena.meyer@example.org");
  const second = await giveUp("tom@example.org");
  let status = await mail.mailStatus();
  assert.equal(status.failed, 2);
  assert.equal(status.resolved, 0);
  assert.match(String(status.lastError), /ECONNREFUSED/);
  const events = await monitoringEvents(Date.now());
  assert.equal(events.find((e) => e.kind === "mail_failed")?.count, 2);

  // The list: masked addresses, never subject or body.
  let list = await failures.mailFailures();
  assert.equal(list.openTotal, 2);
  assert.deepEqual(list.open.map((f) => f.recipient).sort(), ["le•••@example.org", "t•••@example.org"]);
  assert.ok(!JSON.stringify(list).includes("Einladung"));

  // One resolved: it no longer counts, the other one does.
  assert.equal((await failures.mailFailureAction(admin, { action: "mail.resolve", id: first })).changed, 1);
  status = await mail.mailStatus();
  assert.equal(status.failed, 1);
  assert.equal(status.resolved, 1);
  list = await failures.mailFailures();
  assert.equal(list.resolved[0].id, first);
  assert.equal(list.resolved[0].resolvedBy, "Ada Admin");
  assert.ok(list.resolved[0].resolvedAt);
  assert.deepEqual(await auditOf("admin.mail.resolve"), [{ resource_id: first, detail: "" }]);

  // All at once.
  assert.equal((await failures.mailFailureAction(admin, { action: "mail.resolve" })).changed, 1);
  status = await mail.mailStatus();
  assert.equal(status.failed, 0);
  assert.equal(status.resolved, 2);
  // An acknowledged failure's error is no longer "the last error".
  assert.equal(status.lastError, null);
  assert.ok(!(await monitoringEvents(Date.now())).some((e) => e.kind === "mail_failed"));
  assert.equal((await failures.mailFailures()).resolved.map((f) => f.id).includes(second), true);

  // A new failure after the acknowledgement counts again.
  await giveUp("neu@example.org");
  assert.equal((await mail.mailStatus()).failed, 1);
  await failures.mailFailureAction(admin, { action: "mail.discard" });

  // Resolved ones are removed 30 days after the acknowledgement.
  await mail.flushMailQueue(Date.now() + (mail.MAIL_RESOLVED_KEEP_DAYS + 1) * 86_400_000);
  assert.equal((await mail.mailStatus()).resolved, 0);
});

test("send again puts a given-up e-mail back into the queue; discard removes it", async () => {
  const retried = await giveUp("retry@example.org");
  const dropped = await giveUp("drop@example.org");
  smtpDown = false;
  assert.equal((await failures.mailFailureAction(admin, { action: "mail.retry", id: retried })).changed, 1);
  await mail.dispatchMail();
  await mail.flushMailQueue();
  assert.ok((await one<{ sent_at: number | null }>("SELECT sent_at FROM mail_queue WHERE id=?", retried))?.sent_at);
  assert.ok(sent.some((m) => m.to === "retry@example.org"));
  assert.deepEqual(await auditOf("admin.mail.retry"), [{ resource_id: retried, detail: "" }]);

  assert.equal((await failures.mailFailureAction(admin, { action: "mail.discard", id: dropped })).changed, 1);
  assert.equal(await one("SELECT id FROM mail_queue WHERE id=?", dropped), undefined);
  assert.equal((await mail.mailStatus()).failed, 0);
  // Gone: a second discard of it is refused.
  await assert.rejects(() => failures.mailFailureAction(admin, { action: "mail.discard", id: dropped }), /nicht mehr in der Liste/);
  await assert.rejects(() => failures.mailFailureAction(admin, { action: "mail.delete" }));
  smtpDown = true;
});

test("send all again: every open one, also one resolved earlier when retried by id", async () => {
  const a = await giveUp("a@example.org");
  const b = await giveUp("b@example.org");
  await failures.mailFailureAction(admin, { action: "mail.resolve", id: a });
  // Without id only the open ones.
  assert.equal((await failures.mailFailureAction(admin, { action: "mail.retry" })).changed, 1);
  assert.deepEqual(await auditOf("admin.mail.retry").then((r) => r.at(-1)), { resource_id: "instance", detail: "1" });
  // The retry starts a delivery round at once (not awaited): with SMTP down
  // here it may already have counted one new attempt. Fresh means far from
  // given up again, not exactly 0 (that raced on PostgreSQL).
  assert.ok(Number((await one<{ attempts: number }>("SELECT attempts FROM mail_queue WHERE id=?", b))?.attempts) <= 1);
  // A resolved one sent again is open again until it is delivered.
  await failures.mailFailureAction(admin, { action: "mail.retry", id: a });
  const row = await one<{ attempts: number; acked_at: number | null }>("SELECT attempts,acked_at FROM mail_queue WHERE id=?", a);
  assert.ok(Number(row?.attempts) <= 1, `attempts ${row?.attempts}`);
  assert.equal(row?.acked_at, null);
  // The retries' delivery round runs on in the background: let it finish
  // before the next test queues its own, or it claims those rows midway
  // (PostgreSQL: 6 attempts counted instead of 8).
  await mail.dispatchMail();
  await run("DELETE FROM mail_queue");
});

test("a later e-mail delivered to the same address resolves earlier failures to it by itself", async () => {
  const old = await giveUp("same@example.org");
  const other = await giveUp("other@example.org");
  smtpDown = false;
  assert.ok(await mail.queueMail("same@example.org", "Später", "Text", "<p>Text</p>"));
  await mail.flushMailQueue();
  const list = await failures.mailFailures();
  assert.deepEqual(list.open.map((f) => f.id), [other]);
  const resolved = list.resolved.find((f) => f.id === old);
  assert.ok(resolved?.resolvedAt);
  assert.equal(resolved?.resolvedBy, null);
  assert.equal((await mail.mailStatus()).failed, 1);
  smtpDown = true;
  await run("DELETE FROM mail_queue");
});
