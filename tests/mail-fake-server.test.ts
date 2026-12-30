// The fake IMAP/SMTP server of the mail client's browser spec and gallery
// (tests/helpers/fake-mail-server.ts) against the browser engine (lib/mail)
// in Node: TLS 1.3 with the throwaway CA, what the client asks (LIST,
// STATUS, SELECT, UID SEARCH/FETCH with BODYSTRUCTURE and partial bodies,
// STORE, MOVE, APPEND, IDLE with new mail) and SMTP sending – so a failing
// browser spec points at the interface, not at the fake.
import { copiedTo } from "../lib/mail-app/moved";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { connectLocal, hasOpenssl } from "./helpers/mail-net";
import { FakeMailServer, sampleMessages } from "./helpers/fake-mail-server";
import { setTestRootsForTesting, startTlsClient } from "../lib/mail/tls";
import { ImapClient } from "../lib/mail/imap";
import { SmtpClient } from "../lib/mail/smtp";
import { buildMessage, parseMessage } from "../lib/mail/mime";
import { orderFolders, toCachedEnvelope } from "../lib/mail-app/inbox";

(process.env as Record<string, string>).NODE_ENV = "test";
const HOST = "mail.flowplan.test";
const server = hasOpenssl ? await FakeMailServer.start({ host: HOST, user: "anna@flowplan.test", password: "geheim-123" }) : null;
after(() => server?.close());

test("IMAP: folders, counts, list data, bodies, flags, moving, appending and IDLE", { skip: !server }, async () => {
  const fake = server!;
  const now = new Date("2026-12-01T10:00:00Z");
  for (const m of sampleMessages({ to: "anna@flowplan.test", lang: "en", now })) fake.deliver(m.path, m.raw, m.flags, m.date);
  setTestRootsForTesting(fake.caPem);
  const imap = await ImapClient.connect(await startTlsClient(await connectLocal(fake.imapPort), HOST));
  await assert.rejects(() => imap.login("anna@flowplan.test", "falsch"), (e: Error & { authFailed?: boolean }) => !!e.authFailed);
  const imap2 = await ImapClient.connect(await startTlsClient(await connectLocal(fake.imapPort), HOST));
  await imap2.login("anna@flowplan.test", "geheim-123");
  const folders = orderFolders(await imap2.list());
  assert.deepEqual(folders.map((f) => f.use), ["inbox", "drafts", "sent", "archive", "junk", "trash"]);
  assert.deepEqual(await imap2.status("INBOX"), { messages: 4, unseen: 3, uidNext: 5, uidValidity: 1000 });
  const status = await imap2.select("INBOX");
  assert.equal(status.exists, 4);
  assert.deepEqual(await imap2.search({ all: true }), [1, 2, 3, 4]);
  assert.deepEqual(await imap2.search({ seen: false }), [2, 3, 4]);
  assert.deepEqual(await imap2.search({ text: "retro" }), [4]);
  const fetched = await imap2.fetchEnvelopes("1:4", { bodyStructure: true });
  const envelopes = fetched.map((m) => toCachedEnvelope(m)!);
  assert.equal(envelopes[1].subject, "Re: Website relaunch proposal");
  assert.equal(envelopes[1].inReplyTo, "<offer-1@fake.test>");
  assert.equal(envelopes[1].hasAttachments, true);
  assert.equal(envelopes[0].from[0].name, "Lena Hoffmann");
  const partial = await imap2.fetch("4", ["BODY.PEEK[1]<0.20>"]);
  assert.equal(new TextDecoder().decode(Object.values(partial[0].bodies)[0]), "Could you send round");
  const parsed = await parseMessage((await imap2.fetchBody(3))!);
  assert.match(parsed.html ?? "", /tracker\.newsletter\.test/);
  assert.equal((await imap2.fetch("3", ["FLAGS"]))[0].flags!.includes("\\Seen"), false, "BODY.PEEK keeps it unread");
  await imap2.store("3", "+", ["\\Seen"], { silent: true });
  assert.deepEqual(await imap2.search({ seen: false }), [2, 4]);
  // Where it is now, for "Rückgängig".
  assert.deepEqual(copiedTo(await imap2.move("4", "Archive")), { uids: [fake.mailboxes.get("Archive")!.messages.at(-1)!.uid], uidValidity: fake.mailboxes.get("Archive")!.uidValidity });
  assert.deepEqual(await imap2.search({ all: true }), [1, 2, 3]);
  const appended = await imap2.append("Drafts", buildMessage({ from: { address: "anna@flowplan.test" }, to: [{ address: "x@y.test" }], subject: "Entwurf", text: "…" }).raw, { flags: ["\\Draft", "\\Seen"] });
  assert.deepEqual(appended, { uidValidity: 1001, uid: 1 });
  // IDLE ends with new mail.
  const idle = imap2.idle({ returnOnUpdate: true, timeoutMs: 5000 });
  await new Promise((r) => setTimeout(r, 100));
  fake.deliver("INBOX", "From: a@b.test\nSubject: Neu\nMessage-ID: <n@x>\n\nHallo\n");
  await idle;
  assert.deepEqual(await imap2.search({ all: true }), [1, 2, 3, 5]);
  await imap2.logout();
  imap.close();
});

test("SMTP on 465: sign-in and sending", { skip: !server }, async () => {
  const fake = server!;
  setTestRootsForTesting(fake.caPem);
  const smtp = await SmtpClient.connect(await startTlsClient(await connectLocal(fake.smtpPort), HOST), { host: HOST, secure: true });
  await smtp.login("anna@flowplan.test", "geheim-123");
  const built = buildMessage({ from: { name: "Anna", address: "anna@flowplan.test" }, to: [{ address: "lena@partner.test" }], subject: "Grüße", text: "Hallo Lena" });
  const result = await smtp.send(built.envelope.from, built.envelope.to, built.raw);
  assert.deepEqual(result.accepted, ["lena@partner.test"]);
  await smtp.quit();
  assert.equal(fake.sent.length, 1);
  assert.match(fake.sent[0].data, /Hallo Lena/);
  assert.deepEqual(fake.sent[0].to, ["lena@partner.test"]);
});
