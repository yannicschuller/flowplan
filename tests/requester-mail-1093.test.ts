// Replies to requesters by e-mail (#1093, modules/capture/requester-mail.ts and
// modules/capture/inbound-mail.ts): the allow-list with domains and "everyone" (per-sender
// limits, the sender check, the review list), the requester property on new
// records, replies sent from a record (headers, threading, nothing internal
// goes out), answers matched by Reply-To and by In-Reply-To, quoted-text
// stripping, requester mismatch → review, the retention job, locked kinds
// and rights.
import { z } from "zod";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-requester-mail-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.INBOUND_MAIL_DOMAIN = "mail.example.test";
process.env.SMTP_HOST = "smtp.example.test";
process.env.SMTP_FROM = "Flowplan <desk@example.test>";
delete process.env.FLOWPLAN_ANONYMOUS_UPLOAD_MB;
const { run, one, all, id } = await import("../modules/platform/db");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, pageData } = await import("../modules/api/api");
const { HttpError } = await import("../modules/platform/http-error");
const { setMailSender, flushMailQueue } = await import("../modules/notifications/mail");
const inbound = await import("../modules/capture/inbound-mail");
const requester = await import("../modules/capture/requester-mail");
const { rowActivity } = await import("../modules/databases/row-activity");
const { englishMessage } = await import("../modules/i18n/i18n-errors");
const { openApiDocument } = await import("../modules/api/openapi");

type Sent = { to: string; subject: string; text: string; html: string; replyTo?: string; messageId?: string; inReplyTo?: string; references?: string[]; attachments?: { filename: string; content: Buffer }[]; from?: unknown };
const sent: Sent[] = [];
setMailSender(async (m) => {
  sent.push(z.looseObject({ to: z.string(), subject: z.string(), text: z.string(), html: z.string(), replyTo: z.string().optional(), messageId: z.string().optional(), inReplyTo: z.string().optional(), references: z.array(z.string()).optional(), attachments: z.array(z.looseObject({ filename: z.string(), content: z.instanceof(Buffer) })).optional(), from: z.unknown().optional() }).parse(m));
});
after(() => {
  setMailSender(undefined);
  delete process.env.INBOUND_MAIL_DOMAIN;
  delete process.env.SMTP_HOST;
});
// What went out since the last call (a reply also starts sending at once).
const flush = async () => {
  await new Promise((r) => setTimeout(r, 30));
  await flushMailQueue(Date.now() + 1000);
  const out = [...sent];
  sent.length = 0;
  return out;
};

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${uid}@example.test`);
  return { id: uid, name, email: `${uid}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false } satisfies Identity;
}
const failure = async <Result>(fn: () => Promise<Result>) => {
  try {
    await fn();
    return { status: 200, message: "" };
  } catch (error) {
    if (error instanceof HttpError) return { status: error.status, message: error.message };
    throw error;
  }
};
const owner = await user("Olga Owner"),
  editor = await user("Erik Editor"),
  reader = await user("Rita Reader");
