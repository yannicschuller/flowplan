// The browser mail client's IMAP (lib/mail/imap.ts, imap-parser.ts) against
// an in-process fake server: the response parser (literals, quoted strings,
// NIL, nested lists, sections), modified UTF-7, ENVELOPE and BODYSTRUCTURE,
// and a whole session – sign-in, folders, fetch, search, flags, move, append,
// IDLE – also with the server's bytes arriving one at a time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fakeImap } from "./helpers/mail-fakes";
import { decodeUtf7, encodeUtf7, parseBodyStructure, parseResponse, readResponse, tokenize } from "../lib/mail/imap-parser";
import { ImapClient, ImapError, imapDate } from "../lib/mail/imap";
import { memoryPipe, StreamReader } from "../lib/mail/transport";

const enc = new TextEncoder();
const dec = new TextDecoder();

test("tokens: atoms, quoted strings with escapes, NIL, nested lists, literals, sections", () => {
  const bytes = enc.encode('* 1 FETCH (FLAGS (\\Seen $Junk) X "a \\"q\\" \\\\b" NIL BODY[HEADER.FIELDS (FROM TO)]<0> {5}\r\nab\r\nc (1 (2 3)))');
  const response = parseResponse(bytes);
  assert.equal(response.kind, "data");
  if (response.kind !== "data") return;
  assert.equal(response.name, "FETCH");
  assert.equal(response.number, 1);
  const items = response.tokens[0].type === "list" ? response.tokens[0].items : [];
  assert.deepEqual(items[1], { type: "list", items: [{ type: "atom", value: "\\Seen" }, { type: "atom", value: "$Junk" }] });
  assert.equal(items[3].type === "string" && items[3].value, 'a "q" \\b');
  assert.deepEqual(items[4], { type: "nil" });
  assert.deepEqual(items[5], { type: "atom", value: "BODY[HEADER.FIELDS (FROM TO)]<0>" });
  assert.equal(items[6].type === "string" && items[6].value, "ab\r\nc");
  assert.equal(items[7].type === "list" && items[7].items.length, 2);
});

test("status responses carry their code; continuation and tagged lines are told apart", () => {
  const ok = parseResponse(enc.encode("* OK [UIDVALIDITY 3857529045] UIDs valid"));
  assert.deepEqual(ok.kind === "status" && ok.code, { name: "UIDVALIDITY", args: ["3857529045"] });
  const flags = parseResponse(enc.encode("* OK [PERMANENTFLAGS (\\Deleted \\Seen \\*)] Limited"));
  assert.deepEqual(flags.kind === "status" && flags.code?.args, ["\\Deleted", "\\Seen", "\\*"]);
  const tagged = parseResponse(enc.encode("F3 NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)"));
  assert.equal(tagged.kind === "status" && tagged.tag, "F3");
  assert.equal(tagged.kind === "status" && tagged.text, "Invalid credentials (Failure)");
  assert.equal(parseResponse(enc.encode("+ idling")).kind, "continuation");
  // Free text with a stray parenthesis is not parsed as a list.
  const bye = parseResponse(enc.encode("* BYE closing (see you"));
  assert.equal(bye.kind === "status" && bye.text, "closing (see you");
});

test("a response with a literal is read whole, even one byte at a time", async () => {
  const [a, b] = memoryPipe();
  const text = "* 12 FETCH (UID 7 BODY[] {11}\r\nhello\r\nworld)\r\n* 13 EXISTS\r\n";
  void (async () => {
    for (const byte of enc.encode(text)) await a.write(new Uint8Array([byte]));
  })();
  const reader = new StreamReader(b);
  const first = await readResponse(reader);
  assert.equal(dec.decode(first!), "* 12 FETCH (UID 7 BODY[] {11}\r\nhello\r\nworld)");
  const second = await readResponse(reader);
  assert.equal(dec.decode(second!), "* 13 EXISTS");
});

