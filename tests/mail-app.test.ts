// The mail client's interface logic (docs/specs/mail.md, part 3;
// lib/mail-app): addresses in the fragment, the vault's contents, folders
// and the unified inbox, conversations, the undo-send queue, address
// suggestions, the notices' rules, the passphrase hint and the content
// handed to the frame, pages and the AI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mailHash, parseMailHash, samePlace, UNIFIED } from "../lib/mail-app/route";
import { accountLabel, addressedTo, newAccountId, normalizeContents, ownAddresses, parseAliases, senderAddress, senderOptions, validEmail } from "../lib/mail-app/accounts";
import { mergeUnified, orderFolders, pageOf, snippetOf, threadRows, toCachedEnvelope, uidSet, withFlag, hasAttachments } from "../lib/mail-app/inbox";
import { UndoSendQueue, type Timer } from "../lib/mail-app/send-queue";
import { completeToken, currentToken, parseAddressList, rememberRecipients, suggestAddresses } from "../lib/mail-app/addresses";
import { aiNoticeNeeded, allowSender, loadDevicePrefs, passphraseStrength, remoteAllowed, saveDevicePrefs } from "../lib/mail-app/prefs";
import { frameCsp, frameDocument, linkify, mailAsMarkdown, mailReference } from "../lib/mail-app/content";
import type { CachedEnvelope } from "../lib/mail/cache";
import type { Mailbox } from "../lib/mail/imap";

test("mail addresses in the fragment: unified inbox, folders with any characters, messages", () => {
  assert.deepEqual(parseMailHash("mail"), { account: UNIFIED, folder: "INBOX", uid: null, messageAccount: null });
  assert.deepEqual(parseMailHash("#mail/abc123"), { account: "abc123", folder: "INBOX", uid: null, messageAccount: null });
  const folder = "Archiv/2026 Rechnungen/Ü";
  const hash = mailHash({ account: "abc123", folder, uid: 42 });
  assert.equal(hash, `mail/abc123/${encodeURIComponent(folder)}/42`);
  assert.deepEqual(parseMailHash(hash), { account: "abc123", folder, uid: 42, messageAccount: null });
  // The unified inbox names the message's account.
  const unified = mailHash({ account: UNIFIED, folder: "INBOX", uid: 7, messageAccount: "work1" });
  assert.equal(unified, "mail/all/INBOX/work1-7");
  assert.deepEqual(parseMailHash(unified), { account: UNIFIED, folder: "INBOX", uid: 7, messageAccount: "work1" });
  assert.equal(mailHash({}), "mail");
  for (const bad of ["mail/", "mail/ABC", "mail/a b", "mail/x/%E0%A4%A", "mail/x/INBOX/0", "mail/x/INBOX/abc", "mail/all/Sent", "mail/all/INBOX/7", "mail/all/INBOX/all-7", "mail/x/INBOX/1/2", "chat", "mailbox"])
    assert.equal(parseMailHash(bad), null, bad);
  assert.ok(samePlace(parseMailHash("mail/x/INBOX/5"), parseMailHash("mail/x/INBOX/5")));
  assert.ok(!samePlace(parseMailHash("mail/x/INBOX/5"), parseMailHash("mail/x/INBOX/6")));
});

test("the vault's contents: broken accounts left out, settings with defaults, ids never 'all'", () => {
  const good = {
    id: "acc1",
    email: "anna@example.org",
    name: "Anna",
    label: "",
    imap: { host: "imap.example.org", port: 993, user: "anna" },
    smtp: { host: "smtp.example.org", port: 587, user: "anna" },
    auth: { kind: "password", password: "pw" },
    signature: "Gruß",
  };
  const contents = normalizeContents({
    accounts: [good, { ...good }, { ...good, id: "all" }, { ...good, id: "acc2", smtp: { host: "smtp.example.org", port: 25 } }, { ...good, id: "acc3", imap: { host: "not a host" } }, { ...good, id: "acc4", auth: { kind: "oauth", provider: "yahoo", refreshToken: "x" } }],
    settings: { undoSeconds: 7, markReadOnOpen: false, remoteSenders: ["News@Example.org", 3] },
    recents: [{ address: "B@x.de", name: "B", at: 1, count: 2 }, { nope: true }],
  });
  assert.deepEqual(contents.accounts.map((a) => a.id), ["acc1"]);
  assert.equal(contents.accounts[0].imap.port, 993);
  assert.equal(contents.accounts[0].sentSavedByServer, false);
  assert.equal(contents.settings.undoSeconds, 5, "only the offered choices");
  assert.equal(contents.settings.markReadOnOpen, false);
  assert.deepEqual(contents.settings.remoteSenders, ["news@example.org"]);
  assert.deepEqual(contents.recents, [{ address: "b@x.de", name: "B", at: 1, count: 2 }]);
  assert.deepEqual(normalizeContents(null).accounts, []);
  assert.equal(accountLabel({ label: " ", email: "a@b.de" }), "a@b.de");
  let calls = 0;
  const id = newAccountId((n) => {
    calls++;
    return new Uint8Array(n).fill(calls === 1 ? 0 : 5);
  });
  assert.match(id, /^[a-z0-9]{12}$/);
  assert.ok(validEmail("anna@example.org"));
  assert.ok(!validEmail("anna@localhost"));
  assert.ok(!validEmail("anna example.org"));
});

