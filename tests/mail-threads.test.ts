// Conversations and the editor's helpers of the mail client
// (docs/specs/mail.md "Conversations", "Writing"): threads by Message-ID,
// In-Reply-To, References, the server's UID THREAD and the subject within a
// time window; quoted text folded in plain text and HTML; the signature
// above or below the quote and as HTML; text snippets after "/"; addresses
// from a contacts database; the vault keeping snippets and settings.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { Window } from "happy-dom";
import { buildThreads, idsOf, serverThreadIds, THREAD_WINDOW_MS } from "../lib/mail-app/threads";
import { threadRows, toCachedEnvelope, type ListedEnvelope } from "../lib/mail-app/inbox";
import { htmlWithoutQuote, splitQuote } from "../lib/mail-app/quotes";
import { composeBody, contactsFromRecords, htmlToText, htmlWithSignature, insertText, matchSnippets, ownText, signatureBlock, slashQuery, textToHtml, withOwnText } from "../lib/mail-app/compose";
import { normalizeAccount, normalizeContents } from "../lib/mail-app/accounts";
import { suggestAddresses } from "../lib/mail-app/addresses";

const win = new Window();
after(() => win.close());
const parse = (html: string) => new win.DOMParser().parseFromString(html, "text/html") as unknown as Document;

const DAY = 86_400_000;
let uid = 0;
const mail = (over: Partial<ListedEnvelope>): ListedEnvelope => ({
  uid: ++uid,
  subject: "Retro",
  from: [{ name: "Anna", address: "anna@x.de" }],
  to: [],
  date: 0,
  flags: [],
  account: "a",
  folder: "INBOX",
  ...over,
});

test("threads: In-Reply-To and References join, a reply to a parent outside the list too", () => {
  const a = mail({ messageId: "<1@x>", subject: "Plan", date: 1 * DAY });
  const b = mail({ messageId: "<2@x>", inReplyTo: "<1@x>", subject: "Re: Plan", date: 2 * DAY });
  const c = mail({ messageId: "<3@x>", references: ["<1@x>", "<2@x>"], subject: "AW: Plan", date: 3 * DAY });
  // Both answer <9@x>, which is not in the list.
  const d = mail({ messageId: "<4@x>", inReplyTo: "<9@x>", subject: "Other", date: 4 * DAY });
  const e = mail({ messageId: "<5@x>", references: ["<9@x>"], subject: "Other", date: 5 * DAY });
  const threads = buildThreads([c, e, a, d, b]);
  assert.deepEqual(
    threads.map((t) => t.map((m) => m.uid)),
    [
      [d.uid, e.uid],
      [a.uid, b.uid, c.uid],
    ],
  );
});

test("threads: Message-IDs compare without case; idsOf reads header values", () => {
  assert.deepEqual(idsOf("<A@X> <b@y>"), ["<a@x>", "<b@y>"]);
  const a = mail({ messageId: "<Abc@X>", date: 1 });
  const b = mail({ inReplyTo: "<abc@x>", subject: "Something else", date: 2 });
  assert.equal(buildThreads([a, b]).length, 1);
});

test("threads: a reply without headers joins by subject only within the window, a new mail never", () => {
  const a = mail({ messageId: "<a@x>", subject: "Angebot", date: 10 * DAY });
  const b = mail({ messageId: "<b@x>", subject: "Re: Angebot", date: 12 * DAY });
  const late = mail({ messageId: "<c@x>", subject: "AW: Angebot", date: 12 * DAY + THREAD_WINDOW_MS + 1 });
  const same = mail({ messageId: "<d@x>", subject: "Angebot", date: 13 * DAY });
  const threads = buildThreads([a, b, late, same]);
  const of = (m: ListedEnvelope) => threads.findIndex((t) => t.includes(m));
  assert.equal(of(a), of(b));
  assert.notEqual(of(late), of(a), "too late for the subject");
  assert.notEqual(of(same), of(a), "a mail without Re: starts its own conversation");
  // The window counts from the conversation's last mail.
  const chain = [0, 10, 20, 30].map((d, i) => mail({ messageId: `<k${i}@x>`, subject: i ? "Re: Lauf" : "Lauf", date: d * DAY }));
  assert.equal(buildThreads(chain).length, 1);
});