test("modified UTF-7 mailbox names (RFC 3501 §5.1.3)", () => {
  assert.equal(decodeUtf7("~peter/mail/&U,BTFw-/&ZeVnLIqe-"), "~peter/mail/台北/日本語");
  assert.equal(encodeUtf7("~peter/mail/台北/日本語"), "~peter/mail/&U,BTFw-/&ZeVnLIqe-");
  assert.equal(encodeUtf7("Entwürfe"), "Entw&APw-rfe");
  assert.equal(decodeUtf7("Entw&APw-rfe"), "Entwürfe");
  assert.equal(encodeUtf7("A & B"), "A &- B");
  assert.equal(decodeUtf7("A &- B"), "A & B");
  for (const name of ["Ärger/Öl", "📬 Post", "x&y&APw-"]) assert.equal(decodeUtf7(encodeUtf7(name)), name);
});

test("BODYSTRUCTURE: nested multipart and an attached message get section numbers", () => {
  const raw =
    '(("text" "plain" ("charset" "utf-8") NIL NIL "quoted-printable" 120 4 NIL NIL NIL)' +
    '("text" "html" ("charset" "utf-8") NIL NIL "base64" 300 5 NIL NIL NIL) "alternative" ("boundary" "b2") NIL NIL)' +
    '("image" "png" ("name" "a.png") "<img1@x>" NIL "base64" 2048 NIL ("attachment" ("filename" "a.png")) NIL)' +
    '("message" "rfc822" NIL NIL NIL "7bit" 500 (NIL "Inner" NIL NIL NIL NIL NIL NIL NIL NIL) ("text" "plain" ("charset" "us-ascii") NIL NIL "7bit" 20 1 NIL NIL NIL) 12 NIL NIL NIL)' +
    ' "mixed" ("boundary" "b1") NIL NIL';
  const [token] = tokenize(enc.encode(`(${raw})`));
  const tree = parseBodyStructure(token);
  assert.equal(tree.type, "multipart/mixed");
  assert.equal(tree.children.length, 3);
  const [alternative, image, message] = tree.children;
  assert.equal(alternative.type, "multipart/alternative");
  assert.deepEqual(alternative.children.map((c) => [c.part, c.type, c.encoding]), [
    ["1.1", "text/plain", "quoted-printable"],
    ["1.2", "text/html", "base64"],
  ]);
  assert.equal(image.part, "2");
  assert.equal(image.disposition, "attachment");
  assert.equal(image.dispositionParams.filename, "a.png");
  assert.equal(image.id, "<img1@x>");
  assert.equal(message.part, "3");
  assert.equal(message.children[0].part, "3.1");
  assert.equal(message.children[0].type, "text/plain");
  // A single-part message is section 1.
  const single = parseBodyStructure(tokenize(enc.encode('("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "8BIT" 10 1 NIL NIL NIL)'))[0]);
  assert.equal(single.part, "1");
  assert.equal(single.params.charset, "UTF-8");
});

test("imapDate formats SEARCH dates", () => {
  assert.equal(imapDate(new Date(Date.UTC(2026, 0, 5))), "5-Jan-2026");
});