const box = (path: string, specialUse: string | null, flags: string[] = [], delimiter = "/"): Mailbox => ({ path, name: path, delimiter, flags, specialUse });

test("aliases: typed as a list, kept with the account, chosen as the sender, matched to the mail answered", () => {
  assert.deepEqual(parseAliases("Info@Example.org\nsales@example.org, info@example.org;ANNA@example.org  nope", "anna@example.org"), {
    aliases: ["info@example.org", "sales@example.org"],
    invalid: ["nope"],
  });
  const raw = {
    id: "acc1",
    email: "Anna@example.org",
    name: "Anna",
    label: "Work",
    imap: { host: "imap.example.org", port: 993, user: "anna" },
    smtp: { host: "smtp.example.org", port: 587, user: "anna" },
    auth: { kind: "password", password: "pw" },
  };
  assert.deepEqual(normalizeContents({ accounts: [raw] }).accounts[0].aliases, [], "an account saved before aliases");
  const [account] = normalizeContents({ accounts: [{ ...raw, aliases: ["info@example.org", 3, "broken", "anna@example.org"] }] }).accounts;
  assert.deepEqual(account.aliases, ["info@example.org"]);
  assert.deepEqual(ownAddresses([account]), ["anna@example.org", "info@example.org"]);

  assert.equal(senderAddress(account), "Anna@example.org");
  assert.equal(senderAddress(account, "INFO@example.org"), "info@example.org");
  assert.equal(senderAddress(account, "removed@example.org"), "Anna@example.org", "an alias taken away since");

  const to = (...list: string[]) => list.map((address) => ({ address }));
  const lena = { address: "lena@partner.test" };
  assert.equal(addressedTo(account, { from: lena, to: to("x@y.test", "Info@example.org"), cc: [] }), "info@example.org");
  assert.equal(addressedTo(account, { from: lena, to: to("x@y.test"), cc: to("info@example.org") }), "info@example.org");
  assert.equal(addressedTo(account, { from: lena, to: to("list@y.test"), cc: [] }), "Anna@example.org");
  assert.equal(addressedTo(account, { from: { address: "info@example.org" }, to: to("anna@example.org"), cc: [] }), "info@example.org", "one's own mail: as it was sent");

  assert.deepEqual(
    senderOptions([account, { id: "b", label: "", email: "b@b.test", aliases: [] }]).map((o) => [o.accountId, o.address, o.text]),
    [
      ["acc1", "Anna@example.org", "Work <Anna@example.org>"],
      ["acc1", "info@example.org", "Work <info@example.org>"],
      ["b", "b@b.test", "b@b.test"],
    ],
  );
});

test("folders: special ones first in a fixed order, one per use, others by name with depth", () => {
  const ordered = orderFolders([
    box("Zeug", null),
    box("Trash", "\\Trash"),
    box("INBOX", "\\Inbox"),
    box("Projekte/Alpha", null),
    box("Projekte", null),
    box("Sent", "\\Sent"),
    box("Gesendet", "\\Sent"),
    box("[Gmail]", null, ["\\Noselect"]),
    box("Drafts", "\\Drafts"),
  ]);
  assert.deepEqual(
    ordered.map((f) => `${f.use ?? "-"}:${f.path}:${f.depth}`),
    ["inbox:INBOX:0", "drafts:Drafts:0", "sent:Sent:0", "trash:Trash:0", "-:[Gmail]:0", "-:Gesendet:0", "-:Projekte:0", "-:Projekte/Alpha:1", "-:Zeug:0"],
  );
  assert.equal(ordered.find((f) => f.path === "[Gmail]")!.selectable, false);
  assert.equal(ordered.find((f) => f.path === "Projekte/Alpha")!.name, "Alpha");
});

