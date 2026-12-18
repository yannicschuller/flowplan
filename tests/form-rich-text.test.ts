// Formatted answers with pictures for long text questions (#1269,
// modules/database-model/form-rich-text.ts): the dialect is read and cleaned strictly, the
// form route takes pictures only as this request's uploads, and the answer
// lands in the record's document or in the question's property.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import type { Identity, Row } from "../modules/shared/types";
import {
  cleanRichAnswer,
  FORM_IMAGES_PER_QUESTION,
  parseRichAnswer,
  plainRichAnswers,
  plainToRichAnswer,
  richAnswerHtml,
  richAnswerInline,
  richAnswerPlain,
  richTarget,
  serializeRichAnswer,
} from "../modules/database-model/form-rich-text";
import { diagramPng } from "./helpers/png";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-form-rich-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.SMTP_HOST = "smtp.test.invalid";

test("the dialect reads paragraphs, lists and pictures, and writes them back unchanged", () => {
  const text = "Hallo **fett** und _kursiv_\nzweite Zeile\n\n- eins\n- zwei\n\n1. a\n2. b\n  weiter\n\n![bild.png](/api/files/x)";
  assert.deepEqual(parseRichAnswer(text), [
    { kind: "p", text: "Hallo **fett** und _kursiv_\nzweite Zeile" },
    { kind: "ul", items: ["eins", "zwei"] },
    { kind: "ol", items: ["a", "b\nweiter"] },
    { kind: "img", alt: "bild.png", ref: "/api/files/x" },
  ]);
  assert.equal(serializeRichAnswer(parseRichAnswer(text)), text);
  // A paragraph line that looks like a list or a picture keeps a backslash
  // and reads back as text.
  for (const line of ["- kein Punkt", "1. keine Nummer", "![kein](bild)", "\\- schon mit Backslash", "* Stern"]) {
    const written = plainToRichAnswer(line);
    const blocks = parseRichAnswer(written);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].kind, "p");
    assert.equal(richAnswerPlain(written), line);
  }
});