/** A small mailbox behind the fake server. */
function session(chunk = 0) {
  const appended: Uint8Array[] = [];
  let loggedIn = false;
  const fake = fakeImap("* OK [CAPABILITY IMAP4rev1 SASL-IR AUTH=PLAIN AUTH=XOAUTH2 UIDPLUS SPECIAL-USE LIST-EXTENDED IDLE ENABLE CONDSTORE] ready\r\n", async (cmd, server) => {
    const { tag, text } = cmd;
    const rest = text.slice(tag.length + 1);
    if (/^LOGIN /.test(rest)) {
      loggedIn = true;
      return `${tag} OK [CAPABILITY IMAP4rev1 UIDPLUS SPECIAL-USE LIST-EXTENDED IDLE ENABLE CONDSTORE] logged in\r\n`;
    }
    if (!loggedIn) return `${tag} BAD log in first\r\n`;
    if (/^ENABLE/.test(rest)) return `* ENABLED CONDSTORE\r\n${tag} OK done\r\n`;
    if (/^LIST /.test(rest)) {
      return (
        '* LIST (\\HasNoChildren) "/" INBOX\r\n' +
        '* LIST (\\HasNoChildren \\Sent) "/" "Sent Items"\r\n' +
        '* LIST (\\HasNoChildren) "/" "Entw&APw-rfe"\r\n' +
        '* LIST (\\HasChildren) "/" {8}\r\nProjekte\r\n' +
        '* LIST (\\HasNoChildren \\Trash) "/" "Papierkorb"\r\n' +
        `${tag} OK done\r\n`
      );
    }
    if (/^SELECT /.test(rest)) {
      return (
        "* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)\r\n" +
        "* 3 EXISTS\r\n* 0 RECENT\r\n" +
        "* OK [UIDVALIDITY 1700000000] ok\r\n* OK [UIDNEXT 104] ok\r\n* OK [HIGHESTMODSEQ 90071992547409930] ok\r\n" +
        "* OK [PERMANENTFLAGS (\\Deleted \\Seen \\*)] ok\r\n" +
        `${tag} OK [READ-WRITE] selected\r\n`
      );
    }
    if (/^UID FETCH 101:\* \(UID FLAGS INTERNALDATE RFC822.SIZE ENVELOPE\)/.test(rest)) {
      const subject = "=?UTF-8?Q?Gr=C3=BC=C3=9Fe_aus_K=C3=B6ln?=";
      return (
        `* 1 FETCH (UID 101 FLAGS (\\Seen) INTERNALDATE "17-Jul-2026 02:44:25 -0700" RFC822.SIZE 4286 ENVELOPE ("Fri, 17 Jul 2026 09:44:25 +0000" "${subject}" (("=?UTF-8?B?SsO8cmdlbg==?=" NIL "juergen" "example.org")) NIL NIL ((NIL NIL "me" "example.com")) NIL NIL NIL "<a1@example.org>"))\r\n` +
        `* 2 FETCH (UID 102 FLAGS () INTERNALDATE "18-Jul-2026 10:00:00 +0000" RFC822.SIZE 99 ENVELOPE (NIL {12}\r\nLine\r\nbreak! ((NIL NIL "x" "y.z")) NIL NIL NIL NIL NIL "<a1@example.org>" "<a2@y.z>"))\r\n` +
        `${tag} OK fetched\r\n`
      );
    }
    if (/^UID FETCH 102 \(UID BODY\.PEEK\[\]\)/.test(rest)) {
      const body = new Uint8Array([...enc.encode("Subject: x\r\n\r\n"), 0xff, 0x00, 0x80, ...enc.encode("\r\n")]);
      await server.write(`* 2 FETCH (UID 102 BODY[] {${body.length}}\r\n`);
      await server.write(body);
      return `)\r\n${tag} OK done\r\n`;
    }
    if (/^UID SEARCH/.test(rest)) return `* SEARCH 101 102\r\n${tag} OK searched\r\n`;
    if (/^UID STORE/.test(rest)) return `* 1 FETCH (UID 101 FLAGS (\\Seen \\Flagged))\r\n${tag} OK stored\r\n`;
    if (/^UID COPY/.test(rest)) return `${tag} OK [COPYUID 38505 101 3956] copied\r\n`;
    if (/^UID EXPUNGE/.test(rest)) return `* 1 EXPUNGE\r\n${tag} OK expunged\r\n`;
    if (/^APPEND/.test(rest)) {
      appended.push(cmd.literals[cmd.literals.length - 1]);
      return `${tag} OK [APPENDUID 38505 3955] appended\r\n`;
    }
    if (/^IDLE/.test(rest)) {
      await server.write("+ idling\r\n");
      setTimeout(() => void server.write("* 4 EXISTS\r\n"), 5);
      const done = await server.reader.readLine();
      assert.equal(done, "DONE");
      return `${tag} OK idle done\r\n`;
    }
    if (/^NOOP/.test(rest)) return `${tag} OK\r\n`;
    if (/^LOGOUT/.test(rest)) return `* BYE bye\r\n${tag} OK logged out\r\n`;
    return `${tag} BAD unknown\r\n`;
  }, { chunk });
  return { ...fake, appended };
}