const env = (uid: number, date: number, extra: Partial<CachedEnvelope> = {}): CachedEnvelope => ({ uid, subject: `S${uid}`, from: [{ name: `P${uid}`, address: `p${uid}@x.de` }], to: [], date, flags: [], ...extra });

test("the unified inbox: every account's inbox, newest first, capped", () => {
  const merged = mergeUnified(
    [
      { account: "a", folder: "INBOX", envelopes: [env(1, 100), env(2, 300)] },
      { account: "b", folder: "INBOX", envelopes: [env(1, 200), env(9, 50)] },
    ],
    3,
  );
  assert.deepEqual(
    merged.map((e) => `${e.account}${e.uid}`),
    ["a2", "b1", "a1"],
  );
});

test("conversations: by references within an account, never across accounts; unread and flags add up", () => {
  const a = [
    { ...env(1, 100, { messageId: "<m1@x>", subject: "Plan" }), account: "a", folder: "INBOX" },
    { ...env(2, 200, { messageId: "<m2@x>", inReplyTo: "<m1@x>", subject: "Re: Plan", flags: ["\\Seen", "\\Flagged"] }), account: "a", folder: "INBOX" },
    { ...env(3, 150, { messageId: "<m3@x>", subject: "Other", hasAttachments: true }), account: "a", folder: "INBOX" },
    { ...env(4, 250, { messageId: "<m2@x>", subject: "Re: Plan" }), account: "b", folder: "INBOX" },
  ];
  const rows = threadRows(a);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].latest.account, "b");
  const plan = rows.find((r) => r.latest.account === "a" && r.messages.length === 2)!;
  assert.equal(plan.latest.uid, 2);
  assert.equal(plan.unread, 1);
  assert.ok(plan.flagged);
  assert.deepEqual(plan.senders, ["P1", "P2"]);
  assert.ok(rows.find((r) => r.latest.uid === 3)!.attachments);
  assert.equal(threadRows(a, { threads: false }).length, 4);
});

test("list pages, UID sets, flags, snippets and envelopes from IMAP", () => {
  assert.deepEqual(pageOf([5, 1, 9, 3, 7], 2), [9, 7]);
  assert.deepEqual(pageOf([5, 1, 9, 3, 7], 2, 7), [5, 3]);
  assert.equal(uidSet([7, 1, 2, 3, 9, 10, 3]), "1:3,7,9:10");
  assert.deepEqual(withFlag(["\\Seen"], "\\seen", false), []);
  assert.deepEqual(withFlag([], "\\Flagged", true), ["\\Flagged"]);
  assert.equal(snippetOf("Hallo Anna,\n\n> zitiert\nbis morgen"), "Hallo Anna, bis morgen");
  const fetched = toCachedEnvelope({
    seq: 1,
    uid: 12,
    flags: ["\\Seen"],
    internalDate: "17-Jul-2026 10:00:00 +0000",
    envelope: { date: null, subject: "Hi", from: [{ name: "A", address: "a@x.de" }], sender: [], replyTo: [], to: [], cc: [], bcc: [], inReplyTo: null, messageId: "<1@x>" },
    bodyStructure: {
      part: "",
      type: "multipart/mixed",
      params: {},
      id: null,
      description: null,
      encoding: null,
      size: null,
      lines: null,
      disposition: null,
      dispositionParams: {},
      children: [
        { part: "1", type: "text/plain", params: {}, id: null, description: null, encoding: "7bit", size: 3, lines: 1, disposition: null, dispositionParams: {}, children: [] },
        { part: "2", type: "application/pdf", params: { name: "a.pdf" }, id: null, description: null, encoding: "base64", size: 3, lines: null, disposition: "attachment", dispositionParams: {}, children: [] },
      ],
    },
    bodies: {},
  });
  assert.equal(fetched!.uid, 12);
  assert.equal(fetched!.date, Date.parse("17 Jul 2026 10:00:00 +0000"));
  assert.equal(fetched!.hasAttachments, true);
  assert.equal(hasAttachments(undefined), false);
});