test("threads: the server's UID THREAD groups mails without headers or subject", () => {
  const groups = serverThreadIds([[3], [4, 7, 9]]);
  assert.equal(groups.get(3), undefined, "a group of one is no conversation");
  assert.equal(groups.get(9), 4);
  const rows = threadRows([mail({ uid: 4, subject: "x", thread: 4, date: 1 }), mail({ uid: 7, subject: "y", thread: 4, date: 3 }), mail({ uid: 8, subject: "z", date: 2 })]);
  assert.deepEqual(
    rows.map((r) => r.messages.map((m) => m.uid)),
    [[4, 7], [8]],
  );
});

test("threadRows: per account, count, unread and the senders in order", () => {
  const rows = threadRows([
    mail({ uid: 1, messageId: "<m1@x>", date: 1, flags: ["\\Seen"] }),
    mail({ uid: 2, inReplyTo: "<m1@x>", date: 2, from: [{ name: "Ben", address: "ben@x.de" }] }),
    mail({ uid: 3, inReplyTo: "<m1@x>", date: 3, account: "b" }),
  ]);
  assert.equal(rows.length, 2);
  const row = rows.find((r) => r.messages.length === 2)!;
  assert.equal(row.unread, 1);
  assert.deepEqual(row.senders, ["Anna", "Ben"]);
  assert.equal(row.latest.uid, 2);
  assert.equal(threadRows(rows.flatMap((r) => r.messages), { threads: false }).length, 3, "off: one row per mail");
});

test("toCachedEnvelope keeps the References header fetched with the envelope", () => {
  const header = new TextEncoder().encode("References: <a@x>\r\n <b@x>\r\n\r\n");
  const envelope = toCachedEnvelope({
    seq: 1,
    uid: 5,
    envelope: { date: "Mon, 1 Dec 2025 10:00:00 +0000", subject: "Re: x", from: [], sender: [], replyTo: [], to: [], cc: [], bcc: [], inReplyTo: "<b@x>", messageId: "<c@x>" },
    bodies: { "HEADER.FIELDS (REFERENCES)": header },
  } as never);
  assert.deepEqual(envelope?.references, ["<a@x>", "<b@x>"]);
});

test("quotes in text: the trailing quote with its line, Outlook's header block; answers between quotes stay", () => {
  const reply = "Passt, danke!\n\nAm 03.03.2025 um 10:00 schrieb Anna\n<anna@x.de>:\n> Treffen wir uns?\n>\n> Anna\n";
  const split = splitQuote(reply);
  assert.equal(split.body, "Passt, danke!");
  assert.match(split.quote, /^Am 03\.03\.2025/);
  assert.equal(splitQuote("Yes.\n\nOn Mon, 3 Mar 2025, Ben wrote:\n> Lunch?").body, "Yes.");
  const outlook = "Gerne.\n\n________________________________\nVon: Anna <anna@x.de>\nGesendet: Montag, 3. März 2025 10:00\nAn: Ben\nBetreff: Plan\n\nHallo Ben";
  assert.equal(splitQuote(outlook).body, "Gerne.");
  assert.equal(splitQuote("Hi\n-----Original Message-----\nFrom: x").body, "Hi");
  const inline = "> Frage 1?\nAntwort 1.\n> Frage 2?\nAntwort 2.";
  assert.deepEqual(splitQuote(inline), { body: inline, quote: "" }, "an answer after the last quote: nothing folded");
  assert.deepEqual(splitQuote("> only a quote"), { body: "> only a quote", quote: "" }, "nothing would be left");
  assert.deepEqual(splitQuote("Kein Zitat"), { body: "Kein Zitat", quote: "" });
});