for (const chunk of [0, 1]) {
  test(`a whole session${chunk ? ", the server's bytes one at a time" : ""}`, async () => {
    const { client, server, appended, done } = session(chunk);
    const updates: string[] = [];
    const imap = await ImapClient.connect(client, { onUpdate: (u) => updates.push(u.type) });
    assert.ok(imap.has("AUTH=XOAUTH2"));

    await imap.login("me@example.com", 'pa"ss\\word');
    assert.equal(server.log.at(-1), 'F1 LOGIN "me@example.com" "pa\\"ss\\\\word"');
    assert.ok(!imap.has("AUTH=XOAUTH2"), "capabilities come from the tagged OK");

    assert.deepEqual(await imap.enable(["CONDSTORE", "QRESYNC"]), ["CONDSTORE"]);

    const folders = await imap.list();
    assert.match(server.log.at(-1)!, /LIST "" "\*" RETURN \(SPECIAL-USE\)$/);
    assert.deepEqual(
      folders.map((f) => [f.path, f.name, f.specialUse]),
      [
        ["INBOX", "INBOX", "\\Inbox"],
        ["Sent Items", "Sent Items", "\\Sent"],
        ["Entw&APw-rfe", "Entwürfe", "\\Drafts"],
        ["Projekte", "Projekte", null],
        ["Papierkorb", "Papierkorb", "\\Trash"],
      ],
    );

    const status = await imap.select("INBOX", { condstore: true });
    assert.equal(status.exists, 3);
    assert.equal(status.uidValidity, 1700000000);
    assert.equal(status.uidNext, 104);
    assert.equal(status.highestModseq, 90071992547409930n);
    assert.deepEqual(status.permanentFlags, ["\\Deleted", "\\Seen", "\\*"]);
    assert.equal(status.readOnly, false);

    const list = await imap.fetchEnvelopes("101:*");
    assert.equal(list.length, 2);
    assert.equal(list[0].uid, 101);
    assert.deepEqual(list[0].flags, ["\\Seen"]);
    assert.equal(list[0].size, 4286);
    assert.equal(list[0].envelope?.subject, "Grüße aus Köln");
    assert.deepEqual(list[0].envelope?.from, [{ name: "Jürgen", address: "juergen@example.org" }]);
    assert.deepEqual(list[0].envelope?.to, [{ name: "", address: "me@example.com" }]);
    assert.equal(list[1].envelope?.subject, "Line\r\nbreak!");
    assert.equal(list[1].envelope?.date, null);
    assert.equal(list[1].envelope?.inReplyTo, "<a1@example.org>");

    const raw = await imap.fetchBody(102);
    assert.deepEqual(Array.from(raw!.subarray(-5)), [0xff, 0x00, 0x80, 0x0d, 0x0a], "literals stay binary");

    assert.deepEqual(await imap.search({ text: "Köln", seen: false }), [101, 102]);
    const search = server.log.at(-1)!;
    assert.match(search, /^F\d+ UID SEARCH CHARSET UTF-8 TEXT \{5\}/, "non-ASCII search text goes as a UTF-8 literal");
    assert.match(search, / UNSEEN$/);
    assert.deepEqual(await imap.search({ from: "jürgen@example.org".replace("ü", "u"), since: new Date(Date.UTC(2026, 6, 1)) }), [101, 102]);
    assert.match(server.log.at(-1)!, /UID SEARCH FROM "jurgen@example.org" SINCE 1-Jul-2026$/);
    // The mails with an address (a record's, #1439): from, to or cc it.
    const a = "anna@example.org";
    assert.deepEqual(await imap.search({ anyOf: [{ from: a }, { to: a }, { cc: a }] }), [101, 102]);
    assert.match(server.log.at(-1)!, /UID SEARCH OR OR \(FROM "anna@example.org"\) \(TO "anna@example.org"\) \(CC "anna@example.org"\)$/);
    await imap.search({ anyOf: [{ from: a }], since: new Date(Date.UTC(2026, 6, 1)) });
    assert.match(server.log.at(-1)!, /UID SEARCH SINCE 1-Jul-2026 \(FROM "anna@example.org"\)$/);

    const stored = await imap.store("101", "+", ["\\Flagged"]);
    assert.deepEqual(stored[0].flags, ["\\Seen", "\\Flagged"]);
    assert.match(server.log.at(-1)!, /UID STORE 101 \+FLAGS \(\\Flagged\)$/);

    await imap.move("101", "Papierkorb");
    assert.deepEqual(server.log.slice(-3).map((l) => l.replace(/^F\d+ /, "")), ['UID COPY 101 "Papierkorb"', "UID STORE 101 +FLAGS.SILENT (\\Deleted)", "UID EXPUNGE 101"]);
    assert.equal(imap.selected?.exists, 2);

    const message = enc.encode("Subject: Draft\r\n\r\nHallo\r\n");
    const appendedUid = await imap.append("Entw&APw-rfe", message, { flags: ["\\Draft", "\\Seen"], date: new Date(Date.UTC(2026, 6, 17, 9, 5, 3)) });
    assert.deepEqual(appendedUid, { uidValidity: 38505, uid: 3955 });
    assert.deepEqual(appended[0], message);
    assert.match(server.log.at(-1)!, /APPEND "Entw&APw-rfe" \(\\Draft \\Seen\) "17-Jul-2026 09:05:03 \+0000" \{25\}/);

    await imap.idle({ returnOnUpdate: true, timeoutMs: 5000 });
    assert.ok(updates.includes("exists"));
    assert.equal(imap.selected?.exists, 4);

    await imap.logout();
    assert.equal(imap.open, false);
    await done;
  });
}

