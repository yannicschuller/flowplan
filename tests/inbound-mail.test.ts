// E-mail inbound capture (lib/inbound-mail.ts, app/api/inbound-mail): the
// provider formats, sender rules, deduplication, page and database
// targets, attachments, budgets, the hourly limit, token rotation, the
// signing key and the IMAP poller.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-inbound-mail-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.INBOUND_MAIL_DOMAIN = "mail.example.test";
delete process.env.FLOWPLAN_ANONYMOUS_UPLOAD_MB;
const { run, one, all, id } = await import("../lib/db");
const { createWorkspace, createPage } = await import("../lib/seed");
const { identityFromToken } = await import("../lib/auth");
const { command } = await import("../lib/api");
const inbound = await import("../lib/inbound-mail");
const { POST } = await import("../app/api/inbound-mail/[token]/handler");

const fixture = (name: string) => readFileSync(new URL(`./fixtures/mail/${name}`, import.meta.url));
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b80000000049454e44ae426082",
  "hex",
);
const PDF = Buffer.from("%PDF-1.4\n%%EOF\n");

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
const ana = await person("Ana"),
  ben = await person("Ben");
const wid = await createWorkspace(ana.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const inboxPage = await createPage(wid, space, ana.id, "Posteingang");
const db = await createPage(wid, space, ana.id, "Anfragen", "database", null, "empty");
await run(
  "UPDATE databases SET fields=? WHERE page_id=?",
  JSON.stringify([
    { id: "title", name: "Betreff", type: "text" },
    { id: "sender", name: "Absender", type: "email" },
    { id: "files", name: "Anhänge", type: "files" },
  ]),
  db,
);

const save = async (input: Record<string, unknown>, user = ana) =>
  (await command(user, { action: "inbound.save", workspaceId: wid, ...input })) as { id: string };
const tokenOf = async (addressId: string) => (await one<{ token: string }>("SELECT token FROM inbound_addresses WHERE id=?", addressId))!.token;
const mail = (over: Partial<import("../lib/inbound-mail").InboundMail> = {}) => ({
  from: "ada@example.org",
  to: ["inbox@example.test"],
  subject: "Hallo",
  text: "Erste Zeile\n\nZweiter Absatz",
  html: "",
  messageId: `m-${randomBytes(6).toString("hex")}@example.org`,
  date: new Date("2026-10-20T08:00:00Z"),
  attachments: [],
  ...over,
});

after(() => {
  delete process.env.INBOUND_MAIL_DOMAIN;
});

test("owners create addresses with a 32-character token, allowed senders and a page or database target", async () => {
  await assert.rejects(async () => await save({ pageId: inboxPage, senders: ["example.org"] }, ben), /Nur Eigentümer/);
  await assert.rejects(async () => await save({ pageId: inboxPage, senders: [] }), /mindestens einen erlaubten Absender/);
  await assert.rejects(async () => await save({ pageId: inboxPage, senders: ["not an address"] }), /Ungültiger Absender/);
  const board = await createPage(wid, space, ana.id, "Tafel", "whiteboard");
  await assert.rejects(async () => await save({ pageId: board, senders: ["example.org"] }), /nur unter einer Seite oder in einer Datenbank/);
  const { id: addressId } = await save({ pageId: inboxPage, label: "Team", senders: ["@Example.org", "boss@partner.test"] });
  const token = await tokenOf(addressId);
  assert.match(token, /^[a-z2-7]{32}$/);
  const listed = (await inbound.listInboundAddresses(ana, wid)).addresses.find((a) => a.id === addressId)!;
  assert.deepEqual(listed.senders, ["example.org", "boss@partner.test"]);
  assert.equal(listed.webhookUrl, `https://flowplan.example.test/api/inbound-mail/${token}`);
  assert.equal(listed.email, `inbox+${token}@mail.example.test`);
  assert.equal(listed.target.title, "Posteingang");
  await assert.rejects(async () => await inbound.listInboundAddresses(ben, wid), /Nur Eigentümer/);
  assert.ok(await one("SELECT 1 FROM audit WHERE action='inbound.create' AND resource_id=?", addressId));
});

test("sender rules: addresses and domains on the list get in, everyone else is logged and dropped", async () => {
  assert.equal(inbound.senderAllowed(["example.org"], "Ada@Example.org"), true);
  assert.equal(inbound.senderAllowed(["example.org"], "ada@evil-example.org"), false);
  assert.equal(inbound.senderAllowed(["example.org"], "ada@sub.example.org"), false);
  assert.equal(inbound.senderAllowed(["boss@partner.test"], "boss@partner.test"), true);
  assert.equal(inbound.senderAllowed(["boss@partner.test"], "other@partner.test"), false);
  const { id: addressId } = await save({ pageId: inboxPage, senders: ["example.org"] });
  const pages = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE parent_id=?", inboxPage))!.n);
  const result = await inbound.receiveInboundMail(await tokenOf(addressId), mail({ from: "spam@elsewhere.test" }));
  assert.deepEqual(result, { status: "rejected", reason: "sender" });
  assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE parent_id=?", inboxPage))!.n), pages);
  assert.ok(await one("SELECT 1 FROM audit WHERE action='inbound.rejected' AND resource_id=? AND detail LIKE '%spam@elsewhere.test%'", addressId));
  assert.match((await one<{ last_error: string }>("SELECT last_error FROM inbound_addresses WHERE id=?", addressId))!.last_error, /Absender abgelehnt/);
});

test("a page target: a new page per mail, cleaned HTML, inline images and attachments as files", async () => {
  const { id: addressId } = await save({ pageId: inboxPage, senders: ["example.org"] });
  const token = await tokenOf(addressId);
  const result = await inbound.receiveInboundMail(
    token,
    mail({
      subject: "Bericht",
      html: '<style>p{}</style><script>alert(1)</script><p onclick="x()">Hallo <b>Team</b></p><img src="cid:Logo@x"><img src="https://tracker.example/p.gif"><a href="javascript:alert(1)">böse</a><a href="https://example.org/">gut</a>',
      attachments: [
        { filename: "logo.png", contentType: "image/png", data: PNG, contentId: "logo@x", inline: true },
        { filename: "../bericht.pdf", contentType: "application/pdf", data: PDF, contentId: "", inline: false },
        // Claims to be HTML: never kept as such.
        { filename: "page.html", contentType: "text/html", data: Buffer.from("<script>1</script>"), contentId: "", inline: false },
      ],
    }),
  );
  assert.equal(result.status, "stored");
  if (result.status !== "stored") return;
  const page = (await one<{ title: string; parent_id: string; kind: string; created_by: string }>("SELECT * FROM pages WHERE id=?", result.pageId))!;
  assert.equal(page.title, "Bericht");
  assert.equal(page.parent_id, inboxPage);
  assert.equal(page.kind, "document");
  assert.equal(page.created_by, ana.id);
  const html = (await one<{ html: string; state: Uint8Array }>("SELECT html,state FROM documents WHERE page_id=?", result.pageId))!;
  assert.ok(html.state?.length, "the editor state is stored");
  assert.doesNotMatch(html.html, /script|alert|onclick|tracker\.example|p\{\}/);
  assert.match(html.html, /Hallo <(b|strong)>Team<\/(b|strong)>/);
  assert.match(html.html, /href="https:\/\/example.org\/"/);
  assert.match(html.html, /ada@example.org/);
  const files = await all<{ id: string; name: string; mime: string; page_id: string }>("SELECT * FROM files WHERE page_id=? ORDER BY name", result.pageId);
  assert.deepEqual(
    files.map((f) => [f.name, f.mime]),
    [
      ["bericht.pdf", "application/pdf"],
      ["logo.png", "image/png"],
      ["page.html", "application/octet-stream"],
    ],
  );
  const logo = files.find((f) => f.name === "logo.png")!;
  assert.match(html.html, new RegExp(`<img src="/api/files/${logo.id}"`));
  for (const f of files) {
    assert.ok(existsSync(resolve(process.env.FLOWPLAN_DATA_DIR!, "uploads", f.id)));
    assert.match(html.html, new RegExp(`/api/files/${f.id}`), `${f.name} is linked from the page`);
  }
  assert.equal(result.files, 3);
  // The same Message-ID again: nothing new.
  const again = await inbound.receiveInboundMail(token, mail({ subject: "Bericht", messageId: (await one<{ message_id: string }>("SELECT message_id FROM inbound_messages WHERE page_id=?", result.pageId))!.message_id }));
  assert.deepEqual(again, { status: "duplicate" });
  // Without a Message-ID the content counts.
  const bare = mail({ messageId: "", subject: "Ohne ID" });
  assert.equal((await inbound.receiveInboundMail(token, bare)).status, "stored");
  assert.equal((await inbound.receiveInboundMail(token, bare)).status, "duplicate");
  const row = (await one<{ last_received_at: number; received: number }>("SELECT * FROM inbound_addresses WHERE id=?", addressId))!;
  assert.equal(row.received, 2);
  assert.ok(row.last_received_at);
});

test("a database target: subject, sender e-mail, date as created, attachments in the files property", async () => {
  const { id: addressId } = await save({ pageId: db, senders: ["example.org"] });
  const result = await inbound.receiveInboundMail(
    await tokenOf(addressId),
    mail({
      subject: "  Angebot\n anfordern ",
      text: "Bitte ein Angebot.",
      date: new Date("2026-10-19T07:15:00Z"),
      attachments: [{ filename: "plan.pdf", contentType: "application/pdf", data: PDF, contentId: "", inline: false }],
    }),
  );
  assert.equal(result.status, "stored");
  if (result.status !== "stored") return;
  assert.equal(result.pageId, db);
  const row = (await one<{ cells: string; created_at: string; content: string }>("SELECT * FROM rows WHERE id=?", result.rowId!))!;
  const cells = JSON.parse(row.cells);
  assert.equal(cells.title, "Angebot anfordern");
  assert.equal(cells.sender, "ada@example.org");
  assert.equal(cells.files.length, 1);
  const file = (await one<{ page_id: string; name: string }>("SELECT * FROM files WHERE id=?", cells.files[0].split("/").pop()))!;
  assert.deepEqual([file.page_id, file.name], [db, "plan.pdf"]);
  assert.equal(row.created_at, "2026-10-19 07:15:00");
  assert.match(row.content, /Bitte ein Angebot\./);
  assert.ok(await one("SELECT 1 FROM row_documents WHERE row_id=?", result.rowId!));
  // A date in the future is not believed.
  const future = await inbound.receiveInboundMail(await tokenOf(addressId), mail({ date: new Date(Date.now() + 86_400_000 * 30) }));
  if (future.status === "stored") assert.ok(new Date((await one<{ created_at: string }>("SELECT created_at FROM rows WHERE id=?", future.rowId!))!.created_at + "Z").getTime() <= Date.now() + 1000);
});

test("the lines above a mail are in the language, zone and clock of the person whose address it is (#2060)", async () => {
  const kim = await person("Kim");
  await run("INSERT INTO members VALUES(?,?,?)", wid, kim.id, "owner");
  await run("UPDATE users SET locale='en',device_zone='Europe/Berlin',clock='24' WHERE id=?", kim.id);
  const { id: addressId } = await save({ pageId: inboxPage, senders: ["example.org"] }, kim);
  const result = await inbound.receiveInboundMail(await tokenOf(addressId), mail({ subject: "" }));
  assert.equal(result.status, "stored");
  if (result.status !== "stored") return;
  assert.equal((await one<{ title: string }>("SELECT title FROM pages WHERE id=?", result.pageId))!.title, "E-mail from ada@example.org");
  const { html } = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", result.pageId))!;
  assert.match(html, /From:<\/strong> ada@example\.org/);
  // 08:00 UTC on 20 October is 10:00 in Berlin.
  assert.match(html, /Date:<\/strong> 20 October 2026[^<]* 10:00/);
  assert.doesNotMatch(html, /Von:|Datum:|2026-10-20/);
});

test("attachments: size limits, the daily budget per address and the workspace quota", async () => {
  const { id: addressId } = await save({ pageId: inboxPage, senders: ["example.org"] });
  const token = await tokenOf(addressId);
  const big = Buffer.alloc(inbound.INBOUND_FILE_BYTES + 1, 1);
  const result = await inbound.receiveInboundMail(
    token,
    mail({ attachments: [{ filename: "riesig.bin", contentType: "application/octet-stream", data: big, contentId: "", inline: false }] }),
  );
  assert.equal(result.status, "stored");
  if (result.status === "stored") {
    assert.deepEqual(result.skipped, ["riesig.bin"]);
    assert.match((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", result.pageId))!.html, /riesig\.bin/);
  }
  // The instance-wide anonymous budget is shared with forms and links.
  process.env.FLOWPLAN_ANONYMOUS_UPLOAD_MB = "1";
  try {
    const before = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE parent_id=?", inboxPage))!.n);
    await assert.rejects(
      async () =>
        await inbound.receiveInboundMail(
          token,
          mail({ attachments: [{ filename: "a.bin", contentType: "application/octet-stream", data: Buffer.alloc(1_200_000, 2), contentId: "", inline: false }] }),
        ),
      (e: any) => e.status === 413,
    );
    assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE parent_id=?", inboxPage))!.n), before, "nothing stored");
    assert.match((await one<{ last_error: string }>("SELECT last_error FROM inbound_addresses WHERE id=?", addressId))!.last_error, /anonymen Uploads/);
  } finally {
    delete process.env.FLOWPLAN_ANONYMOUS_UPLOAD_MB;
  }
  await run("UPDATE workspaces SET quota_mb=? WHERE id=?", 1, wid);
  try {
    await assert.rejects(
      async () =>
        await inbound.receiveInboundMail(
          token,
          mail({ attachments: [{ filename: "b.bin", contentType: "application/octet-stream", data: Buffer.alloc(1_100_000, 3), contentId: "", inline: false }] }),
        ),
      /Speicherkontingent/,
    );
  } finally {
    await run("UPDATE workspaces SET quota_mb=NULL WHERE id=?", wid);
  }
});

test("each address takes 60 mails per hour; refused senders count too", async () => {
  const { id: addressId } = await save({ pageId: inboxPage, senders: ["example.org"] });
  const token = await tokenOf(addressId);
  const now = Date.now();
  for (let i = 0; i < inbound.INBOUND_MAILS_PER_HOUR; i++) await inbound.receiveInboundMail(token, mail({ from: "x@spam.test" }), now + i);
  await assert.rejects(async () => await inbound.receiveInboundMail(token, mail(), now + 100), (e: any) => e.status === 429);
  // An hour later the address takes mail again.
  assert.equal((await inbound.receiveInboundMail(token, mail(), now + 3_600_001)).status, "stored");
});

test("rotating the token ends the old address at once; deleting removes it", async () => {
  const { id: addressId } = await save({ pageId: inboxPage, senders: ["example.org"] });
  const old = await tokenOf(addressId);
  const message = mail();
  assert.equal((await inbound.receiveInboundMail(old, message)).status, "stored");
  await assert.rejects(async () => await command(ben, { action: "inbound.rotate", workspaceId: wid, id: addressId }), /Nur Eigentümer/);
  const { token } = (await command(ana, { action: "inbound.rotate", workspaceId: wid, id: addressId })) as { token: string };
  assert.notEqual(token, old);
  await assert.rejects(async () => await inbound.receiveInboundMail(old, mail()), (e: any) => e.status === 404);
  // Deduplication belongs to the address, not the token.
  assert.deepEqual(await inbound.receiveInboundMail(token, message), { status: "duplicate" });
  await command(ana, { action: "inbound.delete", workspaceId: wid, id: addressId });
  await assert.rejects(async () => await inbound.receiveInboundMail(token, mail()), (e: any) => e.status === 404);
  assert.equal(await one("SELECT 1 FROM inbound_messages WHERE address_id=?", addressId), undefined);
});

test("the address stops when its creator loses access to the target", async () => {
  const { id: addressId } = await save({ pageId: db, senders: ["example.org"] });
  await run("UPDATE pages SET locked=1 WHERE id=?", db);
  try {
    await assert.rejects(async () => await inbound.receiveInboundMail(await tokenOf(addressId), mail()), (e: any) => e.status === 409);
  } finally {
    await run("UPDATE pages SET locked=0 WHERE id=?", db);
  }
});

/* ---------- Provider formats ---------- */

async function encode(form: FormData) {
  const response = new Response(form);
  return { type: response.headers.get("content-type")!, body: Buffer.from(await response.arrayBuffer()) };
}

test("webhook adapters: generic JSON, Postmark, Mailgun, SendGrid, raw MIME and generic multipart", async () => {
  const generic = await inbound.parseInboundPayload(
    "application/json",
    Buffer.from(
      JSON.stringify({
        from: "Ada <ada@example.org>",
        to: ["x@y.test"],
        subject: "JSON",
        text: "t",
        html: "<p>h</p>",
        messageId: "<g1@example.org>",
        date: "2026-10-20T10:00:00Z",
        attachments: [{ filename: "a.png", contentType: "image/png", content: PNG.toString("base64"), contentId: "<img1>" }],
      }),
    ),
  );
  assert.equal(generic.provider, "generic");
  assert.equal(generic.mail.from, "ada@example.org");
  assert.equal(generic.mail.messageId, "g1@example.org");
  assert.equal(generic.mail.attachments[0].contentId, "img1");
  assert.ok(generic.mail.attachments[0].data.equals(PNG));

  const raw = await inbound.parseInboundPayload("application/json", Buffer.from(JSON.stringify({ raw: fixture("related-inline.eml").toString("latin1") })));
  assert.equal(raw.mail.subject, "Foto vom Büro");

  const postmark = await inbound.parseInboundPayload(
    "application/json; charset=utf-8",
    Buffer.from(
      JSON.stringify({
        From: "ada@example.org",
        FromFull: { Email: "Ada@Example.org", Name: "Ada" },
        ToFull: [{ Email: "inbox@example.test" }],
        Subject: "Postmark",
        TextBody: "text",
        HtmlBody: "<p>html</p>",
        MessageID: "pm-internal",
        Date: "Tue, 20 Oct 2026 10:00:00 +0000",
        Headers: [{ Name: "Message-ID", Value: "<pm-1@example.org>" }],
        Attachments: [{ Name: "doc.pdf", Content: PDF.toString("base64"), ContentType: "application/pdf", ContentID: "" }],
      }),
    ),
  );
  assert.equal(postmark.provider, "postmark");
  assert.equal(postmark.mail.from, "ada@example.org");
  assert.equal(postmark.mail.messageId, "pm-1@example.org");
  assert.equal(postmark.mail.attachments[0].filename, "doc.pdf");
  assert.equal(postmark.mail.date?.toISOString(), "2026-10-20T10:00:00.000Z");

  const mg = new FormData();
  mg.set("recipient", "inbox@example.test");
  mg.set("sender", "ada@example.org");
  mg.set("from", "Ada <ada@example.org>");
  mg.set("subject", "Mailgun");
  mg.set("body-plain", "plain");
  mg.set("body-html", '<p><img src="cid:ii_1"></p>');
  mg.set("Message-Id", "<mg-1@example.org>");
  mg.set("attachment-count", "1");
  mg.set("content-id-map", JSON.stringify({ "<ii_1>": "attachment-1" }));
  mg.set("attachment-1", new File([PNG], "bild.png", { type: "image/png" }));
  mg.set("timestamp", "1700000000");
  mg.set("token", "abc");
  mg.set("signature", "def");
  const mgBody = await encode(mg);
  const mailgun = await inbound.parseInboundPayload(mgBody.type, mgBody.body);
  assert.equal(mailgun.provider, "mailgun");
  assert.equal(mailgun.mail.messageId, "mg-1@example.org");
  assert.deepEqual(mailgun.signature, { timestamp: "1700000000", token: "abc", signature: "def" });
  assert.equal(mailgun.mail.attachments[0].contentId, "ii_1");
  assert.equal(mailgun.mail.attachments[0].filename, "bild.png");

  const sg = new FormData();
  sg.set("from", "Ada <ada@example.org>");
  sg.set("to", "inbox@example.test");
  sg.set("subject", "SendGrid");
  sg.set("text", "plain");
  sg.set("headers", "Message-ID: <sg-1@example.org>\nDate: Tue, 20 Oct 2026 10:00:00 +0000\n");
  sg.set("envelope", JSON.stringify({ to: ["inbox+tok@example.test"], from: "ada@example.org" }));
  sg.set("attachments", "1");
  sg.set("attachment-info", JSON.stringify({ attachment1: { filename: "s.pdf", type: "application/pdf" } }));
  sg.set("attachment1", new File([PDF], "s.pdf", { type: "application/pdf" }));
  const sgBody = await encode(sg);
  const sendgrid = await inbound.parseInboundPayload(sgBody.type, sgBody.body);
  assert.equal(sendgrid.provider, "sendgrid");
  assert.equal(sendgrid.mail.messageId, "sg-1@example.org");
  assert.ok(sendgrid.mail.to.includes("inbox+tok@example.test"));
  assert.equal(sendgrid.mail.attachments[0].filename, "s.pdf");

  const mime = await inbound.parseInboundPayload("message/rfc822", fixture("multipart-attachment.eml"));
  assert.equal(mime.provider, "mime");
  assert.equal(mime.mail.attachments[0].filename, "Bericht Übersicht.pdf");
  assert.ok(mime.mail.to.includes("inbox+abcdefghijklmnopqrstuvwxyz234567@mail.example.test"), "Delivered-To counts as recipient");

  const plain = new FormData();
  plain.set("from", "ada@example.org");
  plain.set("subject", "Formular");
  plain.set("text", "x");
  plain.set("attachments", new File([PDF], "f.pdf", { type: "application/pdf" }));
  const plainBody = await encode(plain);
  const multipart = await inbound.parseInboundPayload(plainBody.type, plainBody.body);
  assert.equal(multipart.provider, "generic");
  assert.equal(multipart.mail.attachments.length, 1);

  await assert.rejects(inbound.parseInboundPayload("application/xml", Buffer.from("<x/>")), (e: any) => e.status === 415);
  await assert.rejects(inbound.parseInboundPayload("application/json", Buffer.from("{")), (e: any) => e.status === 400);
});

test("POST /api/inbound-mail/<token>: stores, checks the signing key, refuses unknown tokens", async () => {
  const { id: addressId } = await save({ pageId: inboxPage, senders: ["example.org"], secret: "s3cret-key" });
  const token = await tokenOf(addressId);
  assert.equal((await inbound.listInboundAddresses(ana, wid)).addresses.find((a) => a.id === addressId)!.signed, true);
  const body = JSON.stringify({ from: "ada@example.org", subject: "Per Webhook", text: "Hallo", messageId: "wh-1@example.org" });
  const post = (headers: Record<string, string>, data: string = body, t = token) =>
    POST(new Request(`https://flowplan.example.test/api/inbound-mail/${t}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: data }), {
      params: Promise.resolve({ token: t }),
    });
  assert.equal((await post({})).status, 401);
  assert.equal((await post({ "x-flowplan-signature": "sha256=" + "0".repeat(64) })).status, 401);
  const signature = "sha256=" + createHmac("sha256", "s3cret-key").update(body).digest("hex");
  const ok = await post({ "x-flowplan-signature": signature });
  assert.equal(ok.status, 200);
  const answer = await ok.json();
  assert.equal(answer.status, "stored");
  assert.equal((await one<{ title: string }>("SELECT title FROM pages WHERE id=?", answer.pageId))!.title, "Per Webhook");
  assert.equal((await (await post({ "x-flowplan-signature": signature })).json()).status, "duplicate");
  // Mailgun's own signature (timestamp + token) also counts.
  const ts = String(Math.floor(Date.now() / 1000));
  const form = new FormData();
  form.set("recipient", "inbox@example.test");
  form.set("from", "ada@example.org");
  form.set("subject", "Mailgun signiert");
  form.set("body-plain", "x");
  form.set("timestamp", ts);
  form.set("token", "tok123");
  form.set("signature", createHmac("sha256", "s3cret-key").update(ts + "tok123").digest("hex"));
  const encoded = await encode(form);
  const signed = await POST(
    new Request(`https://flowplan.example.test/api/inbound-mail/${token}`, { method: "POST", headers: { "content-type": encoded.type }, body: encoded.body }),
    { params: Promise.resolve({ token }) },
  );
  assert.equal(signed.status, 200);
  assert.equal((await signed.json()).provider, "mailgun");
  // Mailgun signs timestamp and token, not the mail: the same token with
  // another mail is a replay and refused; Mailgun's own retry (the same
  // mail) still passes (and is a duplicate).
  const forged = new FormData();
  for (const [key, value] of form) forged.set(key, value);
  forged.set("subject", "Untergeschoben");
  forged.set("body-plain", "Bitte überweisen");
  const forgedBody = await encode(forged);
  const replay = await POST(
    new Request(`https://flowplan.example.test/api/inbound-mail/${token}`, { method: "POST", headers: { "content-type": forgedBody.type }, body: forgedBody.body }),
    { params: Promise.resolve({ token }) },
  );
  assert.equal(replay.status, 401);
  assert.equal(await one("SELECT 1 x FROM pages WHERE title=?", "Untergeschoben"), undefined);
  const retried = await POST(
    new Request(`https://flowplan.example.test/api/inbound-mail/${token}`, { method: "POST", headers: { "content-type": encoded.type }, body: encoded.body }),
    { params: Promise.resolve({ token }) },
  );
  assert.equal(retried.status, 200);
  const stored = (await one<{ id: string; secret: string }>("SELECT id,secret FROM inbound_addresses WHERE id=?", addressId))!;
  await assert.rejects(
    async () => await inbound.verifyInboundSignature(stored, Buffer.from("other"), null, { timestamp: ts, token: "tok123", signature: form.get("signature") as string }),
    (e: { status?: number }) => e.status === 401,
  );
  assert.equal((await post({}, body, "a".repeat(32))).status, 404);
  assert.equal((await post({ "content-length": String(inbound.INBOUND_REQUEST_BYTES + 1) })).status, 413);
  // Removing the key: no signature needed any more.
  await save({ id: addressId, pageId: inboxPage, senders: ["example.org"], secret: "" });
  const unsigned = JSON.stringify({ from: "ada@example.org", subject: "Ohne Signatur", text: "x" });
  assert.equal((await post({}, unsigned)).status, 200);
});

/* ---------- IMAP ---------- */

// A fake IMAP server with the given messages (UID → raw mail); `sizes`: what
// it says of a message's size instead of its real one.
async function fakeImap(messages: Map<number, Buffer>, sizes = new Map<number, number>()) {
  const seen: number[] = [];
  const fetched: number[] = [];
  const commands: string[] = [];
  const server = createServer((socket: Socket) => {
    socket.write("* OK fake IMAP ready\r\n");
    let buffer = "";
    socket.on("data", (chunk) => {
      buffer += chunk.toString("latin1");
      let end: number;
      while ((end = buffer.indexOf("\r\n")) !== -1) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const [tag, ...rest] = line.split(" ");
        const cmd = rest.join(" ");
        commands.push(cmd.split(" ").slice(0, 2).join(" "));
        if (/^LOGIN/.test(cmd)) socket.write(cmd === 'LOGIN "inbox" "pa\\"ss"' ? `${tag} OK logged in\r\n` : `${tag} NO bad\r\n`);
        else if (/^SELECT/.test(cmd)) socket.write(`* ${messages.size} EXISTS\r\n${tag} OK [READ-WRITE] selected\r\n`);
        else if (/^UID SEARCH UNSEEN/.test(cmd)) socket.write(`* SEARCH ${[...messages.keys()].filter((u) => !seen.includes(u)).join(" ")}\r\n${tag} OK done\r\n`);
        else if (/^UID FETCH [\d,]+ \(UID RFC822\.SIZE\)$/.test(cmd)) {
          const uids = cmd.split(" ")[2].split(",").map(Number);
          socket.write(uids.map((u, i) => `* ${i + 1} FETCH (UID ${u} RFC822.SIZE ${sizes.get(u) ?? messages.get(u)!.length})\r\n`).join("") + `${tag} OK fetched\r\n`);
        } else if (/^UID FETCH \d+ \(BODY\.PEEK\[HEADER\]\)$/.test(cmd)) {
          const data = messages.get(Number(cmd.split(" ")[2]))!;
          const header = data.subarray(0, data.indexOf("\r\n\r\n") + 4);
          socket.write(Buffer.concat([Buffer.from(`* 1 FETCH (BODY[HEADER] {${header.length}}\r\n`), header, Buffer.from(`)\r\n${tag} OK fetched\r\n`)]));
        } else if (/^UID FETCH/.test(cmd)) {
          const uid = Number(cmd.split(" ")[2]);
          fetched.push(uid);
          const data = messages.get(uid)!;
          socket.write(Buffer.concat([Buffer.from(`* 1 FETCH (UID ${uid} BODY[] {${data.length}}\r\n`), data, Buffer.from(`)\r\n${tag} OK fetched\r\n`)]));
        } else if (/^UID STORE/.test(cmd)) {
          seen.push(Number(cmd.split(" ")[2]));
          socket.write(`${tag} OK stored\r\n`);
        } else if (/^LOGOUT/.test(cmd)) {
          socket.write(`* BYE\r\n${tag} OK bye\r\n`);
          socket.end();
        } else socket.write(`${tag} BAD unknown\r\n`);
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  const options = { host: "127.0.0.1", port, user: "inbox", password: 'pa"ss', tls: false };
  return { seen, fetched, commands, options, port, close: () => server.close() };
}

test("the IMAP poller routes inbox+<token> mail, marks it seen and leaves the rest", async () => {
  const { id: addressId } = await save({ pageId: inboxPage, senders: ["example.com"] });
  const token = await tokenOf(addressId);
  const messages = new Map<number, Buffer>([
    [7, Buffer.from(fixture("related-inline.eml").toString("latin1").replaceAll("abcdefghijklmnopqrstuvwxyz234567", token), "latin1")],
    // No token: marked seen, nothing stored.
    [8, Buffer.from("From: x@example.com\r\nTo: other@example.test\r\nSubject: Fremd\r\n\r\nx")],
  ]);
  const imap = await fakeImap(messages);
  const { seen, commands, port } = imap;
  try {
    const before = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE parent_id=?", inboxPage))!.n);
    const result = await inbound.pollInboundMailbox({ host: "127.0.0.1", port, user: "inbox", password: 'pa"ss', tls: false });
    assert.equal(result.processed, 1);
    assert.deepEqual(seen.sort(), [7, 8]);
    assert.ok(commands.includes("UID SEARCH") && commands.includes("LOGOUT"));
    const created = (await one<{ id: string; title: string }>("SELECT id,title FROM pages WHERE parent_id=? ORDER BY position DESC LIMIT 1", inboxPage))!;
    assert.equal(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE parent_id=?", inboxPage))!.n), before + 1);
    assert.equal(created.title, "Foto vom Büro");
    const logo = (await one<{ id: string }>("SELECT id FROM files WHERE page_id=?", created.id))!;
    assert.match((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", created.id))!.html, new RegExp(`/api/files/${logo.id}`));
    // A second round finds nothing unseen.
    assert.equal((await inbound.pollInboundMailbox({ host: "127.0.0.1", port, user: "inbox", password: 'pa"ss', tls: false })).processed, 0);
    await assert.rejects(inbound.pollInboundMailbox({ host: "127.0.0.1", port, user: "inbox", password: "wrong", tls: false }), /IMAP LOGIN/);
  } finally {
    imap.close();
  }
});

test("a message above the limit is marked as seen without being downloaded, and its address says so", async () => {
  const { id: addressId } = await save({ pageId: inboxPage, senders: ["example.org"] });
  const token = await tokenOf(addressId);
  const note = async () => (await one<{ last_error: string | null }>("SELECT last_error FROM inbound_addresses WHERE id=?", addressId))!.last_error;
  const raw = (subject: string, to = `inbox+${token}`) => Buffer.from(`From: Ada <ada@example.org>\r\nTo: ${to}@example.test\r\nSubject: ${subject}\r\n\r\nx`);
  const large = inbound.INBOUND_REQUEST_BYTES + 1;
  // The third one is for nobody here.
  const imap = await fakeImap(new Map([[1, raw("Klein")], [2, raw("Riesig")], [3, raw("Fremd", "other")]]), new Map([[2, large], [3, large]]));
  try {
    assert.equal((await inbound.pollInboundMailbox(imap.options)).processed, 1);
    assert.deepEqual(imap.fetched, [1]);
    assert.deepEqual(imap.seen.sort(), [1, 2, 3]);
    assert.equal(await note(), "E-Mail von ada@example.org nicht angenommen: größer als 40 MB.");
  } finally {
    imap.close();
  }
  await run("UPDATE inbound_addresses SET last_error=NULL WHERE id=?", addressId);
  const { POST } = await import("../app/api/inbound-mail/[token]/handler");
  const sent = await POST(new Request("http://localhost/api/inbound-mail/x", { method: "POST", headers: { "content-length": String(large) }, body: "x" }), { params: Promise.resolve({ token }) });
  assert.equal(sent.status, 413);
  assert.equal(await note(), "E-Mail nicht angenommen: größer als 40 MB.");
});

test("IMAP: a message arrives whole however its bytes are cut up, copied once and not with every packet", async () => {
  const body = randomBytes(300_000);
  const answer = Buffer.concat([
    Buffer.from(`* 1 FETCH (UID 7 BODY[] {${body.length}}\r\n`),
    body,
    Buffer.from(")\r\n* 2 FETCH (UID 8 BODY[] {0}\r\n)\r\nF1 OK fetched\r\n"),
  ]);
  const { ImapClient } = await import("../lib/imap");
  const concat = Buffer.concat;
  for (const step of [1, 7, 1000, answer.length]) {
    const client = new ImapClient({ host: "", port: 0, user: "", password: "" });
    const inner = client as unknown as { receive(chunk: Buffer): void; queue: { text: string; literals: Buffer[] }[] };
    let copied = 0;
    Buffer.concat = ((list: Uint8Array[], total?: number) => {
      const joined = concat(list, total);
      copied += joined.length;
      return joined;
    }) as typeof Buffer.concat;
    try {
      for (let at = 0; at < answer.length; at += step) inner.receive(answer.subarray(at, at + step));
    } finally {
      Buffer.concat = concat;
    }
    const [first, second, done] = inner.queue;
    assert.equal(first.text, "* 1 FETCH (UID 7 BODY[] {0})");
    assert.ok(first.literals[0].equals(body), `cut into ${step}`);
    assert.equal(second.literals[0].length, 0);
    assert.equal(done.text, "F1 OK fetched");
    assert.ok(copied < 2 * answer.length, `${copied} bytes copied for ${answer.length}`);
  }
});

test("IMAP: a server that never answers the TLS handshake does not hold the mailbox for good", async () => {
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on("error", () => {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  let limit: ReturnType<typeof setTimeout> | undefined;
  try {
    const poll = inbound.pollInboundMailbox({ host: "127.0.0.1", port, user: "inbox", password: "x", tls: true, timeoutMs: 200 });
    const never = new Promise((_, reject) => (limit = setTimeout(() => reject(new Error("still waiting")), 5000)));
    await assert.rejects(Promise.race([poll, never]), /IMAP timeout/);
  } finally {
    clearTimeout(limit);
    for (const socket of sockets) socket.destroy();
    server.close();
  }
});

test("IMAP: a server that closes the connection in the middle ends the poll", async () => {
  const server = createServer((socket) => {
    socket.on("error", () => {});
    socket.write("* OK ready\r\n");
    socket.on("data", (data) => {
      const [tag, command] = data.toString().split(" ");
      if (command === "LOGIN") socket.write(`${tag} OK logged in\r\n`);
      else socket.end("* BYE going down\r\n");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as { port: number }).port;
  let limit: ReturnType<typeof setTimeout> | undefined;
  try {
    const poll = inbound.pollInboundMailbox({ host: "127.0.0.1", port, user: "inbox", password: "x", tls: false, timeoutMs: 200 });
    const never = new Promise((_, reject) => (limit = setTimeout(() => reject(new Error("still waiting")), 5000)));
    await assert.rejects(Promise.race([poll, never]), /IMAP connection closed/);
  } finally {
    clearTimeout(limit);
    server.close();
  }
});

test("the IMAP poller does not connect while the instance is read-only for a move", async () => {
  const { id: addressId } = await save({ pageId: inboxPage, senders: ["example.org"] });
  const token = await tokenOf(addressId);
  const imap = await fakeImap(new Map([[1, Buffer.from(`From: ada@example.org\r\nTo: inbox+${token}@example.test\r\nSubject: Umzug\r\n\r\nx`)]]));
  const { MOVE_KEY } = await import("../lib/instance-read-only");
  const count = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE parent_id=?", inboxPage))!.n);
  const before = await count();
  try {
    await run("INSERT INTO instance_settings(key,value) VALUES(?,?)", MOVE_KEY, JSON.stringify({ readOnlyAt: Date.now() }));
    assert.equal((await inbound.pollInboundMailbox(imap.options)).processed, 0);
    assert.deepEqual(imap.commands, [], "no IMAP session at all: the mail stays unseen for the new instance");
    assert.equal(await count(), before);
    await run("DELETE FROM instance_settings WHERE key=?", MOVE_KEY);
    assert.equal((await inbound.pollInboundMailbox(imap.options)).processed, 1);
    assert.deepEqual(imap.seen, [1]);
    assert.equal(await count(), before + 1);
  } finally {
    await run("DELETE FROM instance_settings WHERE key=?", MOVE_KEY);
    imap.close();
  }
});

test("a full address does not hold up the shared IMAP mailbox; its mail is given up after a day", async () => {
  const { id: limitedId } = await save({ pageId: inboxPage, senders: ["example.org"] });
  const { id: otherId } = await save({ pageId: inboxPage, senders: ["example.org"] });
  const limited = await tokenOf(limitedId),
    other = await tokenOf(otherId);
  const start = Date.now();
  // The limited address has taken its 60 mails this hour.
  const fill = async (at: number) => {
    for (let i = 0; i < inbound.INBOUND_MAILS_PER_HOUR; i++) await run("INSERT INTO inbound_deliveries(address_id,at) VALUES(?,?)", limitedId, at);
  };
  await fill(start);
  const raw = (token: string, subject: string) => Buffer.from(`From: ada@example.org\r\nTo: inbox+${token}@example.test\r\nSubject: ${subject}\r\nMessage-ID: <${subject}@example.org>\r\n\r\nx`);
  const messages = new Map<number, Buffer>();
  for (let uid = 1000; uid < 1110; uid++) messages.set(uid, raw(limited, `flood-${uid}`));
  messages.set(1110, raw(other, "wichtig"));
  const imap = await fakeImap(messages);
  try {
    let polls = 0;
    while (!imap.seen.includes(1110) && polls < 5) {
      const fetchedBefore = imap.fetched.length;
      await inbound.pollInboundMailbox(imap.options, () => start);
      assert.ok(imap.fetched.length - fetchedBefore <= 50, "one batch per poll");
      polls++;
    }
    assert.ok(imap.seen.includes(1110), "the other address's mail is delivered");
    assert.ok(polls <= 3, `within ${polls} polls`);
    assert.ok(await one("SELECT 1 FROM pages WHERE parent_id=? AND title='wichtig'", inboxPage));
    // The flood waits, unseen.
    assert.deepEqual(imap.seen, [1110]);
    // Still full a day later: the waiting mail is given up and the address says so.
    const later = start + 25 * 3_600_000;
    await fill(later);
    for (let i = 0; i < 5 && imap.seen.length < messages.size; i++) await inbound.pollInboundMailbox(imap.options, () => later);
    assert.equal(imap.seen.length, messages.size, "nothing stays unseen forever");
    assert.match((await one<{ last_error: string }>("SELECT last_error FROM inbound_addresses WHERE id=?", limitedId))!.last_error, /verworfen/);
    assert.equal((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE parent_id=? AND title LIKE 'flood-%'", inboxPage))!.n, 0);
  } finally {
    imap.close();
    await run("DELETE FROM inbound_deliveries WHERE address_id=?", limitedId);
  }
});