test("quotes in HTML: Gmail, Outlook, Apple Mail, a last blockquote; not when nothing is left", () => {
  const strip = (html: string) => htmlWithoutQuote(html, parse);
  assert.equal(strip('<div>Danke!</div><div class="gmail_quote"><div>On Mon wrote:</div><blockquote>alt</blockquote></div>'), "<div>Danke!</div>");
  assert.equal(strip('<p>Ok</p><hr><div id="divRplyFwdMsg">Von: Anna</div><div>alter Text</div>'), "<p>Ok</p>");
  assert.equal(strip('<p>Ja.</p><p>On Mon, 3 Mar 2025, Ben wrote:</p><blockquote type="cite"><p>Lunch?</p></blockquote>'), "<p>Ja.</p>");
  assert.equal(strip("<p>Inline</p><blockquote>Frage</blockquote><p>Antwort</p>"), null, "text after the quote: an inline answer");
  assert.equal(strip("<blockquote>nur Zitat</blockquote>"), null);
  assert.equal(strip("<p>Kein Zitat</p>"), null);
});

test("signature: new mail, above or below the quote, forwards", () => {
  const above = { signature: "Anna\nBeispiel GmbH", signatureHtml: "", signaturePlacement: "above" as const };
  const below = { ...above, signaturePlacement: "below" as const };
  assert.equal(signatureBlock(above), "-- \nAnna\nBeispiel GmbH");
  assert.equal(composeBody("new", above), "\n\n-- \nAnna\nBeispiel GmbH");
  assert.equal(composeBody("new", null), "");
  const quote = "\n\nAm 1. März schrieb Ben:\n> Hallo\n";
  assert.equal(composeBody("reply", above, { quoted: quote }), "\n\n-- \nAnna\nBeispiel GmbH\n\nAm 1. März schrieb Ben:\n> Hallo\n");
  assert.equal(composeBody("reply", below, { quoted: quote }), "\n\nAm 1. März schrieb Ben:\n> Hallo\n\n-- \nAnna\nBeispiel GmbH\n");
  assert.equal(composeBody("reply", above, { own: "Danke!", quoted: quote }).split("\n")[0], "Danke!");
  assert.match(composeBody("forward", below, { quoted: "\n\n-------- Weitergeleitete Nachricht --------\nText" }), /Text\n\n-- \nAnna/);
});

test("one's own text apart from signature, quote and forwarded mail (improving with AI)", () => {
  const above = { signature: "Anna", signatureHtml: "", signaturePlacement: "above" as const };
  const own = "Hallo Ben,\n\nich bringe mit:\n- Kuchen";
  const reply = "\n\nAm 1. März schrieb Ben:\n> Hallo\n";
  const forward = "\n\n-------- Weitergeleitete Nachricht --------\nBetreff: Fest\n\nText";
  for (const account of [above, { ...above, signaturePlacement: "below" as const }, null])
    for (const [kind, quoted] of [["new", ""], ["reply", reply], ["forward", forward]] as const) {
      const body = composeBody(kind, account, { own, quoted });
      assert.equal(ownText(body).own, own, `${kind} ${account?.signaturePlacement}`);
      assert.equal(withOwnText(body, "Neu"), body.replace(own, "Neu"));
      // Nothing written yet: the new text goes above, everything else stays.
      const empty = composeBody(kind, account, { quoted });
      assert.equal(ownText(empty).own, "");
      assert.equal(withOwnText(empty, "Neu"), `Neu${empty}`);
    }
  // The blank lines above the quote deleted: one is put back.
  assert.equal(withOwnText("> Hallo", "Neu"), "Neu\n\n> Hallo");
});

test("signature as HTML: the text part's block replaced, nothing when it was edited away", () => {
  const account = { signature: "Anna", signatureHtml: "<b>Anna</b>", signaturePlacement: "above" as const };
  const html = htmlWithSignature("Hallo <Ben>\n\n-- \nAnna\n\n> alt", account, "<b>Anna</b>");
  assert.equal(html, '<div>Hallo &lt;Ben&gt;</div><br><div class="signature">-- <br><b>Anna</b></div><br><div><blockquote type="cite">alt</blockquote></div>');
  assert.equal(htmlWithSignature("Hallo\n\n-- \nAnders", account, "<b>Anna</b>"), null);
  assert.equal(htmlWithSignature("Hallo\n\n-- \nAnna", { ...account, signatureHtml: "" }, ""), null);
  assert.equal(textToHtml("a\n> b\n> c\nd"), 'a<br><blockquote type="cite">b<br>c</blockquote>d');
  assert.equal(htmlToText(parse("<p><b>Anna</b> Beispiel</p><div>Tel. 1<br>Fax 2</div><img alt='Logo'>")), "Anna Beispiel\n\nTel. 1\nFax 2\nLogo");
});