test("passwords with non-ASCII or line breaks go as literals, waiting for '+' without LITERAL+", async () => {
  let synchronizing: boolean[] = [];
  let literal = "";
  const { client } = fakeImap("* OK [CAPABILITY IMAP4rev1] hi\r\n", (cmd) => {
    synchronizing = cmd.synchronizing;
    literal = dec.decode(cmd.literals[0]);
    return `${cmd.tag} OK [CAPABILITY IMAP4rev1] ok\r\n`;
  });
  const imap = await ImapClient.connect(client);
  await imap.login("ich", "pässwört");
  assert.deepEqual(synchronizing, [true]);
  assert.equal(literal, "pässwört");
  imap.close();
});

test("with LITERAL+ literals are sent without waiting", async () => {
  let synchronizing: boolean[] = [];
  const fake = fakeImap("* OK [CAPABILITY IMAP4rev1 LITERAL+] hi\r\n", (cmd) => {
    if (/ LOGIN /.test(cmd.text)) synchronizing = cmd.synchronizing;
    return `${cmd.tag} OK done\r\n`;
  });
  const imap = await ImapClient.connect(fake.client);
  await imap.login("a", "line\r\nbreak");
  assert.equal(fake.server.log[0], 'F1 LOGIN "a" {11+}line\r\nbreak');
  assert.deepEqual(synchronizing, [false]);
  imap.close();
});

test("XOAUTH2: a JSON error challenge is answered, the NO is an authentication failure", async () => {
  const { client, server } = fakeImap("* OK [CAPABILITY IMAP4rev1 AUTH=XOAUTH2 SASL-IR] hi\r\n", async (cmd, srv) => {
    if (/AUTHENTICATE XOAUTH2 /.test(cmd.text)) {
      await srv.write("+ eyJzdGF0dXMiOiI0MDAifQ==\r\n");
      const answer = await srv.reader.readLine();
      assert.equal(answer, "");
      return `${cmd.tag} NO [AUTHENTICATIONFAILED] Invalid credentials\r\n`;
    }
    return `${cmd.tag} OK\r\n`;
  });
  const imap = await ImapClient.connect(client);
  const error = await imap.authenticateXOAuth2("me@gmail.com", "token").catch((e: unknown) => e);
  assert.ok(error instanceof ImapError);
  assert.equal(error.authFailed, true);
  const expected = Buffer.from("user=me@gmail.com\u0001auth=Bearer token\u0001\u0001").toString("base64");
  assert.equal(server.log[0], `F1 AUTHENTICATE XOAUTH2 ${expected}`);
  imap.close();
});