function fakeTimer() {
  let now = 0;
  const due: { at: number; fn: () => void; id: number }[] = [];
  let next = 1;
  const timer: Timer = {
    set: (fn, ms) => {
      const id = next++;
      due.push({ at: now + ms, fn, id });
      return id;
    },
    clear: (id) => {
      const i = due.findIndex((d) => d.id === id);
      if (i >= 0) due.splice(i, 1);
    },
  };
  const advance = (ms: number) => {
    now += ms;
    for (const d of [...due].sort((a, b) => a.at - b.at)) if (d.at <= now && due.includes(d)) {
      due.splice(due.indexOf(d), 1);
      d.fn();
    }
  };
  return { timer, advance, now: () => now };
}

test("undo send: the mail waits, can be taken back, goes after the time, or at once with 0 s", async () => {
  const clock = fakeTimer();
  const sent: string[] = [];
  const failed: string[] = [];
  const queue = new UndoSendQueue<string>(
    async (job) => {
      if (job === "bad") throw new Error("smtp");
      sent.push(job);
    },
    { timer: clock.timer, now: clock.now, onFailed: (job) => failed.push(job) },
  );
  let changes = 0;
  queue.subscribe(() => changes++);
  const a = queue.enqueue("a", 5000);
  queue.enqueue("b", 5000);
  assert.equal(queue.pending().length, 2);
  assert.equal(queue.pending()[0].due, 5000);
  clock.advance(3000);
  assert.equal(queue.cancel(a), "a");
  assert.equal(queue.cancel(a), null, "only once");
  clock.advance(2000);
  await Promise.resolve();
  assert.deepEqual(sent, ["b"]);
  assert.equal(queue.pending().length, 0);
  queue.enqueue("now", 0);
  queue.enqueue("bad", 1000);
  queue.flush();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(sent, ["b", "now"]);
  assert.deepEqual(failed, ["bad"]);
  assert.ok(changes >= 4);
});

test("a mail on its way is listed until it is through or did not go out, with its share", async () => {
  const held = { a: Promise.withResolvers<void>(), b: Promise.withResolvers<void>() };
  const failed: string[] = [];
  const shares: number[] = [];
  const queue = new UndoSendQueue<"a" | "b">(
    async (job, progress) => {
      for (const done of [100, 101, 200, 400]) progress(done, 400);
      await held[job].promise;
    },
    { onFailed: (job) => failed.push(job) },
  );
  queue.watch(() => shares.push(...queue.running().filter((m) => m.total).map((m) => m.done / m.total)));
  queue.enqueue("a", 0);
  assert.deepEqual(shares, [0.25, 0.5, 1], "said once per percent");
  queue.enqueue("b", 60_000);
  assert.deepEqual([queue.pending().map((m) => m.job), queue.running().map((m) => m.job)], [["b"], ["a"]]);
  queue.flush();
  assert.deepEqual([queue.pending().length, queue.running().map((m) => m.job)], [0, ["a", "b"]]);
  assert.equal(queue.running(), queue.running(), "one list while nothing changes");
  held.a.resolve();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(queue.running().map((m) => m.job), ["b"]);
  held.b.reject(new Error("smtp"));
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual([queue.running().length, failed], [0, ["b"]]);
});

test("addresses: lists parse with names and quotes, suggestions rank recent before members, recipients are remembered", () => {
  const parsed = parseAddressList('Anna Beispiel <anna@example.org>, "Muster, Max" <max@example.org>; bob@example.org, kaputt, anna@example.org');
  assert.deepEqual(parsed.addresses, [
    { name: "Anna Beispiel", address: "anna@example.org" },
    { name: "Muster, Max", address: "max@example.org" },
    { name: "", address: "bob@example.org" },
  ]);
  assert.deepEqual(parsed.invalid, ["kaputt"]);
  assert.equal(currentToken("anna@example.org, Bo"), "Bo");
  assert.equal(completeToken("anna@example.org, Bo", { name: "Bob Bauer", address: "bob@example.org" }), "anna@example.org, Bob Bauer <bob@example.org>, ");
  const members = [
    { name: "Bob Bauer", address: "bob@firma.de" },
    { name: "Bea Ölmann", address: "bea@firma.de" },
  ];
  const recents = [{ address: "boris@x.de", name: "Boris", at: 10, count: 3 }];
  const suggestions = suggestAddresses("b", { members, recents, now: 20 });
  assert.deepEqual(
    suggestions.map((s) => `${s.source}:${s.address}`),
    ["recent:boris@x.de", "member:bea@firma.de", "member:bob@firma.de"],
  );
  assert.deepEqual(suggestAddresses("olm", { members, recents }).map((s) => s.address), ["bea@firma.de"], "accents ignored");
  assert.deepEqual(suggestAddresses("b", { members, recents, exclude: ["BORIS@x.de"] }).length, 2);
  assert.deepEqual(suggestAddresses("", { members, recents }), []);
  const remembered = rememberRecipients(recents, [{ name: "Boris B.", address: "Boris@x.de" }, { name: "", address: "neu@x.de" }], 99);
  assert.deepEqual(remembered, [
    { address: "boris@x.de", name: "Boris B.", at: 99, count: 4 },
    { address: "neu@x.de", name: "", at: 99, count: 1 },
  ]);
});

