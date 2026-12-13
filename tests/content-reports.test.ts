// "Inhalt melden" (modules/publishing/content-reports.ts): what a visitor may report and
// how (validation, the CSAM reason without name and address, the honeypot,
// rate limits, no IP address stored), the switch (off: 404), who sees and
// decides (instance administrators only, never an API token), what each
// decision does (publication ended, link removed, form closed, account
// suspended) and the notices: the administrators' notification, the
// statement of reasons for the person who published (in their language),
// the notifier's receipt and outcome – and that the notifier's name and
// address are gone once the report is closed (retention).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z, ZodError } from "zod";
import type { Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-content-reports-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_FROM = "Flowplan <flowplan@example.test>";
const { run, one, all, id, tableNames } = await import("../modules/platform/db");
const { hash } = await import("../modules/auth/auth");
const { HttpError } = await import("../modules/platform/http-error");
const { setMailSender } = await import("../modules/notifications/mail");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const reports = await import("../modules/publishing/content-reports");
const { englishMessage } = await import("../modules/i18n/i18n-errors");
const { withContentLocale } = await import("../modules/platform/content-locale");
const handler = await import("../app/api/report/handler");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

// Mails leave the queue through this instead of SMTP; the tests read the
// queue (mail_queue), which keeps them.
setMailSender(async () => undefined);

async function account(name: string, groups: string[] = [], locale = "de") {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email,locale) VALUES(?,?,?,?,?)", uid, `sub-${uid}`, name, `${name.toLowerCase()}@example.test`, locale);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires,created_at) VALUES(?,?,?,?,?)", hash(`session-${uid}`), uid, JSON.stringify(groups), Date.now() + 3_600_000, Date.now());
  const identity: Identity = { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups, isAdmin: groups.includes("flowplan-admins"), disabled: 0, created_at: "" };
  return identity;
}
const admin = await account("Ada", ["flowplan-admins"]);
const owner = await account("Olga");
const english = await account("Emma", [], "en");
const visitor = await account("Vera");

const workspace = id();
await run("INSERT INTO workspaces(id,name,created_by) VALUES(?,?,?)", workspace, "Team", owner.id);
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'owner')", workspace, owner.id);
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'owner')", workspace, english.id);

// A published page (with a sub-page), a page behind a share link, a public form.
async function published(title: string, by = owner) {
  const page = id(),
    token = id();
  await run("INSERT INTO pages(id,workspace_id,title,kind,created_by,public_token) VALUES(?,?,?,'document',?,?)", page, workspace, title, by.id, token);
  await run("INSERT INTO publications(page_id,include_children,published_by,published_at) VALUES(?,1,?,CURRENT_TIMESTAMP)", page, by.id);
  await run("INSERT INTO publication_pages(root_id,page_id) VALUES(?,?)", page, page);
  return { page, token };
}
async function shared(title: string) {
  const page = id(),
    token = id();
  await run("INSERT INTO pages(id,workspace_id,title,kind,created_by) VALUES(?,?,?,'document',?)", page, workspace, title, owner.id);
  await run("INSERT INTO share_links(token,root_id,name,role,created_by) VALUES(?,?,?,'viewer',?)", token, page, "Link", english.id);
  return { page, token };
}
async function publicForm(title: string) {
  const page = id(),
    token = id();
  await run("INSERT INTO pages(id,workspace_id,title,kind,created_by) VALUES(?,?,?,'database',?)", page, workspace, title, owner.id);
  await run("INSERT INTO forms(page_id,token,enabled,internal,anonymous,config) VALUES(?,?,1,0,1,'{}')", page, token);
  return { page, token };
}

let ip = 10;
const headers = (address = `203.0.113.${ip++}`) => new Headers({ "x-forwarded-for": address });
const valid = (target: Record<string, string>, more: Parameters<typeof reports.submitReport>[0] = {}) => ({
  ...target,
  reason: "illegal",
  explanation: "Dieser Text verbreitet Hetze.",
  name: "Nina Notifier",
  email: "nina@example.test",
  goodFaith: true,
  ...more,
});
const refused = async <T>(fn: () => Promise<T>, status: number) => {
  try {
    await fn();
  } catch (e) {
    if (e instanceof ZodError) return assert.equal(status, 400, `ZodError, expected ${status}`);
    assert.ok(e instanceof HttpError, String(e));
    return assert.equal(e.status, status, e.message);
  }
  assert.fail(`not refused (expected ${status})`);
};