const wid = await createWorkspace(owner.id, "Service");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const create = async <Input extends { action: string }>(as: Identity, input: Input) => createdResult(await command(as, input)).id;
const desk = await create(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Service Desk", kind: "database" });
await run(
  "UPDATE databases SET fields=? WHERE page_id=?",
  JSON.stringify([
    { id: "title", name: "Betreff", type: "text" },
    { id: "status", name: "Status", type: "select", options: ["Offen", "Erledigt"] },
    { id: "ticket", name: "Ticket", type: "id", prefix: "SD" },
  ]),
  desk,
);
const save = async <Input extends object>(input: Input, as = owner) => createdResult(await command(as, { action: "inbound.save", workspaceId: wid, ...input }));
const tokenOf = async (addressId: string) => (await one<{ token: string }>("SELECT token FROM inbound_addresses WHERE id=?", addressId))!.token;
let n = 0;
const mail = (over: Partial<import("../modules/capture/inbound-mail").InboundMail> = {}) => ({
  from: "kim@customer.test",
  to: ["inbox@example.test"],
  subject: "Drucker kaputt",
  text: "Hallo, der Drucker druckt nicht.",
  html: "",
  messageId: `<m-${++n}@customer.test>`,
  date: new Date("2026-12-01T08:00:00Z"),
  attachments: [],
  ...over,
});
const comments = async (as: Identity, rowId: string) => z.array(z.looseObject({ id: z.string(), row_id: z.string().nullable(), body: z.string(), kind: z.string().optional(), author_id: z.string().nullable(), name: z.string(), external: z.object({ from: z.string().nullable(), original: z.string().optional() }).optional(), content: z.object({ attrs: z.looseObject({ attachments: z.array(z.object({ name: z.string() })).optional() }).optional() }).nullish() })).parse((await pageData(as, desk)).comments).filter((c) => c.row_id === rowId);

// One address for the whole file: customer.test and the boss, replies on.
const { id: deskAddress } = await save({ pageId: desk, label: "Support", senders: ["@customer.test", "boss@partner.test"], replies: true });
const deskToken = await tokenOf(deskAddress);

test("turning replies on picks the requester property – an e-mail property “Anfragende Person”, created when missing; databases only", async () => {
  const fields = z.array(z.looseObject({ id: z.string(), name: z.string(), type: z.string() })).parse(JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", desk))!.fields));
  const field = fields.find((f) => f.type === "email")!;
  assert.equal(field.name, "Anfragende Person");
  const listed = (await inbound.listInboundAddresses(owner, wid)).addresses.find((a) => a.id === deskAddress)!;
  assert.equal(listed.replies, true);
  assert.equal(listed.requesterField, "Anfragende Person");
  assert.equal(listed.requesterFieldId, field.id);
  assert.equal(listed.everyone, false);
  // Saving again keeps it (no second property).
  await save({ id: deskAddress, pageId: desk, label: "Support", senders: ["@customer.test", "boss@partner.test"] });
  const again = z.array(z.looseObject({ type: z.string() })).parse(JSON.parse((await one<{ fields: string }>("SELECT fields FROM databases WHERE page_id=?", desk))!.fields));
  assert.equal(again.filter((f) => f.type === "email").length, 1);
  // A page target can't answer, a non-e-mail property is refused.
  const page = await create(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Inbox" });
  assert.match((await failure(() => save({ pageId: page, senders: ["customer.test"], replies: true }))).message, /nur für E-Mail-Eingänge in eine Datenbank/);
  assert.match((await failure(() => save({ pageId: desk, senders: ["customer.test"], replies: true, requesterField: "status" }))).message, /E-Mail-Eigenschaft/);
  assert.equal((await failure(() => save({ pageId: desk, senders: ["customer.test"], replies: true }, editor))).status, 403);
  assert.match(JSON.stringify(openApiDocument()), /inbound\.review/);
});

test("allow-list: addresses and whole domains; “*” is everyone, kept as such", async () => {
  assert.equal(inbound.normalizeSender("*"), "*");
  assert.equal(inbound.normalizeSender("@Customer.test"), "customer.test");
  assert.equal(inbound.senderAllowed(["customer.test"], "kim@customer.test"), true);
  assert.equal(inbound.senderAllowed(["customer.test"], "kim@evil.test"), false);
  assert.equal(inbound.senderAllowed(["*"], "kim@evil.test"), false);
  assert.equal(inbound.everyoneAllowed(["*", "a@b.test"]), true);
  const result = await inbound.receiveInboundMail(deskToken, mail({ from: "spam@elsewhere.test" }));
  assert.deepEqual(result, { status: "rejected", reason: "sender" });
});

let rowId = "";
test("a mail from an allowed sender becomes a record with the sender in the requester property and a reply token", async () => {
  const result = await inbound.receiveInboundMail(deskToken, mail({ from: "Kim@Customer.test" }));
  assert.equal(result.status, "stored");
  rowId = z.looseObject({ rowId: z.string() }).parse(result).rowId;
  const row = (await one<{ cells: string; number: number }>("SELECT cells,number FROM rows WHERE id=?", rowId))!;
  const config = (await requester.replyConfig(desk))!;
  assert.equal(JSON.parse(row.cells)[config.field.id], "kim@customer.test");
  const thread = (await one<{ token: string; token_hash: string; address_id: string }>("SELECT token,token_hash,address_id FROM requester_threads WHERE row_id=?", rowId))!;
  assert.match(thread.token, /^[a-z2-7]{32}$/);
  assert.notEqual(thread.token_hash, thread.token);
  assert.equal(thread.address_id, deskAddress);
  const status = await requester.requesterStatus(editor, desk, rowId);
  assert.deepEqual({ ...status }, { enabled: true, requesters: ["kim@customer.test"], recipients: ["kim@customer.test"], mayReply: true, mail: true, field: "Anfragende Person" });
  // Known: the sender, only as a hash.
  const known = await all<{ hash: string; source: string }>("SELECT hash,source FROM requester_known WHERE row_id=?", rowId);
  assert.deepEqual(known.map((k) => k.source), ["mail"]);
  assert.doesNotMatch(JSON.stringify(known), /kim|customer/);
  // A reader sees the setting but may not reply.
  assert.equal((await requester.requesterStatus(reader, desk, rowId)).mayReply, false);
});

let firstMessageId = "";
test("a reply goes only to the requester: Reply-To with the record's token, [SD-n] subject, Message-ID stored; internal notes never go out", async () => {
  await flush();
  await create(editor, { action: "comment.create", pageId: desk, rowId, body: "Intern: Kunde ist wichtig, Vertrag Gold." });
  assert.equal((await flush()).length, 0);
  const reply = z.looseObject({ id: z.string(), kind: z.string() }).parse(await command(editor, { action: "comment.create", pageId: desk, rowId, kind: "external_reply", body: "Hallo Kim,\n\nwir schauen uns das an." }));
  assert.equal(reply.kind, "external_reply");
  const out = await flush();
  assert.equal(out.length, 1);
  const m = out[0];
  assert.equal(m.to, "kim@customer.test");
  const number = (await one<{ number: number }>("SELECT number FROM rows WHERE id=?", rowId))!.number;
  assert.equal(m.subject, `[SD-${number}] Drucker kaputt`);
  const token = (await one<{ token: string }>("SELECT token FROM requester_threads WHERE row_id=?", rowId))!.token;
  assert.equal(m.replyTo, `inbox+${token}-sd-${number}@mail.example.test`);
  assert.match(m.messageId!, /^<[0-9a-f-]{36}@example\.test>$/);
  assert.equal(m.inReplyTo, undefined);
  assert.match(m.text, /wir schauen uns das an/);
  assert.doesNotMatch(m.text + m.html, /Vertrag Gold|Intern|Erik|Status|Offen/);
  firstMessageId = m.messageId!;
  assert.ok(await one("SELECT 1 FROM requester_mails WHERE row_id=? AND message_id=? AND direction='out' AND comment_id=?", rowId, firstMessageId, reply.id));
  // The comment: kind, locked; the audit names no address.
  const shown = (await comments(editor, rowId)).find((c) => c.id === reply.id)!;
  assert.equal(shown.kind, "external_reply");
  assert.equal(shown.locked, true);
  const audit = (await one<{ detail: string }>(`SELECT detail FROM audit WHERE action='requester.reply' ORDER BY created_at DESC,${process.env.DATABASE_URL ? "xmin::text::bigint DESC,ctid DESC" : "rowid DESC"} LIMIT 1`))!.detail;
  assert.doesNotMatch(audit, /customer\.test|schauen/);
  // A second reply threads to the first.
  await create(editor, { action: "comment.create", pageId: desk, rowId, kind: "external_reply", body: "Nachtrag" });
  const second = (await flush())[0];
  assert.equal(second.inReplyTo, firstMessageId);
  assert.deepEqual(second.references, [firstMessageId]);
  // The activity says so.
  const kinds = (await rowActivity(editor, desk, rowId)).entries.map((e) => e.kind);
  assert.ok(kinds.includes("reply_sent"));
});

test("replies: rights, mentions, a requester address, header injection and limits", async () => {
  assert.equal((await failure(() => command(reader, { action: "comment.create", pageId: desk, rowId, kind: "external_reply", body: "x" }))).status, 403);
  // Mentions would name people or pages outside.
  const mention = { type: "doc", content: [{ type: "paragraph", content: [{ type: "mention", attrs: { userId: owner.id, label: "Olga Owner" } }] }] };
  assert.match((await failure(() => command(editor, { action: "comment.create", pageId: desk, rowId, kind: "external_reply", body: "@Olga Owner", content: mention }))).message, /keine Personen oder Seiten/);
  // An unknown kind is refused; a page comment can't be a reply.
  await assert.rejects(async () => await command(editor, { action: "comment.create", pageId: desk, rowId, kind: "external_answer", body: "x" }));
  assert.equal((await failure(() => command(editor, { action: "comment.create", pageId: desk, kind: "external_reply", body: "x" }))).status, 400);
  // Without a requester address.
  const bare = await create(editor, { action: "row.create", pageId: desk, cells: { title: "Ohne Adresse" } });
  assert.match((await failure(() => command(editor, { action: "comment.create", pageId: desk, rowId: bare, kind: "external_reply", body: "x" }))).message, /keine E-Mail-Adresse/);
  // A title with a line break can't add a header (lee wrote in before).
  assert.equal((await inbound.receiveInboundMail(deskToken, mail({ from: "lee@customer.test" }))).status, "stored");
  const config = (await requester.replyConfig(desk))!;
  const crlf = await create(editor, { action: "row.create", pageId: desk, cells: { title: "Hi\r\nBcc: evil@x.test", [config.field.id]: "lee@customer.test" } });
  await create(editor, { action: "comment.create", pageId: desk, rowId: crlf, kind: "external_reply", body: "ok" });
  const m = (await flush())[0];
  assert.doesNotMatch(m.subject, /[\r\n]/);
  assert.equal(m.to, "lee@customer.test");
  // Per record and hour.
  for (let i = 0; i < requester.REPLIES_PER_RECORD_HOUR - 1; i++) await create(editor, { action: "comment.create", pageId: desk, rowId: crlf, kind: "external_reply", body: `r${i}` });
  assert.equal((await failure(() => command(editor, { action: "comment.create", pageId: desk, rowId: crlf, kind: "external_reply", body: "too many" }))).status, 429);
  await flush();
  assert.equal(englishMessage(requester.REPLY_MENTIONS), "Replies to requesters can't mention people or pages – they go outside.");
});

test("the answer comes back by its Reply-To: a locked external comment, quoted history stripped and kept, attachments as files", async () => {
  const token = (await one<{ token: string }>("SELECT token FROM requester_threads WHERE row_id=?", rowId))!.token;
  const PDF = Buffer.from("%PDF-1.4\n%%EOF\n");
  const result = await inbound.receiveInboundMail(
    deskToken,
    mail({
      to: [`inbox+${token}-sd-1@mail.example.test`],
      subject: "Re: [SD-1] Drucker kaputt",
      text: "Danke, jetzt geht es!\n\nAm 01.12.2026 um 09:00 schrieb Service <desk@example.test>:\n> Hallo Kim,\n> wir schauen uns das an.",
      attachments: [{ filename: "beleg.pdf", contentType: "application/pdf", data: PDF, contentId: "", inline: false }],
    }),
  );
  assert.equal(result.status, "stored");
  const answer = (await comments(editor, rowId)).find((c) => c.id === z.looseObject({ commentId: z.string() }).parse(result).commentId)!;
  assert.equal(answer.kind, "external_answer");
  assert.equal(answer.author_id, null);
  assert.equal(answer.name, "kim@customer.test");
  assert.equal(answer.external?.from, "kim@customer.test");
  assert.equal(answer.body, "Danke, jetzt geht es!");
  assert.match(answer.external?.original || "", /schrieb Service/);
  assert.equal(answer.locked, true);
  assert.equal(answer.content?.attrs?.attachments?.[0]?.name, "beleg.pdf");
  // Locked: nobody edits or deletes it.
  assert.equal((await failure(() => command(editor, { action: "comment.edit", pageId: desk, commentId: answer.id, version: 1, body: "x" }))).status, 403);
  assert.equal((await failure(() => command(editor, { action: "comment.delete", pageId: desk, commentId: answer.id, version: 1 }))).status, 403);
  // The record's people hear of it; the activity says so.
  assert.ok(await one("SELECT 1 FROM notifications WHERE row_id=? AND kind='comment'", rowId));
  assert.ok((await rowActivity(editor, desk, rowId)).entries.some((e) => e.kind === "reply_received"));
  // The same mail twice: once.
  assert.equal((await inbound.receiveInboundMail(deskToken, mail({ to: [`inbox+${token}-sd-1@mail.example.test`], messageId: "<dup@customer.test>" }))).status, "stored");
  assert.equal((await inbound.receiveInboundMail(deskToken, mail({ to: [`inbox+${token}-sd-1@mail.example.test`], messageId: "<dup@customer.test>" }))).status, "duplicate");
  // A wrong token of the right shape matches nothing: a new record.
  const wrong = await inbound.receiveInboundMail(deskToken, mail({ to: [`inbox+${"a".repeat(32)}-sd-1@mail.example.test`] }));
  assert.equal(wrong.status, "stored");
  assert.notEqual(z.looseObject({ rowId: z.string().optional() }).parse(wrong).rowId, rowId);
});

test("the second match: In-Reply-To or References naming a sent Message-ID; HTML only as text", async () => {
  // The shared IMAP mailbox routes an answer to the record's address too.
  const token = (await one<{ token: string }>("SELECT token FROM requester_threads WHERE row_id=?", rowId))!.token;
  assert.equal(await requester.addressTokenForAnswer({ to: [`inbox+${token}-sd-1@mail.example.test`] }), deskToken);
  assert.equal(await requester.addressTokenForAnswer({ to: ["someone@x.test"], inReplyTo: firstMessageId }), deskToken);
  assert.equal(await requester.addressTokenForAnswer({ to: ["someone@x.test"], inReplyTo: "<nothing@x.test>" }), "");
  const result = await inbound.receiveInboundMail(
    deskToken,
    mail({ text: "", html: "<p>Noch eine <b>Frage</b><script>alert(1)</script></p><blockquote>alt</blockquote>", inReplyTo: "<unknown@x.test>", references: [firstMessageId, "<unknown@x.test>"] }),
  );
  assert.equal(result.status, "stored");
  assert.equal(z.looseObject({ rowId: z.string() }).parse(result).rowId, rowId);
  const answer = (await comments(editor, rowId)).find((c) => c.id === z.looseObject({ commentId: z.string() }).parse(result).commentId)!;
  assert.match(answer.body, /^Noch eine Frage/);
  assert.doesNotMatch(answer.body, /<|alert/);
});

test("an answer from someone else, or with a failed sender check, waits in the review list; approve files it, reject drops it", async () => {
  const token = (await one<{ token: string }>("SELECT token FROM requester_threads WHERE row_id=?", rowId))!.token;
  const before = (await comments(editor, rowId)).length;
  const other = await inbound.receiveInboundMail(deskToken, mail({ from: "boss@partner.test", to: [`inbox+${token}-x@mail.example.test`], text: "Ich mische mich ein" }));
  assert.deepEqual(other, { status: "review", reason: "requester" });
  const forged = await inbound.receiveInboundMail(deskToken, mail({ to: [`inbox+${token}-x@mail.example.test`], auth: "fail" }), Date.now(), "imap");
  assert.deepEqual(forged, { status: "review", reason: "auth" });
  assert.equal((await comments(editor, rowId)).length, before);
  const listed = (await inbound.listInboundAddresses(owner, wid)).addresses.find((a) => a.id === deskAddress)!.review;
  assert.equal(listed.length, 2);
  assert.ok(listed.every((r) => r.kind === "answer"));
  const boss = listed.find((r) => r.sender === "boss@partner.test")!;
  // Owners only.
  assert.equal((await failure(() => command(editor, { action: "inbound.review", workspaceId: wid, id: deskAddress, review: boss.id, decision: "approve" }))).status, 403);
  const approved = z.looseObject({ status: z.string(), commentId: z.string() }).parse(await command(owner, { action: "inbound.review", workspaceId: wid, id: deskAddress, review: boss.id, decision: "approve" }));
  assert.equal(approved.status, "stored");
  const shown = (await comments(editor, rowId)).find((c) => c.id === approved.commentId)!;
  assert.equal(shown.external?.from, "boss@partner.test");
  const rest = listed.find((r) => r.id !== boss.id)!;
  assert.deepEqual(await command(owner, { action: "inbound.review", workspaceId: wid, id: deskAddress, review: rest.id, decision: "reject" }), { ok: true, status: "rejected" });
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM inbound_review WHERE address_id=?", deskAddress))!.n), 0);
  assert.equal((await comments(editor, rowId)).length, before + 1);
});

test("everyone: listed senders pass, others need a passing sender check (else review) and have their own limits", async () => {
  const { id: openId } = await save({ pageId: desk, label: "Offen", senders: ["*", "vip@partner.test"] });
  const open = await tokenOf(openId);
  // Over HTTP without a signing key the provider's verdict counts for nothing.
  assert.deepEqual(await inbound.receiveInboundMail(open, mail({ from: "new@anywhere.test", auth: "pass" })), { status: "review", reason: "auth" });
  // From the own mailbox (IMAP) with a passing check: filed.
  assert.equal((await inbound.receiveInboundMail(open, mail({ from: "new@anywhere.test", auth: "pass" }), Date.now(), "imap")).status, "stored");
  assert.deepEqual(await inbound.receiveInboundMail(open, mail({ from: "new@anywhere.test", auth: "unknown" }), Date.now(), "imap"), { status: "review", reason: "auth" });
  assert.deepEqual(await inbound.receiveInboundMail(open, mail({ from: "new@anywhere.test", auth: "fail" }), Date.now(), "imap"), { status: "review", reason: "auth" });
  // Listed: no review.
  assert.equal((await inbound.receiveInboundMail(open, mail({ from: "vip@partner.test" }))).status, "stored");
  // Per sender and hour (by hash: the address is not stored).
  const now = Date.now();
  for (let i = 0; i < requester.SENDER_MAILS_PER_HOUR; i++) await inbound.receiveInboundMail(open, mail({ from: "flood@spam.test" }), now);
  assert.deepEqual(await inbound.receiveInboundMail(open, mail({ from: "flood@spam.test" }), now), { status: "rejected", reason: "rate" });
  assert.equal((await all("SELECT 1 FROM inbound_sender_hits WHERE sender LIKE '%spam%'")).length, 0);
  // A held new mail approved becomes a record.
  const held = (await inbound.listInboundAddresses(owner, wid)).addresses.find((a) => a.id === openId)!.review.find((r) => r.sender === "new@anywhere.test")!;
  assert.equal(held.kind, "new");
  const approved = z.looseObject({ status: z.string(), rowId: z.string() }).parse(await command(owner, { action: "inbound.review", workspaceId: wid, id: openId, review: held.id, decision: "approve" }));
  assert.equal(approved.status, "stored");
  assert.ok(await one("SELECT 1 FROM rows WHERE id=? AND page_id=?", approved.rowId, desk));
  // The list is purged after INBOUND_REVIEW_DAYS.
  assert.ok(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM inbound_review"))!.n) > 0);
  await requester.pruneInboundReview(Date.now() + (requester.INBOUND_REVIEW_DAYS + 1) * 86_400_000);
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM inbound_review"))!.n), 0);
  await command(owner, { action: "inbound.delete", workspaceId: wid, id: openId });
});

test("stripping quoted history: common separators in several languages, a closing quote block, signatures", () => {
  assert.deepEqual(requester.stripQuoted("Danke!\n\nOn Mon, Dec 1, 2026 at 9:00 AM Service <a@b.test> wrote:\n> old"), { reply: "Danke!", quoted: true });
  assert.deepEqual(requester.stripQuoted("Merci\n\nLe lun. 1 déc. 2026 à 09:00, Service <a@b.test> a écrit :\n> old"), { reply: "Merci", quoted: true });
  assert.deepEqual(requester.stripQuoted("Ok\n\n-----Original Message-----\nFrom: x\nSent: y"), { reply: "Ok", quoted: true });
  assert.deepEqual(requester.stripQuoted("Ok\n\nVon: Service <a@b.test>\nGesendet: Montag\nAn: x"), { reply: "Ok", quoted: true });
  assert.deepEqual(requester.stripQuoted("Ja\n\n> Frage?\n> Noch was"), { reply: "Ja", quoted: true });
  assert.deepEqual(requester.stripQuoted("Gruß\n-- \nKim, Firma"), { reply: "Gruß", quoted: true });
  // Interleaved quotes stay; a "From:" line without Outlook's next line stays.
  assert.deepEqual(requester.stripQuoted("> Frage 1\nAntwort 1\n> Frage 2\nAntwort 2"), { reply: "> Frage 1\nAntwort 1\n> Frage 2\nAntwort 2", quoted: false });
  assert.deepEqual(requester.stripQuoted("From: the start, it failed"), { reply: "From: the start, it failed", quoted: false });
  // Only quotes: everything stays.
  assert.deepEqual(requester.stripQuoted("> nur Zitat"), { reply: "> nur Zitat", quoted: false });
});

test("known addresses: a sender of the address counts for its other records; a form sender counts; a typed-in address is refused", async () => {
  const config = (await requester.replyConfig(desk))!;
  await flush();
  // Kim wrote in (another record): a record with Kim typed in can answer her.
  const typed = await create(owner, { action: "row.create", pageId: desk, cells: { title: "Am Telefon", [config.field.id]: "Kim@customer.test" } });
  await create(owner, { action: "comment.create", pageId: desk, rowId: typed, kind: "external_reply", body: "Rückruf" });
  assert.deepEqual((await flush()).map((m) => m.to), ["kim@customer.test"]);
  // Nobody ever saw this one write in: refused, the box says why.
  const stranger = await create(owner, { action: "row.create", pageId: desk, cells: { title: "Fremd", [config.field.id]: "mallory@evil.test" } });
  const status = await requester.requesterStatus(owner, desk, stranger);
  assert.deepEqual([status.requesters, status.recipients], [["mallory@evil.test"], []]);
  const refused = await failure(() => command(owner, { action: "comment.create", pageId: desk, rowId: stranger, kind: "external_reply", body: "Hallo" }));
  assert.equal(refused.status, 403);
  assert.equal(refused.message, requester.REPLY_UNKNOWN);
  assert.match(englishMessage(requester.REPLY_UNKNOWN), /hasn't written to the inbound address yet/);
  assert.equal((await all("SELECT 1 FROM comments WHERE row_id=?", stranger)).length, 0);
  assert.equal((await flush()).length, 0);
  // Several addresses: only the known one gets it; none known: refused.
  const both = await create(owner, { action: "row.create", pageId: desk, cells: { title: "Zwei", [config.field.id]: "kim@customer.test, mallory@evil.test" } });
  assert.deepEqual((await requester.requesterStatus(owner, desk, both)).recipients, ["kim@customer.test"]);
  await create(owner, { action: "comment.create", pageId: desk, rowId: both, kind: "external_reply", body: "Nur an Kim" });
  assert.deepEqual((await flush()).map((m) => m.to), ["kim@customer.test"]);
  // A form of the database: the address given there is known for that record.
  const { saveFormSubmission } = await import("../modules/forms/forms");
  const sentForm = await saveFormSubmission(desk, null, { title: "Über das Formular", [config.field.id]: "fay@form.test" }, false, { confirm: false });
  assert.deepEqual((await requester.requesterStatus(owner, desk, sentForm.id)).recipients, ["fay@form.test"]);
  assert.ok(await one("SELECT 1 FROM requester_threads WHERE row_id=?", sentForm.id));
  await create(owner, { action: "comment.create", pageId: desk, rowId: sentForm.id, kind: "external_reply", body: "Danke" });
  assert.deepEqual((await flush()).map((m) => m.to), ["fay@form.test"]);
  // …but not for another record of the database.
  const elsewhere = await create(owner, { action: "row.create", pageId: desk, cells: { title: "Getippt", [config.field.id]: "fay@form.test" } });
  assert.deepEqual((await requester.requesterStatus(owner, desk, elsewhere)).recipients, []);
});

test("the owners' exception: newly entered addresses get replies, the first one to each is audited once, without address or text", async () => {
  const config = (await requester.replyConfig(desk))!;
  const auditCount = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM audit WHERE action='requester.reply.unknown'"))!.n);
  // Owners only; off by default.
  assert.equal((await inbound.listInboundAddresses(owner, wid)).addresses.find((a) => a.id === deskAddress)!.repliesUnknown, false);
  assert.equal((await failure(() => save({ id: deskAddress, pageId: desk, label: "Support", senders: ["@customer.test", "boss@partner.test"], replies: true, repliesUnknown: true }, editor))).status, 403);
  await save({ id: deskAddress, pageId: desk, label: "Support", senders: ["@customer.test", "boss@partner.test"], replies: true, repliesUnknown: true });
  assert.equal((await inbound.listInboundAddresses(owner, wid)).addresses.find((a) => a.id === deskAddress)!.repliesUnknown, true);
  // Saving without the field keeps it.
  await save({ id: deskAddress, pageId: desk, label: "Support", senders: ["@customer.test", "boss@partner.test"] });
  assert.equal((await inbound.listInboundAddresses(owner, wid)).addresses.find((a) => a.id === deskAddress)!.repliesUnknown, true);
  await flush();
  const before = await auditCount();
  const typed = await create(owner, { action: "row.create", pageId: desk, cells: { title: "Neu eingetragen", [config.field.id]: "new@else.test, kim@customer.test" } });
  assert.deepEqual((await requester.requesterStatus(owner, desk, typed)).recipients, ["new@else.test", "kim@customer.test"]);
  await create(owner, { action: "comment.create", pageId: desk, rowId: typed, kind: "external_reply", body: "Erste Antwort" });
  assert.deepEqual((await flush()).map((m) => m.to).sort(), ["kim@customer.test", "new@else.test"]);
  assert.equal(await auditCount(), before + 1);
  const details = await all<{ detail: string }>("SELECT detail FROM audit WHERE action='requester.reply.unknown'");
  assert.doesNotMatch(JSON.stringify(details), /else\.test|customer\.test|Erste Antwort/);
  await create(owner, { action: "comment.create", pageId: desk, rowId: typed, kind: "external_reply", body: "Zweite Antwort" });
  assert.equal((await flush()).length, 2);
  assert.equal(await auditCount(), before + 1);
  // Off again: who already got a reply stays reachable; a new one does not.
  await save({ id: deskAddress, pageId: desk, label: "Support", senders: ["@customer.test", "boss@partner.test"], replies: true, repliesUnknown: false });
  assert.deepEqual((await requester.requesterStatus(owner, desk, typed)).recipients, ["new@else.test", "kim@customer.test"]);
  const other = await create(owner, { action: "row.create", pageId: desk, cells: { title: "Noch einer", [config.field.id]: "new@else.test" } });
  assert.equal((await failure(() => command(owner, { action: "comment.create", pageId: desk, rowId: other, kind: "external_reply", body: "x" }))).status, 403);
  await flush();
});

test("threads replied to before known addresses existed keep working, with the addresses of then", async () => {
  const config = (await requester.replyConfig(desk))!;
  const old = await create(owner, { action: "row.create", pageId: desk, cells: { title: "Alter Faden", [config.field.id]: "old@else.test" } });
  assert.deepEqual((await requester.requesterStatus(owner, desk, old)).recipients, []);
  // A reply sent before: no recipients noted.
  await run("INSERT INTO requester_mails(row_id,message_id,comment_id,direction,user_id,at) VALUES(?,?,NULL,'out',?,?)", old, "<old-1@example.test>", owner.id, Date.now() - 60_000);
  assert.deepEqual((await requester.requesterStatus(owner, desk, old)).recipients, ["old@else.test"]);
  // An address added since is not one of them.
  const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", old))!.version;
  await command(owner, { action: "row.update", pageId: desk, rowId: old, version, cells: { [config.field.id]: "old@else.test, added@else.test" } });
  assert.deepEqual((await requester.requesterStatus(owner, desk, old)).recipients, ["old@else.test"]);
  await create(owner, { action: "comment.create", pageId: desk, rowId: old, kind: "external_reply", body: "Weiter im Faden" });
  const out = await flush();
  assert.deepEqual(out.map((m) => m.to), ["old@else.test"]);
  assert.equal(out[0].inReplyTo, "<old-1@example.test>");
  assert.equal(Number((await one<{ recipients: number }>("SELECT recipients FROM requester_mails WHERE row_id=? AND recipients IS NOT NULL", old))!.recipients), 1);
});

test("retention: N days after the record is solved its requester address, reply token and sender marks are cleared", async () => {
  const config = (await requester.replyConfig(desk))!;
  // Off by default: nothing happens.
  await requester.clearSolvedRequesters();
  const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", rowId))!.version;
  await command(editor, { action: "row.update", pageId: desk, rowId, version, cells: { status: "Erledigt" } });
  await requester.clearSolvedRequesters();
  assert.ok((await one<{ token: string | null }>("SELECT token FROM requester_threads WHERE row_id=?", rowId))!.token);
  await command(editor, { action: "database.settings", pageId: desk, settings: { requesterRetentionDays: 30 } });
  const start = Date.now();
  // The first round notes when it was solved; the next ones count from there.
  await requester.clearSolvedRequesters(start);
  await requester.clearSolvedRequesters(start + 29 * 86_400_000);
  assert.ok((await one<{ token: string | null }>("SELECT token FROM requester_threads WHERE row_id=?", rowId))!.token);
  assert.equal(await requester.clearSolvedRequesters(start + 31 * 86_400_000), 1);
  const row = (await one<{ cells: string }>("SELECT cells FROM rows WHERE id=?", rowId))!;
  assert.equal(JSON.parse(row.cells)[config.field.id], undefined);
  assert.equal((await one<{ token: string | null }>("SELECT token FROM requester_threads WHERE row_id=?", rowId))!.token, null);
  assert.equal((await all("SELECT 1 FROM requester_mails WHERE row_id=?", rowId)).length, 0);
  assert.equal((await all("SELECT 1 FROM requester_known WHERE row_id=?", rowId)).length, 0);
  const answers = (await comments(editor, rowId)).filter((c) => c.kind === "external_answer");
  assert.ok(answers.length > 0);
  assert.ok(answers.every((c) => c.external?.from === null && !c.external.original));
  // The comments themselves (mails sent) stay.
  assert.ok((await comments(editor, rowId)).some((c) => c.kind === "external_reply"));
  // No reply without an address now.
  assert.match((await failure(() => command(editor, { action: "comment.create", pageId: desk, rowId, kind: "external_reply", body: "x" }))).message, /keine E-Mail-Adresse/);
});

test("replies off: no toggle, no reply; an owner can still remove a locked reply", async () => {
  const reply = (await all<{ id: string }>("SELECT id FROM comments WHERE kind='external_reply' LIMIT 1"))[0].id;
  assert.equal((await failure(() => command(editor, { action: "comment.remove", pageId: desk, commentId: reply }))).status, 403);
  assert.deepEqual(await command(owner, { action: "comment.remove", pageId: desk, commentId: reply }), { ok: true });
  await save({ id: deskAddress, pageId: desk, label: "Support", senders: ["@customer.test"], replies: false });
  const row2 = await create(editor, { action: "row.create", pageId: desk, cells: { title: "Neu" } });
  assert.equal((await requester.requesterStatus(editor, desk, row2)).enabled, false);
  assert.match((await failure(() => command(editor, { action: "comment.create", pageId: desk, rowId: row2, kind: "external_reply", body: "x" }))).message, /nicht eingeschaltet/);
});