test("notices: the AI notice once per mail unless switched off; remote images once or per sender; device prefs", () => {
  const confirmed = new Set<string>();
  assert.ok(aiNoticeNeeded({ aiNoticeSkip: false }, confirmed, "m1"));
  confirmed.add("m1");
  assert.ok(!aiNoticeNeeded({ aiNoticeSkip: false }, confirmed, "m1"));
  assert.ok(aiNoticeNeeded({ aiNoticeSkip: false }, confirmed, "m2"));
  assert.ok(!aiNoticeNeeded({ aiNoticeSkip: true }, confirmed, "m2"));
  const settings = { remoteSenders: [], aiNoticeSkip: false, markReadOnOpen: true, undoSeconds: 5, notify: false, contactsDatabase: null, iconAccounts: [], collapsedFolders: {} };
  assert.ok(!remoteAllowed(settings, "news@x.de", false));
  assert.ok(remoteAllowed(settings, "news@x.de", true));
  const allowed = allowSender(settings, "News@X.de");
  assert.ok(remoteAllowed(allowed, "news@x.de", false));
  assert.equal(allowSender(allowed, "news@x.de"), allowed);
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  assert.deepEqual(loadDevicePrefs(storage, "u1"), { autoLockMinutes: 30, threads: true });
  saveDevicePrefs(storage, "u1", { autoLockMinutes: 5, threads: false });
  assert.deepEqual(loadDevicePrefs(storage, "u1"), { autoLockMinutes: 5, threads: false });
  assert.deepEqual(loadDevicePrefs(storage, "u2"), { autoLockMinutes: 30, threads: true }, "per person");
  store.set("flowplan-mail-prefs:u3", JSON.stringify({ autoLockMinutes: 7 }));
  assert.equal(loadDevicePrefs(storage, "u3").autoLockMinutes, 30, "only the offered choices");
  assert.equal(passphraseStrength("kurz"), 0);
  assert.equal(passphraseStrength("aaaaaaaaaaaaaa"), 1);
  assert.ok(passphraseStrength("Pferd Batterie Heftklammer korrekt") >= 3);
});