test("a report of a published page: stored with the page, the administrators notified, a receipt with the number", async () => {
  const p = await published("Leitfaden");
  const result = await withContentLocale("de", () => reports.submitReport(valid({ share: p.token }), headers()));
  assert.match(result.reference, /^R-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(result.mailed, true);
  const row = await one<Parameters<typeof reports.outcomeMail>[0]>("SELECT * FROM content_reports WHERE reference=?", result.reference);
  assert.equal(row?.target, "publication");
  assert.equal(row?.page_id, p.page);
  assert.equal(row?.published_by, owner.id);
  assert.equal(row?.status, "open");
  assert.equal(row?.url, `https://flowplan.example.test/share/${p.token}`);
  assert.equal(row?.notifier_email, "nina@example.test");
  const notes = await all<{ user_id: string; body: string; link: string; subtype: string; params: string }>("SELECT user_id,body,link,subtype,params FROM notifications WHERE kind='content_report'");
  assert.deepEqual(notes.map((n) => n.user_id), [admin.id], "only administrators");
  assert.equal(notes[0].link, `#settings/instance/reports/report/${String(row?.id)}`);
  assert.equal(notes[0].body, `Neue Meldung ${result.reference}: Rechtswidriger Inhalt – „Leitfaden“.`);
  assert.equal(englishMessage(notes[0].body), `New report ${result.reference}: Illegal content – “Leitfaden”.`);
  const receipt = await one<{ recipient: string; subject: string; text: string }>("SELECT recipient,subject,text FROM mail_queue WHERE recipient='nina@example.test'");
  assert.equal(receipt?.subject, `Deine Meldung ist eingegangen (${result.reference})`);
  assert.match(receipt!.text, new RegExp(`/share/${p.token}`));
});

test("validation: reason, explanation and its length, the good-faith statement, name and e-mail except for CSAM", async () => {
  const p = await published("Prüfseite");
  const target = { share: p.token };
  await refused(() => reports.submitReport(valid(target, { reason: "boring" }), headers()), 400);
  await refused(() => reports.submitReport(valid(target, { explanation: "   " }), headers()), 400);
  await refused(() => reports.submitReport(valid(target, { explanation: "x".repeat(5001) }), headers()), 400);
  await refused(() => reports.submitReport(valid(target, { goodFaith: false }), headers()), 400);
  await refused(() => reports.submitReport(valid(target, { email: "not-an-address" }), headers()), 400);
  await refused(() => reports.submitReport(valid(target, { email: "" }), headers()), 400);
  await refused(() => reports.submitReport(valid(target, { name: "" }), headers()), 400);
  // CSAM: name and address may stay empty (DSA Art. 16(2)(c)).
  const csam = await reports.submitReport(valid(target, { reason: "csam", name: "", email: "" }), headers());
  assert.equal(csam.mailed, false);
  const row = await one<{ notifier_name: string | null; notifier_email: string | null; reason: string }>("SELECT notifier_name,notifier_email,reason FROM content_reports WHERE reference=?", csam.reference);
  assert.deepEqual({ ...row }, { notifier_name: null, notifier_email: null, reason: "csam" });
  const note = await one<{ severity: string }>("SELECT severity FROM notifications WHERE kind='content_report' AND body LIKE ?", `%${csam.reference}%`);
  assert.equal(note?.severity, "critical");
  // Only public addresses: an unknown token, a page outside the share.
  await refused(() => reports.submitReport(valid({ share: id() }), headers()), 404);
  const other = await published("Andere");
  await refused(() => reports.submitReport(valid({ share: p.token, page: other.page }), headers()), 404);
});

test("a sub-page, a share link, a shared record's address and a public form are reported with their own address", async () => {
  const p = await published("Handbuch");
  const sub = id();
  await run("INSERT INTO pages(id,workspace_id,parent_id,title,kind,created_by) VALUES(?,?,?,?,'document',?)", sub, workspace, p.page, "Kapitel 2", owner.id);
  const a = await reports.resolveReportTarget({ share: p.token, page: sub });
  assert.equal(a.pageId, sub);
  assert.equal(a.title, "Kapitel 2");
  assert.equal(a.url, `https://flowplan.example.test/share/${p.token}/${sub}`);
  const s = await shared("Intern geteilt");
  const b = await reports.resolveReportTarget({ share: s.token });
  assert.equal(b.target, "share_link");
  assert.equal(b.responsibleId, english.id, "the link's creator");
  const f = await publicForm("Gewinnspiel");
  const c = await reports.resolveReportTarget({ form: f.token });
  assert.equal(c.target, "form");
  assert.equal(c.url, `https://flowplan.example.test/forms/${f.token}`);
  assert.equal(reports.reportHref({ share: p.token, page: sub }), `/report?share=${p.token}&page=${sub}`);
  assert.equal(reports.reportHref({ form: f.token }, true), `https://flowplan.example.test/report?form=${f.token}`);
});

test("the honeypot: answered like a success, nothing stored", async () => {
  const p = await published("Honig");
  const before = (await one<{ n: number }>("SELECT COUNT(*) n FROM content_reports"))!.n;
  const result = await reports.submitReport(valid({ share: p.token }, { website: "https://spam.example" }), headers());
  assert.match(result.reference, /^R-/);
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM content_reports"))!.n, before);
});

test("rate limits: per visitor (address hash, in memory) and per page", async () => {
  const p = await published("Viel gemeldet");
  const address = "198.51.100.7";
  for (let i = 0; i < reports.REPORT_RATE.perAddressHour; i++)
    await reports.submitReport(valid({ share: p.token }, { email: `n${i}@example.test` }), headers(address));
  await refused(() => reports.submitReport(valid({ share: p.token }, { email: "late@example.test" }), headers(address)), 429);
  // Another visitor still may – until the page's daily limit.
  const q = await published("Seite mit Tageslimit");
  for (let i = 0; i < reports.REPORT_RATE.perPageDay; i++)
    await run("INSERT INTO content_reports(id,reference,target,token,page_id,url,reason,explanation,created_at) VALUES(?,?,?,?,?,?,?,?,?)", id(), `R-SEED-${String(i).padStart(4, "0")}`, "publication", q.token, q.page, "x", "spam", "x", Date.now());
  await refused(() => reports.submitReport(valid({ share: q.token }, { email: "page@example.test" }), headers()), 429);
});

test("no IP address is stored anywhere", async () => {
  const p = await published("Adressfrei");
  const address = "192.0.2.199";
  await reports.submitReport(valid({ share: p.token }, { email: "ip@example.test" }), headers(address));
  for (const table of await tableNames()) {
    const rows = await all(`SELECT * FROM "${table}"`).catch(() => []);
    assert.ok(!JSON.stringify(rows).includes(address), `${table} holds the address`);
  }
});

test("switched off: no reports, the API answers 404, the form's link is gone", async () => {
  const p = await published("Aus");
  await saveInstanceSettings({ contentReports: false });
  try {
    await refused(() => reports.submitReport(valid({ share: p.token }), headers()), 404);
    const response = await handler.POST(
      new Request("https://flowplan.example.test/api/report", { method: "POST", headers: { origin: "https://flowplan.example.test", "content-type": "application/json", "x-forwarded-for": "203.0.113.250" }, body: JSON.stringify(valid({ share: p.token })) }),
    );
    assert.equal(response.status, 404);
  } finally {
    await saveInstanceSettings({ contentReports: true });
  }
});

test("the plain form without JavaScript: sent on to the confirmation, refusals back to the form", async () => {
  const p = await published("Ohne Skript");
  const post = (body: Record<string, string>) =>
    handler.POST(
      new Request("https://flowplan.example.test/api/report", {
        method: "POST",
        headers: { origin: "https://flowplan.example.test", "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": `203.0.113.${ip++}` },
        body: new URLSearchParams(body).toString(),
      }),
    );
  const ok = await post({ share: p.token, reason: "spam", explanation: "Werbung", name: "Paul", email: "paul@example.test", goodFaith: "on" });
  assert.equal(ok.status, 303);
  assert.match(ok.headers.get("location")!, /\/report\?done=R-[A-Z0-9]{4}-[A-Z0-9]{4}&mailed=1$/);
  const bad = await post({ share: p.token, reason: "spam", explanation: "Werbung", goodFaith: "on" });
  assert.equal(bad.status, 303);
  assert.equal(bad.headers.get("location"), `https://flowplan.example.test/report?share=${p.token}&error=invalid`);
  // Another origin is refused.
  const foreign = await handler.POST(new Request("https://flowplan.example.test/api/report", { method: "POST", headers: { origin: "https://evil.example", "content-type": "application/json" }, body: "{}" }));
  assert.equal(foreign.status, 403);
});

test("only instance administrators see and decide reports – never members or API tokens", async () => {
  const p = await published("Rechte");
  const { reference } = await reports.submitReport(valid({ share: p.token }), headers());
  const reportId = (await one<{ id: string }>("SELECT id FROM content_reports WHERE reference=?", reference))!.id;
  await refused(() => reports.reportList(visitor), 403);
  await refused(() => reports.reportDetail(visitor, reportId), 403);
  await refused(() => reports.decideReport(visitor, { id: reportId, decision: "dismissed" }), 403);
  await refused(() => reports.reportList({ ...admin, apiScope: "write" }), 403);
  const list = await reports.reportList(admin, { q: reference });
  assert.deepEqual(list.items.map((i) => i.reference), [reference]);
  assert.ok(list.open >= 1);
  // Open first, the oldest on top.
  const open = await reports.reportList(admin, { status: "open", limit: 100 });
  assert.ok(open.items.every((i, n) => !n || i.createdAt >= open.items[n - 1].createdAt));
  const detail = await reports.reportDetail(admin, reportId);
  assert.equal(detail.notifier?.email, "nina@example.test");
  assert.equal(detail.responsible?.id, owner.id);
  assert.equal(detail.active, true);
  assert.equal(detail.page?.workspace, "Team");
  assert.equal(detail.page?.deleted, false);
  assert.equal(detail.owner, null, "the owner who also published is named once");
  assert.equal(z.union([z.number(), z.nan(), z.literal([Infinity, -Infinity])]).safeParse(detail.others).success, true);
});

test("ending a publication: the page is no longer public, the owner gets the statement of reasons, the notifier the outcome, the notifier's data is deleted", async () => {
  const p = await published("Hetzschrift");
  const { reference } = await reports.submitReport(valid({ share: p.token }, { email: "outcome@example.test" }), headers());
  const reportId = (await one<{ id: string }>("SELECT id FROM content_reports WHERE reference=?", reference))!.id;
  const result = await reports.decideReport(admin, { id: reportId, decision: "restricted", note: "Verstößt gegen § 130 StGB." });
  assert.equal(result.status, "actioned");
  assert.equal(result.notified, 1);
  assert.equal(result.notifierMailed, true);
  assert.equal((await one<{ public_token: string | null }>("SELECT public_token FROM pages WHERE id=?", p.page))?.public_token, null);
  assert.equal(await one("SELECT 1 FROM publications WHERE page_id=?", p.page), undefined);
  await refused(() => reports.resolveReportTarget({ share: p.token }), 404);
  const row = await one<Parameters<typeof reports.outcomeMail>[0]>("SELECT * FROM content_reports WHERE id=?", reportId);
  assert.equal(row?.notifier_name, null);
  assert.equal(row?.notifier_email, null);
  assert.equal(row?.decision, "restricted");
  assert.equal(row?.decided_by, admin.id);
  assert.equal(row?.explanation, "Dieser Text verbreitet Hetze.", "the rest stays for the audit trail");
  // The statement of reasons (DSA Art. 17).
  const notice = await one<{ subject: string; text: string }>("SELECT subject,text FROM mail_queue WHERE recipient=? ORDER BY next_at DESC", owner.email);
  assert.equal(notice?.subject, "Dein Inhalt „Hetzschrift“ wurde eingeschränkt");
  assert.match(notice!.text, /Die Veröffentlichung von „Hetzschrift“ wurde beendet\./);
  assert.match(notice!.text, /Grund der Meldung: Rechtswidriger Inhalt/);
  assert.match(notice!.text, /Anmerkung der Administration: Verstößt gegen § 130 StGB\./);
  assert.match(notice!.text, new RegExp(`die Administration dieser Instanz und nenne die Nummer ${reference}`));
  assert.match(notice!.text, /nicht ein automatisches Verfahren/);
  assert.ok(!notice!.text.includes("Nina") && !notice!.text.includes("outcome@example.test"), "the notifier is not named");
  const inbox = await one<{ body: string; subtype: string; emailed_at: string | null }>("SELECT body,subtype,emailed_at FROM notifications WHERE user_id=? AND kind='security'", owner.id);
  assert.equal(inbox?.subtype, "content_restricted");
  assert.ok(inbox?.emailed_at, "not again in the e-mail summary");
  assert.equal(englishMessage(inbox!.body), `After a report (${reference}, reason: Illegal content) your public content “Hetzschrift” was restricted.`);
  const outcome = await one<{ subject: string; text: string }>("SELECT subject,text FROM mail_queue WHERE recipient='outcome@example.test' AND subject LIKE 'Entscheidung%'");
  assert.equal(outcome?.subject, `Entscheidung zu deiner Meldung ${reference}`);
  assert.match(outcome!.text, /nicht mehr öffentlich erreichbar/);
  // Audited; decided once only.
  assert.ok(await one("SELECT 1 FROM audit WHERE action='report.restricted' AND resource_id=? AND actor_id=?", reportId, admin.id));
  await refused(() => reports.decideReport(admin, { id: reportId, decision: "dismissed" }), 409);
});

test("a share link is removed, the link's creator gets the notice in English; dismissing tells the notifier", async () => {
  const s = await shared("Geteilte Notizen");
  const first = await withContentLocale("en", () => reports.submitReport(valid({ share: s.token }, { reason: "privacy", email: "en@example.test" }), headers()));
  const firstId = (await one<{ id: string; locale: string }>("SELECT id,locale FROM content_reports WHERE reference=?", first.reference))!;
  assert.equal(firstId.locale, "en");
  await reports.decideReport(admin, { id: firstId.id, decision: "restricted" });
  assert.equal(await one("SELECT 1 FROM share_links WHERE token=?", s.token), undefined);
  const notice = await one<{ subject: string; text: string }>("SELECT subject,text FROM mail_queue WHERE recipient=?", english.email);
  assert.equal(notice?.subject, "Your content “Geteilte Notizen” was restricted");
  assert.match(notice!.text, /The share link to “Geteilte Notizen” was disabled\./);
  assert.match(notice!.text, /Reason of the report: Personal data without consent/);
  // The page's owner (another person) is told as well.
  assert.ok(await one("SELECT 1 FROM mail_queue WHERE recipient=? AND subject LIKE '%Geteilte Notizen%'", owner.email));
  const outcome = await one<{ subject: string }>("SELECT subject FROM mail_queue WHERE recipient='en@example.test' AND subject LIKE 'Decision%'");
  assert.equal(outcome?.subject, `Decision on your report ${first.reference}`);

  const p = await published("Harmlos");
  const second = await reports.submitReport(valid({ share: p.token }, { reason: "spam", email: "dismiss@example.test" }), headers());
  const secondId = (await one<{ id: string }>("SELECT id FROM content_reports WHERE reference=?", second.reference))!.id;
  const before = (await one<{ n: number }>("SELECT COUNT(*) n FROM mail_queue WHERE recipient=?", owner.email))!.n;
  const dismissed = await reports.decideReport(admin, { id: secondId, decision: "dismissed", note: "Kein Verstoß erkennbar." });
  assert.equal(dismissed.status, "dismissed");
  assert.equal(dismissed.notified, 0, "nobody is restricted, nobody gets a statement");
  assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM mail_queue WHERE recipient=?", owner.email))!.n, before);
  assert.ok((await one<{ public_token: string | null }>("SELECT public_token FROM pages WHERE id=?", p.page))?.public_token, "still published");
  const outcome2 = await one<{ text: string }>("SELECT text FROM mail_queue WHERE recipient='dismiss@example.test' AND subject LIKE 'Entscheidung%'");
  assert.match(outcome2!.text, /keinen Grund gefunden/);
  assert.match(outcome2!.text, /Kein Verstoß erkennbar\./);
});

test("suspending: the form closes, the account is disabled and signed out; never the own account", async () => {
  const mallory = await account("Mallory");
  const f = await publicForm("Passwort-Abfrage");
  await run("UPDATE pages SET owner_id=? WHERE id=?", mallory.id, f.page);
  const { reference } = await reports.submitReport(valid({ form: f.token }, { reason: "fraud" }), headers());
  const reportId = (await one<{ id: string }>("SELECT id FROM content_reports WHERE reference=?", reference))!.id;
  await reports.decideReport(admin, { id: reportId, decision: "suspended" });
  assert.equal((await one<{ enabled: number }>("SELECT enabled FROM forms WHERE token=?", f.token))?.enabled, 0);
  assert.equal((await one<{ disabled: number }>("SELECT disabled FROM users WHERE id=?", mallory.id))?.disabled, 1);
  assert.equal(await one("SELECT 1 FROM sessions WHERE user_id=?", mallory.id), undefined);
  const notice = await one<{ text: string }>("SELECT text FROM mail_queue WHERE recipient=?", mallory.email);
  assert.match(notice!.text, /Das öffentliche Formular „Passwort-Abfrage“ wurde geschlossen\. Außerdem wurde dein Konto gesperrt\./);
  assert.match(notice!.text, /Grund der Meldung: Betrug oder Phishing/);

  const own = await published("Eigene Seite", admin);
  const second = await reports.submitReport(valid({ share: own.token }), headers());
  const secondId = (await one<{ id: string }>("SELECT id FROM content_reports WHERE reference=?", second.reference))!.id;
  await refused(() => reports.decideReport(admin, { id: secondId, decision: "suspended" }), 409);
  assert.equal((await one<{ status: string }>("SELECT status FROM content_reports WHERE id=?", secondId))?.status, "open", "nothing decided");
});

test("retention: closed reports keep no notifier data and go after two years; open ones stay", async () => {
  const now = Date.now();
  const old = now - (reports.REPORT_KEEP_DAYS + 1) * 86_400_000;
  await run("INSERT INTO content_reports(id,reference,target,token,url,reason,explanation,notifier_name,notifier_email,status,decision,decided_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", id(), "R-OLD0-0001", "publication", "t", "x", "spam", "x", "Alt", "alt@example.test", "dismissed", "dismissed", old, old);
  await run("INSERT INTO content_reports(id,reference,target,token,url,reason,explanation,notifier_name,notifier_email,status,decision,decided_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", id(), "R-NEW0-0001", "publication", "t", "x", "spam", "x", "Neu", "neu@example.test", "dismissed", "dismissed", now, now);
  await run("INSERT INTO content_reports(id,reference,target,token,url,reason,explanation,notifier_name,notifier_email,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)", id(), "R-OPEN-0001", "publication", "t", "x", "spam", "x", "Offen", "offen@example.test", "open", old);
  await reports.sweepReports(now);
  assert.equal(await one("SELECT 1 FROM content_reports WHERE reference='R-OLD0-0001'"), undefined);
  assert.deepEqual({ ...(await one("SELECT notifier_name,notifier_email FROM content_reports WHERE reference='R-NEW0-0001'")) }, { notifier_name: null, notifier_email: null });
  assert.deepEqual({ ...(await one("SELECT notifier_name,notifier_email FROM content_reports WHERE reference='R-OPEN-0001'")) }, { notifier_name: "Offen", notifier_email: "offen@example.test" });
});

test("the notification kind is for administrators only and on every channel but chat apps by default", async () => {
  const kinds = await import("../modules/platform/notification-kinds");
  assert.ok(kinds.adminOnlyKinds.includes("content_report"));
  assert.ok(!kinds.kindsFor(false).includes("content_report"));
  assert.deepEqual(kinds.notificationDefaults.content_report, { inbox: true, push: true, email: true, messenger: false });
  assert.deepEqual({ ...(await one("SELECT inbox,push,email FROM notification_defaults WHERE kind='content_report'")) }, { inbox: 1, push: 1, email: 1 });
  // An administrator who switched the inbox off for reports gets none there.
  await run("INSERT INTO notification_prefs(user_id,kind,inbox,push,email) VALUES(?,?,0,0,0)", admin.id, "content_report");
  const p = await published("Stumm");
  const { reference } = await reports.submitReport(valid({ share: p.token }), headers());
  assert.equal(await one("SELECT 1 FROM notifications WHERE kind='content_report' AND body LIKE ?", `%${reference}%`), undefined);
  await run("DELETE FROM notification_prefs WHERE user_id=? AND kind='content_report'", admin.id);
});
