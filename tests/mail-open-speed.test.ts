// Opening a mail quickly (docs/specs/mail.md, "Reading"): the reader under
// the IMAP client reads large literals in linear time, a large message
// opens without its big attachments (lib/mail/partial.ts), which come one
// by one on demand, and opening goes before waiting background work
// (lib/mail-app/command-queue.ts). Against the fake IMAP server over TLS.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { connectLocal, hasOpenssl } from "./helpers/mail-net";
import { FakeMailServer } from "./helpers/fake-mail-server";
import { setTestRootsForTesting, startTlsClient } from "../lib/mail/tls";
import { ImapClient } from "../lib/mail/imap";
import { parseMessage } from "../lib/mail/mime";
import { ATTACHMENT_PIECE, decodeTransfer, fetchAttachment, fetchForReading, readingPlan } from "../lib/mail/partial";
import { parseBodyStructure, parseResponse, readResponse, type BodyPart } from "../lib/mail/imap-parser";
import { memoryPipe, StreamReader, utf8, type ByteStream } from "../lib/mail/transport";
import { CommandQueue } from "../lib/mail-app/command-queue";

(process.env as Record<string, string>).NODE_ENV = "test";
const HOST = "mail.flowplan.test";
const USER = "anna@flowplan.test";
const PASSWORD = "geheim-123";
const server = hasOpenssl ? await FakeMailServer.start({ host: HOST, user: USER, password: PASSWORD }) : null;
after(() => server?.close());

// A ByteStream that counts the bytes it reads (the TLS records from the server).
function counting(stream: ByteStream) {
  const counter = { bytes: 0 };
  const wrapped: ByteStream = {
    async read() {
      const chunk = await stream.read();
      if (chunk) counter.bytes += chunk.length;
      return chunk;
    },
    write: (bytes) => stream.write(bytes),
    close: () => stream.close(),
  };
  return { stream: wrapped, counter };
}

async function login(fake: FakeMailServer) {
  setTestRootsForTesting(fake.caPem);
  const { stream, counter } = counting(await connectLocal(fake.imapPort));
  const imap = await ImapClient.connect(await startTlsClient(stream, HOST));
  await imap.login(USER, PASSWORD);
  return { imap, counter };
}

const base64Lines = (bytes: Buffer) => bytes.toString("base64").replace(/.{76}/g, "$&\r\n");

// multipart/mixed( multipart/alternative( text/plain, multipart/related( text/html, inline picture ) ), big attachment )
function largeMessage(attachment: Buffer, picture: Buffer) {
  return [
    "From: Lena <lena@partner.test>",
    `To: ${USER}`,
    "Subject: Pläne mit Anhang",
    "Message-ID: <big-1@partner.test>",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="outer"',
    "",
    "--outer",
    'Content-Type: multipart/alternative; boundary="alt"',
    "",
    "--alt",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: quoted-printable",
    "",
    "Hallo Anna, die Pl=C3=A4ne h=C3=A4ngen an.",
    "--alt",
    'Content-Type: multipart/related; boundary="rel"',
    "",
    "--rel",
    "Content-Type: text/html; charset=utf-8",
    "",
    '<p>Hallo Anna, die Pläne hängen an.</p><img src="cid:logo@partner.test">',
    "--rel",
    "Content-Type: image/png",
    "Content-ID: <logo@partner.test>",
    "Content-Disposition: inline",
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(picture),
    "--rel--",
    "--alt--",
    "--outer",
    'Content-Type: application/pdf; name="plaene.pdf"',
    'Content-Disposition: attachment; filename="plaene.pdf"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(attachment),
    "--outer--",
    "",
  ].join("\r\n");
}

test("the reader reads a large literal in linear time", async () => {
  const [a, b] = memoryPipe();
  const size = 16 << 20;
  const reader = new StreamReader(b);
  const started = performance.now();
  const response = readResponse(reader, 64 << 20);
  const head = utf8(`* 1 FETCH (UID 1 BODY[] {${size}}\r\n`);
  await a.write(head);
  const chunk = new Uint8Array(16384).fill(0x41);
  // TLS records are at most 16 KB: about a thousand chunks.
  for (let sent = 0; sent < size; sent += chunk.length) await a.write(chunk);
  await a.write(utf8(")\r\n"));
  const bytes = await response;
  const ms = performance.now() - started;
  const parsed = parseResponse(bytes!);
  assert.equal(parsed.kind, "data");
  assert.equal(bytes!.length, head.length + size + 1);
  // Copying the whole buffer for each chunk took about 3 s here; linear is ~50 ms.
  assert.ok(ms < 1000, `16 MB took ${Math.round(ms)} ms`);
  // Lines and lengths still split across any chunk border.
  const [c, d] = memoryPipe();
  const small = new StreamReader(d);
  for (const byte of utf8("eins\r\nzwei{3}\r\nabcdrei\r\n")) await c.write(new Uint8Array([byte]));
  assert.equal(await small.readLine(), "eins");
  assert.equal(await small.readLine(), "zwei{3}");
  assert.equal(new TextDecoder().decode(await small.readBytes(3)), "abc");
  assert.equal(await small.readLine(), "drei");
});