test("the frame's policy loads nothing remote unless allowed; text links; page and reference texts", () => {
  assert.equal(frameCsp(false), "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'");
  assert.match(frameCsp(true), /img-src data: blob: https:/);
  const doc = frameDocument("<p>Hi</p>", { allowRemote: false, dark: true, colors: { text: "#111", background: "url(x)", link: "rgb(0, 0, 255)" } });
  assert.match(doc, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'/);
  assert.match(doc, /background:inherit/, "a colour that is not one is dropped");
  assert.match(doc, /color-scheme" content="dark light"/);
  assert.deepEqual(linkify("Siehe https://x.de/a. Oder www.y.de, Mail an a@b.de!"), [
    { text: "Siehe " },
    { text: "https://x.de/a", href: "https://x.de/a" },
    { text: ". Oder " },
    { text: "www.y.de", href: "https://www.y.de" },
    { text: ", Mail an " },
    { text: "a@b.de", href: "mailto:a@b.de" },
    { text: "!" },
  ]);
  assert.deepEqual(linkify("javascript:alert(1)"), [{ text: "javascript:alert(1)" }]);
  const markdown = mailAsMarkdown({ subject: "S", from: "Anna <a@x.de>", date: "1. Jan.", text: "Zeile *1*\n# keine Überschrift" }, { from: "Von", date: "Datum" });
  assert.equal(markdown, "**Von:** Anna \\<a@x.de\\>  \n**Datum:** 1. Jan.\n\n> Zeile \\*1\\*\n> \\# keine Überschrift");
  assert.equal(mailReference({ subject: "", from: "a@x.de" }, "https://f.example/#mail/a/INBOX/1", "(ohne Betreff)"), "[\\(ohne Betreff\\) – a@x.de](https://f.example/#mail/a/INBOX/1)");
});

test("a saved draft opens in the editor with its recipients, text, attachments and threading (#1409)", async () => {
  const { buildMessage, parseMessage } = await import("../lib/mail/mime");
  const { draftFields, isEditableDraft } = await import("../lib/mail-app/draft");
  // In the Drafts folder, or flagged \Draft anywhere; not other mail.
  assert.equal(isEditableDraft({ folder: "Drafts", flags: ["\\Seen"] }, "Drafts"), true);
  assert.equal(isEditableDraft({ folder: "INBOX", flags: ["\\draft"] }, "Drafts"), true);
  assert.equal(isEditableDraft({ folder: "INBOX", flags: ["\\Seen"] }, "Drafts"), false);
  assert.equal(isEditableDraft({ folder: "Entwürfe", flags: [] }, null), false);

  // What the editor saves (Bcc kept for the draft only), read back.
  const pdf = new Uint8Array([37, 80, 68, 70, 0, 255]);
  const message = {
    from: { name: "Anna", address: "anna@example.test" },
    to: [{ name: "Jonas Weber", address: "jonas@team.test" }, { address: "mia@team.test" }],
    cc: [{ name: "Weber, Lena", address: "lena@team.test" }],
    bcc: [{ address: "chef@team.test" }],
    subject: "Re: Angebot für Ü-Größen",
    text: "Hallo Jonas,\n\nanbei das Angebot.\n\n-- \nAnna",
    attachments: [{ filename: "angebot.pdf", contentType: "application/pdf", content: pdf }],
    inReplyTo: "<offer-1@fake.test>",
    references: ["<offer-0@fake.test>", "<offer-1@fake.test>"],
  };
  const sent = buildMessage(message);
  assert.doesNotMatch(new TextDecoder().decode(sent.raw), /^Bcc:/m, "a mail that goes out never names its Bcc");
  const saved = buildMessage(message, { keepBcc: true });
  assert.match(new TextDecoder().decode(saved.raw), /^Bcc: chef@team\.test/m);
  assert.deepEqual(saved.envelope.to, sent.envelope.to);

  const fields = draftFields(await parseMessage(saved.raw), { folder: "Drafts", uid: 12 }, () => assert.fail("plain text needs no conversion"));
  assert.equal(fields.to, "Jonas Weber <jonas@team.test>, mia@team.test");
  assert.equal(fields.cc, '"Weber, Lena" <lena@team.test>');
  assert.equal(fields.bcc, "chef@team.test");
  assert.equal(fields.showCc, true);
  assert.equal(fields.subject, "Re: Angebot für Ü-Größen");
  assert.equal(fields.body, message.text);
  assert.equal(fields.attachments.length, 1);
  assert.equal(fields.attachments[0].filename, "angebot.pdf");
  assert.equal(fields.attachments[0].contentType, "application/pdf");
  assert.deepEqual([...fields.attachments[0].content], [...pdf]);
  assert.equal(fields.inReplyTo, "<offer-1@fake.test>");
  assert.deepEqual(fields.references, ["<offer-0@fake.test>", "<offer-1@fake.test>"]);
  // Where it is: the next save replaces this copy, sending removes it.
  assert.deepEqual(fields.saved, { folder: "Drafts", uid: 12 });

  // Saved again and read back: the same fields (nothing grows or gets lost).
  const again = draftFields(
    await parseMessage(buildMessage({ ...message, text: fields.body }, { keepBcc: true }).raw),
    { folder: "Drafts", uid: 13 },
    () => "",
  );
  assert.equal(again.body, fields.body);

  // A draft of another program with HTML only: its text, the picture the
  // HTML showed kept as an attachment; no threading, no Cc row.
  const html = draftFields(
    {
      to: [{ address: "jonas@team.test" }],
      cc: [],
      bcc: [],
      subject: "",
      text: null,
      html: "<p>Hallo <b>Jonas</b></p><img src=cid:logo1>",
      attachments: [{ filename: null, mimeType: "image/png", disposition: "inline", contentId: "logo1", related: true, content: new Uint8Array([1]) }],
      inReplyTo: null,
      references: [],
    },
    { folder: "Drafts", uid: 3 },
    (value) => (value.includes("<b>Jonas</b>") ? "Hallo Jonas\r\n\r\n" : ""),
  );
  assert.equal(html.body, "Hallo Jonas");
  assert.equal(html.inReplyTo, undefined);
  assert.equal(html.references, undefined);
  assert.equal(html.showCc, false);
  assert.deepEqual(html.attachments.map((a) => [a.filename, a.contentType, "inline" in a]), [["attachment-1", "image/png", false]]);
});