test("AUTHENTICATE PLAIN without SASL-IR sends the response after '+'", async () => {
  const { client } = fakeImap("* OK [CAPABILITY IMAP4rev1 AUTH=PLAIN] hi\r\n", async (cmd, srv) => {
    if (cmd.text.endsWith("AUTHENTICATE PLAIN")) {
      await srv.write("+ \r\n");
      const answer = await srv.reader.readLine();
      assert.equal(Buffer.from(answer!, "base64").toString(), "\u0000me\u0000secret");
      return `${cmd.tag} OK [CAPABILITY IMAP4rev1 MOVE] welcome\r\n`;
    }
    return `${cmd.tag} OK\r\n`;
  });
  const imap = await ImapClient.connect(client);
  await imap.authenticatePlain("me", "secret");
  assert.ok(imap.has("MOVE"));
  imap.close();
});

test("a dropped connection fails the running command, a BYE greeting fails connecting", async () => {
  const { client, server } = fakeImap("* OK [CAPABILITY IMAP4rev1] hi\r\n", (_cmd, srv) => {
    srv.stream.close();
    return "";
  });
  void server;
  const imap = await ImapClient.connect(client);
  await assert.rejects(imap.noop(), (e: unknown) => e instanceof ImapError && e.status === "CLOSED");
  await assert.rejects(imap.noop(), ImapError);

  const bye = fakeImap("* BYE too many connections\r\n", () => "");
  await assert.rejects(ImapClient.connect(bye.client), /too many connections/);
});

test("message sets, flags and fetch items are checked before they reach the server", async () => {
  const { client } = fakeImap("* OK [CAPABILITY IMAP4rev1] hi\r\n", (cmd) => `${cmd.tag} OK\r\n`);
  const imap = await ImapClient.connect(client);
  await assert.rejects(imap.fetch("1 FLAGS)\r\nX DELETE INBOX", ["FLAGS"]), /Not a message set/);
  await assert.rejects(imap.store("1", "+", ["\\Seen) \r\n"]), /Not a flag/);
  await assert.rejects(imap.fetch("1", ["BODY[]\r\nX"]), /Bad fetch item/);
  imap.close();
});

test("SEARCH HEADER: Message-ID and List-Id for snoozing and filter rules; a bad field name never reaches the server", async () => {
  let sent = "";
  const { client } = fakeImap("* OK [CAPABILITY IMAP4rev1] hi\r\n", (cmd) => {
    sent = cmd.text;
    return `* SEARCH 7\r\n${cmd.tag} OK done\r\n`;
  });
  const imap = await ImapClient.connect(client);
  assert.deepEqual(await imap.search({ uid: "5:*", header: { name: "List-Id", value: "news.example.org" } }), [7]);
  assert.match(sent, /UID SEARCH UID 5:\* HEADER List-Id "news\.example\.org"$/);
  await assert.rejects(imap.search({ header: { name: "X\r\nA DELETE INBOX", value: "x" } }), /Not a header name/);
  imap.close();
});

test("STATUS: counts of a mailbox that is not selected (the folder list's unread numbers)", async () => {
  let sent = "";
  const { client } = fakeImap("* OK [CAPABILITY IMAP4rev1] hi\r\n", (cmd) => {
    sent = cmd.text;
    return `* STATUS "Archiv/2026" (MESSAGES 12 UNSEEN 3 UIDNEXT 40 UIDVALIDITY 7)\r\n${cmd.tag} OK done\r\n`;
  });
  const imap = await ImapClient.connect(client);
  assert.deepEqual(await imap.status("Archiv/2026"), { messages: 12, unseen: 3, uidNext: 40, uidValidity: 7 });
  assert.match(sent, /STATUS "Archiv\/2026" \(MESSAGES UNSEEN UIDNEXT UIDVALIDITY\)$/);
  imap.close();
});