test("a large message opens without its big attachment; the attachment comes on demand", { skip: !server }, async () => {
  const fake = server!;
  const attachment = Buffer.alloc(10 << 20);
  for (let i = 0; i < attachment.length; i++) attachment[i] = (i * 7) & 0xff;
  const picture = Buffer.alloc(20_000, 3);
  const box = fake.mailboxes.get("INBOX")!;
  const uid = box.uidNext;
  fake.deliver("INBOX", largeMessage(attachment, picture));
  const { imap, counter } = await login(fake);
  await imap.select("INBOX");

  const before = counter.bytes;
  const started = performance.now();
  const read = await fetchForReading(imap, uid);
  const ms = performance.now() - started;
  assert.ok(read);
  assert.equal(read.complete, false);
  const transferred = counter.bytes - before;
  assert.ok(transferred < 200_000, `${transferred} bytes for opening`);
  assert.ok(ms < 2000, `opening took ${Math.round(ms)} ms`);
  assert.equal(fake.log.some((line) => /BODY\.PEEK\[\]/.test(line)), false, "never the whole message");

  const mail = await parseMessage(read.raw);
  assert.equal(mail.subject, "Pläne mit Anhang");
  assert.equal(mail.text?.trim(), "Hallo Anna, die Pläne hängen an.");
  assert.match(mail.html ?? "", /cid:logo@partner\.test/);
  const logo = mail.attachments.find((a) => a.contentId === "logo@partner.test");
  assert.ok(logo, "the inline picture comes along");
  assert.equal(logo.content.length, picture.length);
  assert.equal(mail.attachments.some((a) => a.filename === "plaene.pdf"), false);
  assert.equal(read.omitted.length, 1);
  const [pdf] = read.omitted;
  assert.equal(pdf.filename, "plaene.pdf");
  assert.equal(pdf.mimeType, "application/pdf");
  assert.equal(pdf.section, "2");
  assert.ok(Math.abs(pdf.size - attachment.length) < attachment.length * 0.01, `size ${pdf.size}`);

  assert.equal(pdf.encodedSize, base64Lines(attachment).length);

  // In pieces: each one FETCH, so other work goes in between.
  const shares: number[] = [];
  const asked = fake.log.length;
  const downloaded = await fetchAttachment((partial) => imap.fetchBody(uid, { section: pdf.section, partial }), pdf, { onProgress: (done, total) => shares.push(done / total) });
  assert.ok(downloaded && Buffer.from(downloaded).equals(attachment), "the attachment, decoded");
  const pieces = fake.log.slice(asked).filter((line) => /FETCH/.test(line));
  assert.equal(pieces.length, Math.ceil(pdf.encodedSize / ATTACHMENT_PIECE));
  assert.equal(shares.length, pieces.length);
  assert.deepEqual([shares.at(-1), shares], [1, [...shares].sort((a, b) => a - b)]);

  // Forwarding takes the whole message.
  const whole = await fetchForReading(imap, uid, { full: true });
  assert.equal(whole?.complete, true);
  const full = await parseMessage(whole!.raw);
  assert.equal(full.attachments.find((a) => a.filename === "plaene.pdf")?.content.length, attachment.length);
  await imap.logout();
});

test("an attachment in pieces: whole whatever size the server gives, given up in between, gone in between", async () => {
  const content = new Uint8Array(2 * ATTACHMENT_PIECE + 10).map((_, i) => i % 251);
  const of = (size: number, encodedSize: number) => {
    let asked = 0;
    const piece = async ([from, length]: [number, number]) => (asked++, content.slice(0, size).slice(from, from + length));
    return { piece, file: { encoding: "binary", encodedSize }, asked: () => asked };
  };
  for (const size of [content.length, 2 * ATTACHMENT_PIECE, 5, 0])
    for (const said of [size, size - 3, size + 3, 0]) {
      const { piece, file } = of(size, said);
      const shares: number[] = [];
      const got = await fetchAttachment(piece, file, { onProgress: (done, total) => shares.push(done / total) });
      assert.ok(got && Buffer.from(got).equals(Buffer.from(content.slice(0, size))), `${size}, said to be ${said}`);
      assert.ok(shares.every((s) => s <= 1));
    }
  // Exactly as large as said: no question too many.
  const exact = of(content.length, content.length);
  await fetchAttachment(exact.piece, exact.file);
  assert.equal(exact.asked(), 3);
  // NIL instead of an empty answer behind the end; before it the mail is gone.
  const nil = of(2 * ATTACHMENT_PIECE, 2 * ATTACHMENT_PIECE);
  assert.equal((await fetchAttachment(async (r) => (r[0] >= 2 * ATTACHMENT_PIECE ? null : nil.piece(r)), nil.file))?.length, 2 * ATTACHMENT_PIECE);
  assert.equal(await fetchAttachment(async (r) => (r[0] ? null : exact.piece(r)), exact.file), null);
  const stop = new AbortController();
  const given = of(content.length, content.length);
  await assert.rejects(fetchAttachment(given.piece, given.file, { signal: stop.signal, onProgress: () => stop.abort() }));
  assert.equal(given.asked(), 1);
});

