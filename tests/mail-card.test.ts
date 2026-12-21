// Mail cards in pages (docs/specs/mail.md "Mail cards", modules/document-model/mail-card.ts):
// the stored reference tells no more than the card shows (account id, UID,
// hashes), the block survives the document's HTML cleaning and the editor's
// schema, the Markdown export is a quote with subject, sender and date, and
// POST /api/mail/card appends it only for people who may write the page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonValue } from "../modules/shared/json-value";
import type { mailCardFor } from "../modules/document-model/mail-card";
import { createdResult } from "./helpers/created-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mail-card-"));
process.env.APP_URL = "https://flowplan.example.test";
const ORIGIN = "https://flowplan.example.test";
const { run, one, id } = await import("../modules/platform/db");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { command, bootstrap } = await import("../modules/api/api");
const card = await import("../modules/document-model/mail-card");
const { htmlToMarkdown } = await import("../modules/document-model/markdown");
const { cleanHtml, htmlJson, jsonHtml } = await import("../modules/document-model/document-server");
const stored = (html: string) => ({ html: jsonHtml(htmlJson(cleanHtml(html))) });
const handler = await import("../app/api/mail/card/handler");

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return { id: uid, cookie: `flowplan_session=${token}`, identity: (await identityFromToken(token))! };
}

const MAIL: Parameters<typeof mailCardFor>[0] = {
  account: "abc123xyz",
  folder: "Kunden/Geheimprojekt",
  uid: 4711,
  messageId: "<1234.secret-host@mail.example.org>",
  subject: "Angebot für Q3",
  from: "Ben Beispiel <ben@example.org>",
  date: new Date("2026-03-04T10:20:30Z"),
  excerpt: null,
};

test("the reference: hashes instead of folder and Message-ID, checked attributes", async () => {
  const attrs = await card.mailCardFor(MAIL);
  assert.equal(attrs.account, "abc123xyz");
  assert.equal(attrs.uid, 4711);
  assert.match(attrs.folder, /^[0-9a-f]{16}$/);
  assert.match(attrs.message, /^[0-9a-f]{16}$/);
  assert.equal(attrs.excerpt, "", "no excerpt unless chosen");
  assert.equal(attrs.date, "2026-03-04T10:20:30.000Z");
  // Neither the folder's name nor the Message-ID's host is stored.
  const stored = JSON.stringify(attrs) + card.mailCardHtml(attrs, { noSubject: "(ohne Betreff)" });
  for (const secret of ["Geheimprojekt", "secret-host", "1234."]) assert.ok(!stored.includes(secret), secret);
  // Hashes are bound to the account.
  assert.equal(attrs.folder, await card.mailCardHash("abc123xyz", "folder", "Kunden/Geheimprojekt"));
  assert.notEqual(attrs.folder, await card.mailCardHash("other1", "folder", "Kunden/Geheimprojekt"));
  assert.notEqual(attrs.folder, await card.mailCardHash("abc123xyz", "message", "Kunden/Geheimprojekt"));
  // The excerpt only when asked for, cut, one line.
  const withExcerpt = await card.mailCardFor({ ...MAIL, excerpt: card.mailExcerpt("Hallo Anna,\n\nhier das Angebot.\n> zitierter Text\n" + "x".repeat(400)) });
  assert.ok(withExcerpt.excerpt.startsWith("Hallo Anna, hier das Angebot."));
  assert.ok(!withExcerpt.excerpt.includes("zitierter"));
  assert.ok(withExcerpt.excerpt.length <= card.MAIL_CARD_EXCERPT_MAX);
  // Broken references are refused.
  for (const bad of [{ account: "ALL CAPS" }, { folder: "Kunden" }, { uid: 0 }, { uid: 2 ** 33 }, { message: "<x@y>" }])
    assert.equal(card.mailCardAttrs({ ...attrs, ...bad }), null, JSON.stringify(bad));
  assert.equal(card.mailCardAttrs({ ...attrs, date: "yesterday" })!.date, "");
  assert.equal(card.mailCardAttrs({ ...attrs, subject: "a\u0000b\nc" })!.subject, "a b c");
});

test("HTML and Markdown: the block survives cleaning, exports as a quote", async () => {
  const attrs = await card.mailCardFor({ ...MAIL, excerpt: "Kurz: <b>Preis</b> steht." });
  const html = card.mailCardHtml(attrs, { noSubject: "(ohne Betreff)" });
  // Through the document's cleaning and schema (what a stored page keeps).
  const { html: kept } = stored(html);
  assert.match(kept, /data-mail-card="abc123xyz"/);
  assert.match(kept, new RegExp(`data-mail-folder="${attrs.folder}"`));
  assert.match(kept, /data-mail-uid="4711"/);
  assert.ok(kept.includes("<p>Kurz: &lt;b&gt;Preis&lt;/b&gt; steht.</p>"), "the excerpt stays text");
  // A pasted card with a script or a bad reference does not become a card.
  const { html: evil } = stored(`<div data-mail-card="abc" data-mail-folder="nothex" data-mail-uid="1"><script>alert(1)</script>x</div>`);
  assert.ok(!evil.includes("data-mail-card") && !evil.includes("<script"));
  const md = htmlToMarkdown(kept, { url: (u) => u, linked: () => null });
  assert.equal(
    md.trim(),
    ["> **Mail: Angebot für Q3**", "> Von: Ben Beispiel \\<ben@example.org\\> · Datum: 2026-03-04 10:20 UTC", ">", "> Kurz: \\<b\\>Preis\\</b\\> steht."].join("\n"),
  );
});

test("API: appends the card for writers only, 404 while the mail client is off", async () => {
  const anna = await person("Anna");
  const vera = await person("Vera");
  const olga = await person("Olga");
  const wid = await createWorkspace(anna.id, "Team");
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'viewer')", wid, vera.id);
  const space = (await bootstrap(anna.identity, wid)).spaces[0].id;
  const pageId = createdResult(await command(anna.identity, { action: "page.create", workspaceId: wid, spaceId: space, title: "Notizen", kind: "document" })).id;
  const attrs = await card.mailCardFor(MAIL);
  const post = async (who: { cookie: string }, body: JsonValue) => {
    const res = await handler.POST(new Request(`${ORIGIN}/api/mail/card`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, cookie: who.cookie }, body: JSON.stringify(body) }));
    return res.status;
  };
  assert.equal(await post(anna, { pageId, card: attrs }), 404);
  await saveInstanceSettings({ mailClient: true });
  assert.equal(await post(anna, { pageId, card: { ...attrs, folder: "INBOX" } }), 400);
  assert.equal(await post(vera, { pageId, card: attrs }), 403);
  assert.equal([403, 404].includes(await post(olga, { pageId, card: attrs })), true);
  assert.equal(await post(anna, { pageId, card: attrs }), 200);
  const page = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
  assert.match(page, /data-mail-card="abc123xyz"/);
  assert.match(page, /Angebot für Q3/);
  for (const secret of ["Geheimprojekt", "secret-host"]) assert.ok(!page.includes(secret));
});