test("UID THREAD: the server's conversations as UID lists, only with THREAD=REFERENCES; References fetched with the envelope", async () => {
  const sent: string[] = [];
  const { client } = fakeImap("* OK [CAPABILITY IMAP4rev1 THREAD=REFERENCES] hi\r\n", (cmd) => {
    sent.push(cmd.text);
    if (/UID THREAD/.test(cmd.text)) return `* THREAD (2)(3 6 (4 23)(44 7 96))\r\n${cmd.tag} OK done\r\n`;
    return `* 1 FETCH (UID 5 BODY[HEADER.FIELDS (REFERENCES)] {27}\r\nReferences: <a@x> <b@x>\r\n\r\n)\r\n${cmd.tag} OK done\r\n`;
  });
  const imap = await ImapClient.connect(client);
  assert.deepEqual(await imap.thread("2:96"), [[2], [3, 6, 4, 23, 44, 7, 96]]);
  assert.match(sent[0], /UID THREAD REFERENCES UTF-8 UID 2:96$/);
  const [message] = await imap.fetchEnvelopes("5", { references: true });
  assert.match(sent[1], /BODY\.PEEK\[HEADER\.FIELDS \(REFERENCES\)\]/);
  assert.equal(new TextDecoder().decode(message.bodies["HEADER.FIELDS (REFERENCES)"]), "References: <a@x> <b@x>\r\n\r\n");
  imap.close();
  const plain = fakeImap("* OK [CAPABILITY IMAP4rev1] hi\r\n", (cmd) => `${cmd.tag} BAD no\r\n`);
  const other = await ImapClient.connect(plain.client);
  assert.equal(await other.thread("1:5"), null, "without THREAD=REFERENCES nothing is asked");
  other.close();
});

test("a command issued while IDLE is still starting cancels it instead of waiting behind it", async () => {
  const { client, server } = fakeImap("* OK [CAPABILITY IMAP4rev1 IDLE] hi\r\n", async (cmd) => {
    if (/ IDLE$/.test(cmd.text)) {
      // The "+" comes late: the client has queued NOOP meanwhile.
      await new Promise((r) => setTimeout(r, 30));
      await server.write("+ idling\r\n");
      assert.equal(await server.reader.readLine(), "DONE");
      return `${cmd.tag} OK idle done\r\n`;
    }
    return `${cmd.tag} OK\r\n`;
  });
  const imap = await ImapClient.connect(client);
  const idle = imap.idle({ timeoutMs: 60_000 });
  // IDLE is on the wire, the server's "+" not back yet.
  await new Promise((r) => setTimeout(r, 10));
  const started = Date.now();
  await imap.noop();
  await idle;
  assert.ok(Date.now() - started < 5000, "NOOP did not wait for the IDLE timeout");
  // Queued but not started yet: no IDLE is sent at all.
  const second = imap.idle({ timeoutMs: 60_000 });
  const noop = imap.noop();
  await Promise.all([second, noop]);
  assert.equal(server.log.filter((l) => / IDLE$/.test(l)).length, 1);
  imap.close();
});

test("IDLE with returnOnUpdate ends at once when new mail came just before it started", async () => {
  const { client, server } = fakeImap("* OK [CAPABILITY IMAP4rev1 IDLE] hi\r\n", async (cmd) => {
    if (/ IDLE$/.test(cmd.text)) {
      // The news comes before the "+".
      await server.write("* 5 EXISTS\r\n+ idling\r\n");
      assert.equal(await server.reader.readLine(), "DONE");
      return `${cmd.tag} OK idle done\r\n`;
    }
    return `${cmd.tag} OK\r\n`;
  });
  const updates: string[] = [];
  const imap = await ImapClient.connect(client, { onUpdate: (u) => updates.push(u.type) });
  const started = Date.now();
  await imap.idle({ returnOnUpdate: true, timeoutMs: 60_000 });
  assert.ok(Date.now() - started < 5000);
  assert.deepEqual(updates, ["exists"]);
  imap.close();
});