test("snippets: '/' at a word start opens, matching by name, inserted in place", () => {
  assert.deepEqual(slashQuery("Hallo /gr", 9), { start: 6, query: "gr" });
  assert.deepEqual(slashQuery("/", 1), { start: 0, query: "" });
  assert.equal(slashQuery("und/oder", 8), null);
  assert.equal(slashQuery("https://x.de/a", 14), null);
  assert.equal(slashQuery("Hallo /gr x", 11), null);
  const snippets = [
    { id: "a", name: "gruss", text: "Viele Grüße\nAnna" },
    { id: "b", name: "termin-absage", text: "Leider muss ich absagen." },
    { id: "c", name: "adresse", text: "Hauptstraße 1, Grünstadt" },
  ];
  assert.deepEqual(matchSnippets(snippets, "gr").map((s) => s.id), ["a", "c"]);
  assert.deepEqual(matchSnippets(snippets, "absage").map((s) => s.id), ["b"]);
  assert.equal(matchSnippets(snippets, "").length, 3);
  assert.deepEqual(insertText("Hallo /gr!", 6, 9, "Viele Grüße"), { text: "Hallo Viele Grüße!", caret: 17 });
});

test("contacts from a database: the title as name, e-mail properties, else text with addresses", () => {
  const fields = [
    { id: "t", name: "Name", type: "text" },
    { id: "m", name: "Mail", type: "email" },
    { id: "n", name: "Notiz", type: "text" },
  ];
  const rows = [{ cells: { t: "Clara Kunde", m: "Clara@Kunde.de", n: "x@y.de" } }, { cells: { t: "Doppelt", m: "clara@kunde.de" } }, { cells: { t: "Ohne", m: "keine adresse" } }];
  assert.deepEqual(contactsFromRecords(fields, rows), [{ name: "Clara Kunde", address: "clara@kunde.de" }]);
  assert.deepEqual(contactsFromRecords([fields[0], fields[2]], [{ cells: { t: "Dora", n: "dora@x.de" } }]), [{ name: "Dora", address: "dora@x.de" }]);
  // A person or a linked record as the title: its ID is no name.
  assert.deepEqual(contactsFromRecords([{ ...fields[0], type: "person" }, fields[1]], [{ cells: { t: "0b9c2f6e-user", m: "eva@x.de" } }]), [{ name: "", address: "eva@x.de" }]);
  const suggestions = suggestAddresses("cla", { members: [], recents: [], contacts: [{ name: "Clara Kunde", address: "clara@kunde.de" }] });
  assert.deepEqual(suggestions, [{ name: "Clara Kunde", address: "clara@kunde.de", source: "contact" }]);
});

test("vault: snippets, the contacts database and the signature's settings are kept and checked", () => {
  const contents = normalizeContents({
    v: 1,
    accounts: [],
    settings: { contactsDatabase: "db_1" },
    recents: [],
    snippets: [{ id: "abc", name: " gruss ", text: "Hi" }, { id: "abc", name: "dup", text: "" }, { id: "BAD!", name: "x", text: "" }, { id: "def", name: "", text: "x" }],
  });
  assert.deepEqual(contents.snippets, [{ id: "abc", name: "gruss", text: "Hi" }]);
  assert.equal(contents.settings.contactsDatabase, "db_1");
  assert.equal(normalizeContents({ settings: { contactsDatabase: "../x" } }).settings.contactsDatabase, null);
  assert.deepEqual(normalizeContents({}).snippets, []);
  const base = { id: "acc1", email: "a@x.de", imap: { host: "imap.x.de", user: "a" }, smtp: { host: "smtp.x.de", port: 465, user: "a" }, auth: { kind: "password", password: "p" } };
  const old = normalizeAccount({ ...base, signature: "Anna" })!;
  assert.equal(old.signatureHtml, "");
  assert.equal(old.signaturePlacement, "above");
  const html = normalizeAccount({ ...base, signature: "Anna", signatureHtml: "<b>Anna</b>", signaturePlacement: "below" })!;
  assert.equal(html.signatureHtml, "<b>Anna</b>");
  assert.equal(html.signaturePlacement, "below");
});