test("cleaning keeps only the allowed marks, safe links and accepted pictures", () => {
  const dirty = [
    "[ok](https://example.com) [mail](mailto:a@b.c) [bad](javascript:alert(1)) [data](data:text/html,x)",
    "",
    "<script>alert(1)</script> <img src=x onerror=alert(1)>",
    "",
    "![fremd](https://evil.example/x.png)",
    "",
    "![eigen](upload:0)",
    "",
    "![weit](upload:7)",
  ].join("\n");
  const clean = cleanRichAnswer(dirty, (ref) => (ref === "upload:0" ? "/api/files/00000000-0000-4000-8000-000000000000" : null));
  assert.match(clean, /\[ok\]\(https:\/\/example\.com\)/);
  assert.match(clean, /\[mail\]\(mailto:a@b\.c\)/);
  assert.doesNotMatch(clean, /javascript:|data:text/);
  assert.doesNotMatch(clean, /evil\.example|upload:7/);
  assert.match(clean, /!\[eigen\]\(\/api\/files\/0{8}-/);
  const html = richAnswerHtml(clean);
  // No markup gets through: the text is escaped, links are only the safe ones.
  assert.doesNotMatch(html, /<script|<img src=x/);
  assert.match(html, /&#60;script&#62;/);
  assert.match(html, /<img src="\/api\/files\/0{8}-[^"]*" alt="eigen">/);
  assert.match(html, /<a href="https:\/\/example\.com"/);
  // At most FORM_IMAGES_PER_QUESTION pictures.
  const many = Array.from({ length: FORM_IMAGES_PER_QUESTION + 3 }, (_, i) => `![p${i}](upload:${i})`).join("\n\n");
  assert.equal(parseRichAnswer(cleanRichAnswer(many, (ref) => ref)).length, FORM_IMAGES_PER_QUESTION);
});

test("a text property gets inline formatting, lines for lists and links for pictures", () => {
  const value = "**Fehler** beim Login\n\n- Schritt eins\n- Schritt zwei\n\n![screen.png](/api/files/abc)";
  const inline = richAnswerInline(value, (ref) => `https://flowplan.example.test${ref}`);
  assert.equal(inline, "**Fehler** beim Login\n\n• Schritt eins\n• Schritt zwei\n\n[screen.png](https://flowplan.example.test/api/files/abc)");
  assert.equal(richAnswerPlain(value), "Fehler beim Login\n\n• Schritt eins\n• Schritt zwei");
});

test("answers read back (the in-app form's thank-you placeholders) show formatted answers as plain text", () => {
  const fields = [
    { id: "desc", type: "text" as const },
    { id: "notes", type: "text" as const },
    { id: "n", type: "number" as const },
  ];
  const config = { questionStyles: { desc: "long", notes: "long" }, richText: { desc: "document" as const } };
  const shown = plainRichAnswers(fields, config, {
    desc: "**Seit heute** [kaputt](https://example.com)\n\n- eins\n- zwei\n\n1. a\n2. b\n\n![screen.png](/api/files/abc)",
    notes: "*so* wie getippt",
    n: 3,
  });
  assert.deepEqual(shown, { desc: "Seit heute kaputt\n\n• eins\n• zwei\n\n1. a\n2. b", notes: "*so* wie getippt", n: 3 });
});

test("only long text questions with the switch on take formatting", () => {
  const field = { id: "d", type: "text" as const };
  assert.equal(richTarget(field, { questionStyles: { d: "long" }, richText: { d: "document" } }), "document");
  assert.equal(richTarget(field, { questionStyles: { d: "long" }, richText: {} }), undefined);
  assert.equal(richTarget(field, { questionStyles: {}, richText: { d: "property" } }), undefined);
  assert.equal(richTarget({ id: "d", type: "number" as const }, { questionStyles: { d: "long" }, richText: { d: "property" } }), undefined);
});

// The form route as Next.js calls it.
const { id, one, all, run } = await import("../modules/platform/db");
const { command, bootstrap, database } = await import("../modules/api/api");
const { createdResult } = await import("./helpers/created-result");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { formSettings, saveFormSubmission } = await import("../modules/forms/forms");
const route = await import("../app/api/forms/[token]/handler");

const sha = (value: string) => createHash("sha256").update(value).digest("hex");
async function account(name: string) {
  const uid = id(),
    cookie = randomUUID();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", sha(cookie), uid, "[]", Date.now() + 3600_000);
  const user: Identity = { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
  return { user, cookie: `flowplan_session=${cookie}` };
}
const owner = await account("rich-owner"),
  member = await account("rich-member");
const wid = await createWorkspace(owner.user.id, "Service");
const sid = (await bootstrap(owner.user, wid)).spaces[0].id;
await run("INSERT INTO members VALUES(?,?,?)", wid, member.user.id, "viewer");
const act = async (body: Parameters<typeof command>[1]) => await command(owner.user, body);
const dbId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title: "Tickets" })).id;
const d = await database(dbId);
const title = d.fields[0].id;
await act({
  action: "database.update",
  pageId: dbId,
  version: d.version,
  fields: [...d.fields, { id: "desc", name: "Beschreibung", type: "text" }, { id: "steps", name: "Schritte", type: "text" }, { id: "plain", name: "Notiz", type: "text" }],
  views: d.views,
});
const config = (richText: Record<string, string>) => ({
  questionStyles: { desc: "long", steps: "long", plain: "long" },
  richText,
});
await act({ action: "form.update", pageId: dbId, enabled: true, internal: true, anonymous: false, config: config({ desc: "document", steps: "property" }) });
const formToken = (await formSettings(dbId))!.token;
const url = `https://flowplan.example.test/api/forms/${formToken}`;
const ctx = () => ({ params: Promise.resolve({ token: formToken }) });
const session = { cookie: member.cookie, origin: "https://flowplan.example.test" };

