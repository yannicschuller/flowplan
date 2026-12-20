// Mail formats of the browser mail client (modules/mail/mime.ts): messages it
// builds parse back with postal-mime (UTF-8 headers, HTML alternative,
// attachments, inline images, threading headers), header injection is
// impossible, replies and forwards, and grouping into threads.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildMessage,
  encodeWords,
  forwardAttachments,
  formatAddress,
  groupThreads,
  normalizeSubject,
  parseMessage,
  quotedPrintable,
  quoteText,
  replyRecipients,
  replySubject,
  replyThreading,
} from "../modules/mail/mime";

const dec = new TextDecoder();

test("encoded words and addresses", () => {
  assert.equal(encodeWords("Hello"), "Hello");
  const encoded = encodeWords("Grüße aus Köln – ".repeat(5));
  for (const word of encoded.split(" ")) {
    assert.match(word, /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    assert.ok(word.length <= 75);
  }
  assert.equal(formatAddress({ name: "Max Muster", address: "max@example.org" }), "Max Muster <max@example.org>");
  assert.equal(formatAddress({ name: 'Muster, "Max"', address: "max@example.org" }), '"Muster, \\"Max\\"" <max@example.org>');
  assert.equal(formatAddress({ name: "Jürgen", address: "j@example.org" }), "=?UTF-8?B?SsO8cmdlbg==?= <j@example.org>");
  assert.equal(formatAddress({ address: "plain@example.org" }), "plain@example.org");
});

test("quoted-printable keeps lines short and escapes what it must", () => {
  const qp = quotedPrintable(`${"x".repeat(100)}\nä = b \ntrailing `);
  for (const line of qp.split("\r\n")) assert.ok(line.length <= 76, line);
  assert.match(qp, /=C3=A4 =3D b=20\r\ntrailing=20$/);
});

test("a built message parses back with every part", async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 0, 255]);
  const pdf = new Uint8Array(5000).map((_, i) => i % 251);
  const built = buildMessage({
    from: { name: "Jürgen Müller", address: "juergen@example.org" },
    to: [{ name: "Anna", address: "anna@example.com" }, { address: "bob@example.com" }],
    cc: [{ name: "Cé", address: "ce@example.com" }],
    bcc: [{ address: "secret@example.com" }],
    subject: "Überraschung 🎉 – Planung für nächste Woche",
    text: "Hallo Anna,\n.\nanbei die Pläne.\n",
    html: '<p>Hallo <b>Anna</b>,</p><img src="cid:logo@fp">',
    attachments: [
      { filename: "Plan für Q3.pdf", contentType: "application/pdf", content: pdf },
      { filename: "logo.png", contentType: "image/png", content: png, contentId: "logo@fp", inline: true },
    ],
    inReplyTo: "<orig@example.com>",
    references: ["<root@example.com>", "<orig@example.com>"],
    date: new Date(Date.UTC(2026, 6, 17, 9, 0, 0)),
  });
  const raw = dec.decode(built.raw);
  assert.ok(built.raw.every((b) => b < 0x80), "7-bit clean");
  assert.ok(!/^bcc:/im.test(raw), "Bcc is not in the headers");
  assert.deepEqual(built.envelope, { from: "juergen@example.org", to: ["anna@example.com", "bob@example.com", "ce@example.com", "secret@example.com"] });
  assert.match(built.messageId, /^<[0-9a-f]{32}@example\.org>$/);
  for (const line of raw.split("\r\n")) assert.ok(line.length <= 998);

  const parsed = await parseMessage(built.raw);
  assert.equal(parsed.subject, "Überraschung 🎉 – Planung für nächste Woche");
  assert.deepEqual(parsed.from, { name: "Jürgen Müller", address: "juergen@example.org" });
  assert.deepEqual(parsed.to.map((a) => a.address), ["anna@example.com", "bob@example.com"]);
  assert.equal(parsed.cc[0].name, "Cé");
  assert.equal(parsed.messageId, built.messageId);
  assert.equal(parsed.inReplyTo, "<orig@example.com>");
  assert.deepEqual(parsed.references, ["<root@example.com>", "<orig@example.com>"]);
  assert.equal(parsed.date?.toISOString(), "2026-07-17T09:00:00.000Z");
  assert.equal(parsed.text?.replace(/\r\n/g, "\n"), "Hallo Anna,\n.\nanbei die Pläne.\n");
  assert.match(parsed.html ?? "", /<b>Anna<\/b>/);
  const pdfPart = parsed.attachments.find((a) => a.mimeType === "application/pdf");
  assert.equal(pdfPart?.filename, "Plan für Q3.pdf");
  assert.deepEqual(pdfPart?.content, pdf);
  const logo = parsed.attachments.find((a) => a.contentId === "logo@fp");
  assert.deepEqual(logo?.content, png);
  assert.equal(logo?.related, true);
  assert.match(raw, /Content-Type: multipart\/mixed/);
  assert.match(raw, /Content-Type: multipart\/related/);
  assert.match(raw, /Content-Type: multipart\/alternative/);
});