test("a small message comes whole in one FETCH, without asking for its structure first", { skip: !server }, async () => {
  const fake = server!;
  const uid = fake.mailboxes.get("INBOX")!.uidNext;
  fake.deliver("INBOX", `From: lena@partner.test\r\nTo: ${USER}\r\nSubject: Kurz\r\nMessage-ID: <small@x>\r\n\r\nNur Text.\r\n`);
  const { imap } = await login(fake);
  await imap.select("INBOX");
  const logged = fake.log.length;
  const read = await fetchForReading(imap, uid, { size: 120, hasAttachments: false });
  assert.equal(read?.complete, true);
  assert.equal((await parseMessage(read!.raw)).text?.trim(), "Nur Text.");
  const fetches = fake.log.slice(logged).filter((line) => /FETCH/.test(line));
  assert.equal(fetches.length, 1);
  assert.match(fetches[0], /BODY\.PEEK\[\]/);
  // Without a hint from the list: the structure first, then the whole small message.
  const again = await fetchForReading(imap, uid);
  assert.equal(again?.complete, true);
  await imap.logout();
});

test("opening during IDLE ends the IDLE at once", { skip: !server }, async () => {
  const fake = server!;
  const uid = fake.mailboxes.get("INBOX")!.uidNext;
  fake.deliver("INBOX", `From: lena@partner.test\r\nTo: ${USER}\r\nSubject: Während IDLE\r\nMessage-ID: <idle@x>\r\n\r\nHallo.\r\n`);
  const { imap } = await login(fake);
  await imap.select("INBOX");
  const idle = imap.idle({ timeoutMs: 60_000, returnOnUpdate: true });
  await new Promise((r) => setTimeout(r, 50));
  const started = performance.now();
  const read = await fetchForReading(imap, uid, { size: 100, hasAttachments: false });
  const ms = performance.now() - started;
  await idle;
  assert.equal(read?.complete, true);
  assert.ok(ms < 1000, `open during IDLE took ${Math.round(ms)} ms`);
  await imap.logout();
});

test("reading plan: nothing to leave out means the whole message", () => {
  const small = parseBodyStructure(undefined);
  assert.equal(readingPlan(small), null, "a single part");
  const tree: BodyPart = {
    part: "",
    type: "multipart/mixed",
    params: { boundary: "b" },
    id: null,
    description: null,
    encoding: null,
    size: null,
    lines: null,
    disposition: null,
    dispositionParams: {},
    children: [
      { part: "1", type: "text/plain", params: {}, id: null, description: null, encoding: "7bit", size: 10, lines: 1, disposition: null, dispositionParams: {}, children: [] },
      { part: "2", type: "application/zip", params: { "name*": "utf-8''Gr%C3%BC%C3%9Fe.zip" }, id: null, description: null, encoding: "base64", size: 780_000, lines: null, disposition: "attachment", dispositionParams: {}, children: [] },
    ],
  };
  const plan = readingPlan(tree);
  assert.deepEqual(plan?.bodies, ["1"]);
  assert.equal(plan?.omitted[0].filename, "Grüße.zip");
  assert.equal(plan?.omitted[0].size, 570_000);
  assert.equal(readingPlan({ ...tree, children: [tree.children[0]] }), null, "only text: whole");
  assert.equal(readingPlan({ ...tree, params: {} }), null, "no boundary: whole");
  assert.deepEqual([...decodeTransfer(utf8("SGFs\r\nbG8="), "base64")], [...utf8("Hallo")]);
  assert.equal(new TextDecoder().decode(decodeTransfer(utf8("Gr=C3=BC=\r\n=C3=9Fe"), "quoted-printable")), "Grüße");
});

test("command queue: opening runs right after the running task, before waiting background work", async () => {
  const queue = new CommandQueue();
  const order: string[] = [];
  const step = (name: string, ms = 20) => () => new Promise<string>((resolve) => setTimeout(() => (order.push(name), resolve(name)), ms));
  const background = Array.from({ length: 10 }, (_, i) => queue.run(step(`status ${i}`)));
  await new Promise((r) => setTimeout(r, 5));
  const started = performance.now();
  const open = queue.run(step("open"), { priority: true });
  const second = queue.run(step("attachment"), { priority: true });
  assert.equal(await open, "open");
  const ms = performance.now() - started;
  await Promise.all([...background, second]);
  assert.deepEqual(order.slice(0, 3), ["status 0", "open", "attachment"]);
  assert.equal(order.length, 12);
  // Behind all ten it would have taken over 200 ms.
  assert.ok(ms < 150, `open waited ${Math.round(ms)} ms`);
  // A failing task does not stop the queue.
  await assert.rejects(queue.run(() => Promise.reject(new Error("weg"))));
  assert.equal(await queue.run(async () => "weiter"), "weiter");
});