async function multipart(cells: Row["cells"], pictures: Record<string, File[]>) {
  const form = new FormData();
  form.set("payload", JSON.stringify({ cells }));
  for (const [key, files] of Object.entries(pictures)) for (const file of files) form.append(`image:${key}`, file);
  const encoded = new Response(form),
    body = Buffer.from(await encoded.arrayBuffer());
  return new Request(url, {
    method: "POST",
    headers: { ...session, "content-type": encoded.headers.get("content-type")!, "content-length": String(body.length) },
    body,
  });
}
const png = () => new File([new Uint8Array(diagramPng(40, 30))], "screen.png", { type: "image/png" });
const rowByTitle = async (text: string) => {
  const rows = await all<{ id: string; cells: string; content: string }>("SELECT id,cells,content FROM rows WHERE page_id=?", dbId);
  const cellsOf = (stored: string): Row["cells"] => JSON.parse(stored);
  const row = rows.find((r) => cellsOf(r.cells)[title] === text);
  assert.ok(row, `row ${text}`);
  return { ...row, cells: cellsOf(row.cells) };
};

test("a formatted answer with a pasted picture becomes the record's document; another into its property", async () => {
  const someone = (await one<{ id: string }>("SELECT id FROM files LIMIT 1"))?.id ?? "00000000-0000-4000-8000-000000000000";
  const response = await route.POST(
    await multipart(
      {
        [title]: "Login kaputt",
        desc: `**Seit heute** geht es nicht.\n\n- Seite öffnen\n- [Hilfe](javascript:alert(1)) lesen\n\n![screen.png](upload:0)\n\n![fremd](/api/files/${someone})\n\n![weg](https://evil.example/x.png)`,
        steps: "1. _Anmelden_\n2. Fehler\n\n![screen.png](upload:0)",
        plain: "*kein* Format",
      },
      { desc: [png()], steps: [png()] },
    ),
    ctx(),
  );
  assert.equal(response.status, 200, await response.clone().text());
  const row = await rowByTitle("Login kaputt");
  // The document: paragraphs, a list and the picture as an image block of
  // a new file of this database; nothing unsafe.
  assert.equal(row.cells.desc, undefined);
  const doc = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", row.id))!.html;
  assert.match(doc, /<strong>Seit heute<\/strong>/);
  assert.match(doc, /<ul><li><p>Seite öffnen<\/p><\/li>/);
  assert.doesNotMatch(doc, /javascript:|evil\.example/);
  const images = [...doc.matchAll(/<img src="\/api\/files\/([0-9a-f-]{36})"/g)].map((m) => m[1]);
  assert.equal(images.length, 1);
  assert.notEqual(images[0], someone);
  const file = await one<{ page_id: string; mime: string }>("SELECT page_id,mime FROM files WHERE id=?", images[0]);
  assert.deepEqual({ ...file }, { page_id: dbId, mime: "image/png" });
  // The property: inline formatting, lines for the list, the picture as a link.
  assert.match(String(row.cells.steps), /^1\. _Anmelden_\n2\. Fehler\n\n\[screen\.png\]\(https:\/\/flowplan\.example\.test\/api\/files\/[0-9a-f-]{36}\)$/);
  // A long question without the switch stays plain text, as before.
  assert.equal(row.cells.plain, "\\*kein\\* Format");
});

test("pictures that are no PNG, JPEG, GIF or WebP are refused, too many as well", async () => {
  const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], "x.svg", { type: "image/svg+xml" });
  const refused = await route.POST(await multipart({ [title]: "SVG", desc: "![x](upload:0)" }, { desc: [svg] }), ctx());
  assert.equal(refused.status, 400);
  const disguised = new File(["<html><script>alert(1)</script></html>"], "x.png", { type: "image/png" });
  assert.equal((await route.POST(await multipart({ [title]: "HTML", desc: "![x](upload:0)" }, { desc: [disguised] }), ctx())).status, 400);
  const many = Array.from({ length: FORM_IMAGES_PER_QUESTION + 1 }, png);
  assert.equal((await route.POST(await multipart({ [title]: "Viele", desc: "Text" }, { desc: many }), ctx())).status, 400);
  assert.equal(await one("SELECT 1 FROM rows WHERE page_id=? AND cells LIKE '%SVG%'", dbId), undefined);
});