test("line breaks in headers cannot add headers", async () => {
  const built = buildMessage({
    from: { name: "Evil\r\nBcc: victim@example.com", address: "evil@example.org" },
    to: [{ address: "a@example.com\r\nX-Injected: 1" }],
    subject: "Hi\r\nBcc: victim@example.com",
    text: "x",
  });
  const raw = dec.decode(built.raw);
  const headerBlock = raw.slice(0, raw.indexOf("\r\n\r\n"));
  assert.ok(!/^bcc:/im.test(headerBlock));
  assert.ok(!/^x-injected:/im.test(headerBlock));
});

test("text-only message is a single text/plain part", async () => {
  const built = buildMessage({ from: { address: "a@b.cd" }, to: [{ address: "c@d.ef" }], subject: "Plain", text: "Just text" });
  const raw = dec.decode(built.raw);
  assert.match(raw, /Content-Type: text\/plain; charset=utf-8/);
  assert.ok(!/multipart/.test(raw));
  assert.equal((await parseMessage(built.raw)).text?.trim(), "Just text");
});

test("replies: subject, threading headers, recipients, quoting", async () => {
  assert.equal(replySubject("Hallo"), "Re: Hallo");
  assert.equal(replySubject("AW: Hallo"), "AW: Hallo");
  assert.equal(normalizeSubject("Re: AW: Fwd: WG: [3] Hallo"), "Hallo");
  assert.equal(normalizeSubject("[team] Re: Plan"), "[team] Re: Plan");

  const original = await parseMessage(
    "From: Anna <anna@example.com>\r\nReply-To: list@example.com\r\nTo: me@example.org, bob@example.com\r\nCc: Carl <carl@example.com>, me@example.org\r\n" +
      "Subject: Plan\r\nMessage-ID: <m2@example.com>\r\nReferences: <m0@example.com> <m1@example.com>\r\nIn-Reply-To: <m1@example.com>\r\n\r\nline one\r\n> earlier\r\n",
  );
  assert.deepEqual(replyThreading(original), { inReplyTo: "<m2@example.com>", references: ["<m0@example.com>", "<m1@example.com>", "<m2@example.com>"] });
  assert.deepEqual(replyRecipients(original, ["ME@example.org"], false), { to: [{ name: "", address: "list@example.com" }], cc: [] });
  const all = replyRecipients(original, ["me@example.org"], true);
  assert.deepEqual(all.to.map((a) => a.address), ["list@example.com", "bob@example.com"]);
  assert.deepEqual(all.cc.map((a) => a.address), ["carl@example.com"]);
  assert.equal(quoteText(original.text!, "Am 1. Juli schrieb Anna:"), "\n\nAm 1. Juli schrieb Anna:\n> line one\n>> earlier\n");
});

test("a forward carries the attachments along", async () => {
  const original = await parseMessage(
    buildMessage({
      from: { address: "a@b.cd" },
      to: [{ address: "c@d.ef" }],
      subject: "Files",
      text: "see attached",
      attachments: [{ filename: "a.txt", contentType: "text/plain", content: new TextEncoder().encode("A") }],
    }).raw,
  );
  const attachments = forwardAttachments(original);
  assert.equal(attachments.length, 1);
  assert.equal(attachments[0].filename, "a.txt");
  assert.equal(dec.decode(attachments[0].content), "A");
});

test("threads: by References and In-Reply-To, replies by subject when unlinked", () => {
  const messages = [
    { id: "1", messageId: "<a@x>", subject: "Plan", date: 1000 },
    { id: "2", messageId: "<b@x>", inReplyTo: "<a@x>", subject: "Re: Plan", date: 2000 },
    { id: "3", messageId: "<c@x>", references: "<a@x> <b@x>", subject: "Re: Plan", date: 3000 },
    { id: "4", messageId: "<d@x>", subject: "Re: Plan", date: 4000 }, // no headers: joins by subject
    { id: "5", messageId: "<e@x>", subject: "Plan", date: 5000 }, // a new "Plan" without Re: stays apart
    { id: "6", messageId: "<f@x>", references: ["<missing@x>"], subject: "Other", date: 1500 },
    { id: "7", messageId: "<g@x>", references: ["<missing@x>"], subject: "Re: Other", date: 2500 }, // shares an unseen parent
  ];
  const threads = groupThreads(messages);
  assert.deepEqual(
    threads.map((t) => t.messages.map((m) => m.id)),
    [["5"], ["1", "2", "3", "4"], ["6", "7"]],
  );
  assert.equal(threads[1].subject, "Plan");
  assert.equal(threads[1].latest, 4000);
});