test("IDLE aborted while waiting for the server's “+” still ends (no IDLE left holding the connection)", async () => {
  const { client, server } = fakeImap("* OK [CAPABILITY IMAP4rev1 IDLE] hi\r\n", async (cmd) => {
    if (/ IDLE$/.test(cmd.text)) {
      await new Promise((r) => setTimeout(r, 30));
      await server.write("+ idling\r\n");
      assert.equal(await server.reader.readLine(), "DONE");
      return `${cmd.tag} OK idle done\r\n`;
    }
    return `${cmd.tag} OK\r\n`;
  });
  const imap = await ImapClient.connect(client);
  const abort = new AbortController();
  const idle = imap.idle({ timeoutMs: 60_000, signal: abort.signal });
  await new Promise((r) => setTimeout(r, 10));
  abort.abort();
  const started = Date.now();
  await idle;
  assert.ok(Date.now() - started < 5000, "IDLE ended at once");
  imap.close();
});

test("the newest messages by position: counted once an IDLE has ended, which may move them", async () => {
  const { client, server } = fakeImap("* OK [CAPABILITY IMAP4rev1 IDLE] hi\r\n", async (cmd) => {
    if (/ SELECT /.test(cmd.text)) return `* 10 EXISTS\r\n* OK [UIDVALIDITY 1] ok\r\n${cmd.tag} OK [READ-WRITE] ok\r\n`;
    if (/ IDLE$/.test(cmd.text)) {
      await server.write("+ idling\r\n");
      assert.equal(await server.reader.readLine(), "DONE");
      return `* 9 EXPUNGE\r\n* 9 EXPUNGE\r\n${cmd.tag} OK idle done\r\n`;
    }
    if (/ FETCH /.test(cmd.text)) return `* 1 FETCH (FLAGS (\\Seen))\r\n* 6 FETCH (UID 60 FLAGS ())\r\n* 7 FETCH (UID 70 FLAGS (\\Seen))\r\n* 8 FETCH (UID 80 FLAGS ())\r\n${cmd.tag} OK done\r\n`;
    return `${cmd.tag} OK\r\n`;
  });
  const updates: string[] = [];
  const imap = await ImapClient.connect(client, { onUpdate: (u) => updates.push(u.type) });
  await imap.select("INBOX");
  assert.deepEqual(updates, [], "what it holds when it is opened is no news");
  const idle = imap.idle({ timeoutMs: 60_000 });
  await new Promise((r) => setTimeout(r, 10));
  const newest = await imap.newest(3);
  await idle;
  assert.deepEqual(newest, [{ uid: 60, flags: [] }, { uid: 70, flags: ["\\Seen"] }, { uid: 80, flags: [] }]);
  assert.match(server.log.at(-1)!, / FETCH 6:\* \(UID FLAGS\)$/);
  imap.close();
});

test("a large message on a slow line: the time allowed is for getting on, not for all of it", async () => {
  const { client, appended, done } = session();
  // Every write takes 30 ms, and from `stuck` on for ever.
  let stuck = Infinity;
  let writes = 0;
  const closed = Promise.withResolvers<void>();
  const slow = {
    read: () => client.read(),
    close: () => (client.close(), closed.resolve()),
    write: async (bytes: Uint8Array) => {
      if (++writes > stuck) return closed.promise;
      await new Promise((r) => setTimeout(r, 30));
      await client.write(bytes);
    },
  };
  const imap = await ImapClient.connect(slow, { commandTimeoutMs: 150 });
  await imap.login("me@example.com", "x");
  const message = new Uint8Array(3 << 20).map((_, i) => i % 251);
  const started = Date.now();
  assert.ok(await imap.append("INBOX", message));
  assert.ok(Date.now() - started > 300);
  assert.ok(Buffer.from(appended[0]).equals(message));
  stuck = writes + 4;
  await assert.rejects(imap.append("INBOX", message), { status: "TIMEOUT" });
  await done.catch(() => undefined); // the server was still reading
});