test("without uploads a picture reference is dropped, and a draft keeps the text but not its pictures", async () => {
  const body = JSON.stringify({ cells: { [title]: "Nur JSON", desc: "Text\n\n![x](upload:0)\n\n![y](/api/files/00000000-0000-4000-8000-000000000000)" } });
  const response = await route.POST(
    new Request(url, { method: "POST", headers: { ...session, "content-type": "application/json", "content-length": String(body.length) }, body }),
    ctx(),
  );
  assert.equal(response.status, 200);
  const row = await rowByTitle("Nur JSON");
  assert.equal((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", row.id))!.html, "<p>Text</p>");
  const draft = JSON.stringify({ cells: { desc: "**Entwurf**\n\n![x](local:abc)" }, page: 0 });
  const put = await route.PUT(
    new Request(url, { method: "PUT", headers: { ...session, "content-type": "application/json", "content-length": String(draft.length) }, body: draft }),
    ctx(),
  );
  assert.equal(put.status, 200);
  const saved = await one<{ cells: string }>("SELECT cells FROM form_drafts WHERE user_id=?", member.user.id);
  assert.deepEqual(JSON.parse(saved!.cells), { desc: "**Entwurf**" });
});

test("a member's in-app form keeps pictures it uploaded to this database, not others", async () => {
  const own = id(),
    other = id();
  const otherDb = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: sid, kind: "database", title: "Andere" })).id;
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", own, dbId, "a.png", "image/png", 10, owner.user.id);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", other, otherDb, "b.png", "image/png", 10, owner.user.id);
  const saved = await saveFormSubmission(dbId, owner.user, { [title]: "Intern", desc: `Hier\n\n![a](/api/files/${own})\n\n![b](/api/files/${other})` }, true);
  const html = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", saved.id))!.html;
  assert.match(html, new RegExp(`/api/files/${own}`));
  assert.doesNotMatch(html, new RegExp(other));
});

test("several questions into the document each get their name as a heading", async () => {
  await act({ action: "form.update", pageId: dbId, config: config({ desc: "document", steps: "document" }) });
  const saved = await saveFormSubmission(dbId, owner.user, { [title]: "Zwei", desc: "Erstens", steps: "- Zweitens" }, true);
  const html = (await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", saved.id))!.html;
  assert.equal(html, "<h3>Beschreibung</h3><p>Erstens</p><h3>Schritte</h3><ul><li><p>Zweitens</p></li></ul>");
});

test("the customer portal's confirmation e-mail shows a formatted answer as plain text", async () => {
  await run("DELETE FROM mail_queue");
  await act({
    action: "form.update",
    pageId: dbId,
    config: { ...config({ desc: "property" }), portal: true, portalFields: ["desc"], confirmation: { enabled: true, subject: "", message: "" } },
  });
  const body = JSON.stringify({ cells: { [title]: "Portal", desc: "**Fett** und [Link](https://example.com)\n\n- eins\n- zwei" } });
  const response = await route.POST(
    new Request(url, { method: "POST", headers: { ...session, "content-type": "application/json", "content-length": String(body.length) }, body }),
    ctx(),
  );
  assert.equal(response.status, 200, await response.clone().text());
  assert.ok((await response.json()).ticket);
  const mail = (await all<{ recipient: string; text: string; html: string }>("SELECT recipient,text,html FROM mail_queue")).find((m) => m.recipient === member.user.email);
  assert.ok(mail, "confirmation e-mail");
  assert.match(mail.text, /Fett und Link/);
  assert.match(mail.text, /• eins/);
  assert.doesNotMatch(mail.text, /\*\*|\]\(|\\/);
  // The property itself keeps its formatting.
  assert.match(String((await rowByTitle("Portal")).cells.desc), /^\*\*Fett\*\* und \[Link\]\(https:\/\/example\.com\)/);
});
