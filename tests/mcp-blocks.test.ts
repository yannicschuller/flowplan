// Flowplan's own blocks over MCP (#920, lib/markdown-directives.ts,
// lib/mcp-blocks.ts): read_page and get_record write mentions, badges,
// spoilers, link cards, columns, embeds, the table of contents and sub-page
// lists as directives, placeholders for synced, query and linked database
// blocks; writing them back (whole text or one section) keeps every block,
// writing new ones stores the right node – with the writer's rights.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-blocks-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, one, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { identityFromToken } = await import("../lib/auth");
const { command, bootstrap } = await import("../lib/api");
const { identityFromApiToken } = await import("../lib/api-tokens");
const { handleMcpMessage } = await import("../lib/mcp");
const { htmlState } = await import("../lib/document-server");
const { htmlToMarkdown } = await import("../lib/markdown");
const { markdownToHtml } = await import("../lib/markdown-import");
const { parseAttributes, formatAttributes, scanContainer } = await import("../lib/markdown-directives");
import type { Identity } from "../lib/types";

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
async function tokenFor(user: Identity) {
  const { token } = (await command(user, { action: "token.create", name: "MCP", scope: "write" })) as { token: string };
  return (await identityFromApiToken(`Bearer ${token}`))!;
}
let seq = 0;
async function call(user: Identity, name: string, args: Record<string, unknown>) {
  const answer = (await handleMcpMessage(user, { jsonrpc: "2.0", id: ++seq, method: "tools/call", params: { name, arguments: args } })) as unknown as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  return { error: !!answer.result.isError, text: answer.result.content[0].text, parts: answer.result.content.map((c) => c.text) };
}
const ok = async (user: Identity, name: string, args: Record<string, unknown>) => {
  const answer = await call(user, name, args);
  assert.equal(answer.error, false, answer.text);
  return JSON.parse(answer.text);
};
// The page's Markdown as read_page gives it (without the content frame).
async function read(user: Identity, pageId: string) {
  const answer = await call(user, "read_page", { pageId });
  assert.equal(answer.error, false, answer.text);
  const body = /<<<FLOWPLAN-CONTENT-\w+\n([\s\S]*)\nFLOWPLAN-CONTENT-\w+>>>/.exec(answer.parts[0])![1];
  return { markdown: body, ...(JSON.parse(answer.parts[1]) as { revision: string }) };
}
const html = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;

const ana = await person("Ana"),
  ben = await person("Ben"),
  gus = await person("Gus"),
  olga = await person("Olga");
const wid = await createWorkspace(ana.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, gus.id, "editor");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, gus.id);
// Olga is in a workspace of her own.
await createWorkspace(olga.id, "Anderswo");
const team = (await bootstrap(ana, wid)).spaces[0].id;
const act = async (input: Record<string, unknown>, as = ana) => (await command(as, input)) as { id: string };
const secretSpace = (await act({ action: "space.create", workspaceId: wid, name: "Leitung", private: true })).id;
const page = async (title: string, spaceId = team, kind = "document") => (await act({ action: "page.create", workspaceId: wid, spaceId, title, kind })).id;
const sync = async (pageId: string, body: string) => {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(ana, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(body)).toString("base64") });
};
const anaMcp = await tokenFor(ana),
  benMcp = await tokenFor(ben),
  gusMcp = await tokenFor(gus);

const handbook = await page("Handbuch");
await sync(handbook, `<p>Start</p><h2 data-block-id="h-setup">Einrichtung</h2><p>Schritt eins</p>`);
const salaries = await page("Gehälter", secretSpace);
const tasksDb = await page("Aufgaben", team, "database");

test("directive attributes and containers parse and print back", () => {
  assert.deepEqual(parseAttributes(`url="https://a.test/x?y=1&amp;z=2" color=green flag`), { url: "https://a.test/x?y=1&z=2", color: "green", flag: "" });
  assert.equal(parseAttributes("not = valid ="), null);
  const attrs = { title: 'Ein "Titel" & mehr', depth: 3, empty: "" };
  assert.deepEqual(parseAttributes(formatAttributes(attrs).slice(1, -1)), { title: 'Ein "Titel" & mehr', depth: "3" });
  const container = scanContainer("::::columns\n:::column\nA\n:::\n:::column\n```\n::::\n```\n:::\n::::\nnach");
  assert.equal(container?.name, "columns");
  assert.match(container!.body, /```\n::::\n```/);
  assert.equal(container!.raw.endsWith("::::\n"), true);
});

test("without the MCP lookups, directives stay text and the download keeps its form", () => {
  // Imports and the source view do not know directives.
  const plain = markdownToHtml(":badge[Fertig]{color=green}\n\n::toc\n\n![[Handbuch#Einrichtung]]");
  assert.equal(plain.includes("data-status-badge"), false);
  assert.equal(plain.includes("data-toc-block"), false);
  // The human-friendly Markdown of the download.
  const md = htmlToMarkdown(`<p><span data-status-badge="green">Fertig</span> <span data-mention="${ben.id}">@Ben</span></p>`, { url: (u) => u, linked: () => null });
  assert.match(md, /\*\*\[Fertig\]\*\*/);
  assert.match(md, /@Ben/);
});

test("read_page writes every phase-1 block as a directive, and a section round trip keeps them", async () => {
  const doc = await page("Wiki");
  const synced = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Baustein", kind: "document" })).id;
  await sync(
    doc,
    `<h2>Oben</h2>` +
      `<p>Hallo <span data-mention="${ben.id}" class="mention">@Benjamin</span>, Stand <span data-status-badge="green">Fertig</span> und <span data-spoiler="">geheim <strong>fett</strong></span>.</p>` +
      `<p>Siehe <a href="/#page=${handbook}">Handbuch</a>.</p>` +
      `<div data-link-card="https://example.org/a" data-link-title="Beispiel" data-link-provider="example.org" data-link-description="Eine Seite" data-link-image="https://example.org/a.png"></div>` +
      `<div data-columns="true"><div data-column="true" data-width="40"><p>Links</p></div><div data-column="true" data-width="60"><ul><li><p>Rechts</p></li></ul></div></div>` +
      `<div data-toc-block="2"></div><div data-sub-pages='{"depth":2,"sort":"title"}'></div>` +
      `<div data-library-nav='{"book":"${handbook}","view":"covers"}'></div>` +
      `<div data-page-embed="/#page=${handbook}" data-embed-block="h-setup" data-embed-heading="Einrichtung" data-embed-v="1"></div>` +
      `<div data-synced-block="${synced}"></div>` +
      `<div data-query-block='{"v":1,"source":"${tasksDb}"}'></div>` +
      `<div data-linked-database="ld1" data-linked-source="${tasksDb}" data-linked-views="[]"></div>` +
      `<h2>Unten</h2><p>Text</p>`,
  );
  const before = await html(doc);
  const { markdown, revision } = await read(benMcp, doc);
  assert.match(markdown, new RegExp(`:mention\\[Benjamin\\]\\{user=${ben.id}\\}`));
  assert.match(markdown, /:badge\[Fertig\]\{color=green\}/);
  assert.match(markdown, /:spoiler\[geheim \*\*fett\*\*\]/);
  assert.match(markdown, /::linkcard\[Beispiel\]\{url=https:\/\/example\.org\/a provider=example\.org description="Eine Seite" image=https:\/\/example\.org\/a\.png\}/);
  assert.match(markdown, /::::columns\n:::column\{width=40\}\nLinks\n:::\n:::column\{width=60\}\n- Rechts\n:::\n::::/);
  assert.match(markdown, /::toc\{depth=2\}/);
  assert.match(markdown, /::subpages\{depth=2 sort=title\}/);
  assert.match(markdown, new RegExp(`::library\\{book=${handbook} view=covers\\}`));
  assert.match(markdown, new RegExp(`::embed\\[Handbuch\\]\\{page=${handbook} section=h-setup heading=Einrichtung\\}`));
  assert.match(markdown, new RegExp(`::synced\\{id=${synced}\\}`));
  assert.match(markdown, /::query\{mode=items\}/);
  assert.match(markdown, new RegExp(`::database\\[Aufgaben\\]\\{id=ld1 source=${tasksDb}\\}`));
  // The section with all of them back as it was: nothing changes.
  const section = markdown.slice(markdown.indexOf("## Oben"), markdown.indexOf("## Unten"));
  await ok(benMcp, "update_page", { pageId: doc, section: "Oben", markdown: section, revision });
  assert.equal((await read(benMcp, doc)).markdown, markdown);
  const after = await html(doc);
  for (const part of [`data-mention="${ben.id}"`, "@Benjamin", 'data-status-badge="green"', "data-spoiler", 'data-link-card="https://example.org/a"', 'data-link-image="https://example.org/a.png"', 'data-width="40"', 'data-toc-block="2"', "data-sub-pages", "data-library-nav", 'data-embed-block="h-setup"', `data-synced-block="${synced}"`, "data-query-block", 'data-linked-database="ld1"'])
    assert.ok(after.includes(part), part);
  assert.equal(after, before);
  // The whole text written back keeps them too; a change next to them as well.
  await ok(benMcp, "update_page", { pageId: doc, markdown: markdown.replace(/^# Wiki\n\n/, "").replace("Text", "Neuer Text") });
  assert.equal((await read(benMcp, doc)).markdown, markdown.replace("Text", "Neuer Text"));
});

test("create_page writes each directive as its node", async () => {
  const { id: created } = await ok(benMcp, "create_page", {
    workspaceId: wid,
    spaceId: team,
    title: "Neu",
    markdown: [
      `Für :mention[Wer auch immer]{user=${ana.id}} – :badge[In Arbeit]{color=yellow} :spoiler[Lösung] :mention[Hb]{page=${handbook}}`,
      `::linkcard[Doku]{url="https://docs.example.org/x" image="https://evil.example/track.png"}`,
      "::::columns\n:::column\n# Eins\n:::\n:::column{width=30}\nZwei\n:::\n::::",
      "::toc",
      "::subpages{depth=3 sort=updated}",
      "::recent{scope=workspace limit=5}",
      `::library{shelf=${team}}`,
      "![[Handbuch#Einrichtung]]",
      `::embed{page=${handbook}}`,
      "\\::toc stays text, and so does :unknown[x]",
    ].join("\n\n"),
  });
  const stored = await html(created);
  // The name of the person, not the label the client gave.
  assert.match(stored, new RegExp(`<span[^>]*data-mention="${ana.id}"[^>]*>@Ana</span>`));
  assert.match(stored, /data-status-badge="yellow"[^>]*>In Arbeit</);
  assert.match(stored, /data-spoiler[^>]*>Lösung</);
  assert.match(stored, new RegExp(`href="/#page=${handbook}"[^>]*>Hb</a>`));
  assert.match(stored, /data-link-card="https:\/\/docs\.example\.org\/x"/);
  assert.match(stored, /data-link-title="Doku"/);
  // A new outside picture is not taken over.
  assert.equal(stored.includes("evil.example"), false);
  assert.match(stored, /data-columns[^>]*><div[^>]*data-column[^>]*><h1>Eins<\/h1><\/div><div[^>]*data-width="30"/);
  assert.match(stored, /data-toc-block="3"/);
  assert.match(stored, /data-sub-pages="\{&quot;depth&quot;:3,&quot;sort&quot;:&quot;updated&quot;\}"/);
  assert.match(stored, /data-recent-pages="\{&quot;scope&quot;:&quot;workspace&quot;,&quot;limit&quot;:5,&quot;journal&quot;:false\}"/);
  assert.match(stored, new RegExp(`data-library-nav="\\{&quot;shelf&quot;:&quot;${team}&quot;,&quot;view&quot;:&quot;list&quot;\\}"`));
  assert.match(stored, new RegExp(`data-page-embed="/#page=${handbook}"[^>]*data-embed-heading="Einrichtung"`));
  assert.equal(stored.match(/data-page-embed=/g)?.length, 2);
  assert.match(stored, /::toc stays text, and so does :unknown\[x\]/);
  // A mention notifies like one written in the editor.
  assert.ok(await one("SELECT 1 FROM notifications WHERE user_id=? AND kind='mention' AND page_id=?", ana.id, created));
  // And it reads back as written.
  const { markdown } = await read(benMcp, created);
  assert.match(markdown, new RegExp(`:mention\\[Ana\\]\\{user=${ana.id}\\}`));
  assert.match(markdown, /::recent\{scope=workspace limit=5\}/);
});

test("columns: four, and columns in a column written and read back; a third level says why not (#1955)", async () => {
  const four = "::::columns\n" + ["Eins", "Zwei", "Drei", "Vier"].map((x) => `:::column\n${x}\n:::\n`).join("") + "::::";
  const inner = "::::columns\n:::column{width=30}\nInnen eins\n:::\n:::column{width=70}\nInnen zwei\n:::\n::::";
  const nested = `::::::columns\n:::::column\nOben\n\n${inner}\n:::::\n:::::column\nDaneben\n:::::\n::::::`;
  const { id: created } = await ok(benMcp, "create_page", { workspaceId: wid, spaceId: team, title: "Spalten", markdown: `${four}\n\n${nested}` });
  const stored = (await html(created)).replace(/ (class|data-block-id)="[^"]*"/g, "");
  const box = (...x: string[]) => `<div data-columns="true">${x.map((i) => `<div data-column="true">${i}</div>`).join("")}</div>`;
  assert.ok(stored.includes(box("<p>Eins</p>", "<p>Zwei</p>", "<p>Drei</p>", "<p>Vier</p>")), stored);
  assert.match(stored, /<p>Oben<\/p><div data-columns="true"><div data-width="30" data-column="true"><p>Innen eins<\/p><\/div><div data-width="70" data-column="true"><p>Innen zwei<\/p><\/div><\/div><\/div><div data-column="true"><p>Daneben<\/p>/);
  const { markdown } = await read(benMcp, created);
  assert.ok(markdown.includes(four) && markdown.includes(nested), markdown);
  // Written back: the same.
  await ok(benMcp, "update_page", { pageId: created, markdown: markdown.replace(/^# Spalten\n\n/, "") });
  assert.equal((await read(benMcp, created)).markdown, markdown);
  const deeper = `::::::::columns\n:::::::column\n${nested}\n:::::::\n:::::::column\nX\n:::::::\n::::::::`;
  const third = await call(benMcp, "update_page", { pageId: created, markdown: deeper });
  assert.equal(third.error, true);
  assert.match(third.text, /one level deep/);
  const five = await call(benMcp, "update_page", { pageId: created, markdown: four.replace(/::::$/, ":::column\nFünf\n:::\n::::") });
  assert.match(five.text, /two to four/);
  assert.equal((await read(benMcp, created)).markdown, markdown);
});

test("journal days as mentions: today's entry, other days only when they exist", async () => {
  const journal = await page("Journal", team, "journal");
  void journal;
  const today = new Date().toISOString().slice(0, 10);
  const { id: note } = await ok(anaMcp, "create_page", { workspaceId: wid, spaceId: team, title: "Tag", markdown: `Heute: :mention[x]{date=${today}}` });
  const day = await one<{ id: string; title: string }>("SELECT id,title FROM pages WHERE journal_date=? AND deleted_at IS NULL", today);
  assert.ok(day);
  assert.match(await html(note), new RegExp(`href="/#page=${day!.id}"`));
  const refused = await call(anaMcp, "update_page", { pageId: note, markdown: ":mention[x]{date=1999-01-01}" });
  assert.equal(refused.error, true);
});

test("rights: mentions, embeds and placeholders are checked like in the editor", async () => {
  const doc = await page("Rechte");
  // A page Ben cannot read: no mention, no embed.
  for (const markdown of [`:mention[G]{page=${salaries}}`, `::embed{page=${salaries}}`, "![[Gehälter]]"]) {
    const refused = await call(benMcp, "update_page", { pageId: doc, markdown });
    assert.equal(refused.error, true, markdown);
    assert.match(refused.text, /cannot read it|No page “Gehälter”/);
  }
  assert.equal((await html(doc)).includes(salaries), false);
  // Ana may.
  await ok(anaMcp, "update_page", { pageId: doc, markdown: `::embed{page=${salaries}}` });
  // Someone outside the workspace is no one to mention.
  const outside = await call(benMcp, "update_page", { pageId: doc, markdown: `:mention[O]{user=${olga.id}}` });
  assert.equal(outside.error, true);
  assert.match(outside.text, /cannot mention/);
  // A guest mentions nobody but themselves.
  const guestDoc = await page("Gast");
  const byGuest = await call(gusMcp, "update_page", { pageId: guestDoc, markdown: `:mention[B]{user=${ben.id}}` });
  assert.equal(byGuest.error, true);
  // A placeholder made up or from another page keeps nothing.
  const fake = await call(benMcp, "update_page", { pageId: doc, markdown: "::synced{keep=0123456789ab}" });
  assert.equal(fake.error, true);
  assert.match(fake.text, /placeholder/);
  // Raw HTML still stays text.
  await ok(benMcp, "update_page", { pageId: doc, markdown: `<span data-mention="${olga.id}">@Olga</span>` });
  assert.equal((await html(doc)).includes("<span data-mention"), false);
  assert.match(await html(doc), /&lt;span data-mention/);
  // Malformed blocks say what is wrong.
  const columns = await call(benMcp, "update_page", { pageId: doc, markdown: "::::columns\n:::column\nNur eine\n:::\n::::" });
  assert.equal(columns.error, true);
  assert.match(columns.text, /two to four/);
  const card = await call(benMcp, "update_page", { pageId: doc, markdown: "::linkcard{url=http://plain.example}" });
  assert.equal(card.error, true);
  assert.match(card.text, /https/);
});

test("get_record and record documents use the same directives", async () => {
  const { id: recordId } = await ok(benMcp, "create_record", {
    databaseId: tasksDb,
    properties: { Aufgabe: "Mit Text" },
    document: `Für :mention[B]{user=${ben.id}} :badge[Neu]{color=blue}`,
  });
  const record = JSON.parse((await call(benMcp, "get_record", { databaseId: tasksDb, recordId })).text) as { document: string };
  assert.match(record.document, new RegExp(`:mention\\[Ben\\]\\{user=${ben.id}\\} :badge\\[Neu\\]\\{color=blue\\}`));
});

// #1932: files shown in the page.
test("file blocks and outside embeds survive read_page and update_page; ::file shows an uploaded file", async () => {
  const doc = await page("Arbeitsblätter");
  const file = async (name: string, mime: string, pageId = doc) => {
    const fid = id();
    await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, pageId, name, mime, 3, ana.id);
    return fid;
  };
  const plain = "application/octet-stream";
  const pdf = await file("58 SST.pdf", "application/pdf"),
    clip = await file("clip.mp4", "video/mp4"),
    video = await file("film.mp4", "video/mp4"),
    audio = await file("ton.mp3", "audio/mpeg"),
    cad = await file("teil.stl", plain),
    web = await file("seite.html", plain),
    sheet = await file("zahlen.csv", "text/csv"),
    office = await file("brief.docx", plain);
  const url = (fid: string) => `/api/files/${fid}`;
  const card = (attr: string, fid: string, name: string, more = "") => `<div ${attr} data-title="${name}"${more}><a href="${url(fid)}">${name}</a></div>`;
  await sync(
    doc,
    `<p>Oben</p>${card(`data-pdf="${url(pdf)}"`, pdf, "58 [SST].pdf", ' data-display="full"')}<video data-clip="true" data-title="Aufnahme" src="${url(clip)}"></video><video src="${url(video)}" style="width: 50%"></video><audio src="${url(audio)}"></audio>${card(`data-model="${url(cad)}"`, cad, "teil.stl")}${card('data-html-file="true"', web, "seite.html")}${card('data-sheet-file="true"', sheet, "zahlen.csv", ' data-display="full"')}${card('data-office-file="true"', office, "brief.docx")}<iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"></iframe><p>Unten</p>`,
  );
  const before = await html(doc);
  for (const part of ["data-pdf", "data-clip", "width:50%", "<audio", "data-model", "data-html-file", "data-sheet-file", "data-office-file", "youtube-nocookie"]) assert.ok(before.includes(part), part);
  const { markdown } = await read(benMcp, doc);
  assert.ok(markdown.includes(`::file[58 \\[SST\\].pdf]{id=${pdf} display=full}`), markdown);
  assert.ok(markdown.includes(`::file{id=${video} width=50}`), markdown);
  assert.ok(markdown.includes(`::file[brief.docx]{id=${office} display=compact}`), markdown);
  const body = markdown.replace(/^# Arbeitsblätter\n\n/, "");
  await ok(benMcp, "update_page", { pageId: doc, markdown: body.replace("Oben", "Neu") });
  const strip = (text: string) => text.replace(/ data-block-id="[^"]*"/g, "");
  assert.equal(strip(await html(doc)), strip(before.replace("Oben", "Neu")));

  // New ones: the block the editor makes of the file, by its type and name.
  const fresh = await page("Neu");
  await ok(benMcp, "update_page", { pageId: fresh, markdown: `Text\n\n::file{id=${pdf}}\n\n::file[Tabelle]{id=${sheet} display=compact}\n\n::file{id=${audio}}\n\n- Punkt\n\n  ::file{id=${office}}` });
  const made = await html(fresh);
  assert.match(made, new RegExp(`data-pdf="${url(pdf)}" data-title="58 SST.pdf"[^>]*data-display="full"`));
  assert.match(made, /data-sheet-file="true" data-title="Tabelle"/);
  // A PDF with all its pages (#2001), written and read back.
  const stacked = await page("Flipcharts");
  await ok(benMcp, "update_page", { pageId: stacked, markdown: `::file{id=${pdf} display=pages}` });
  assert.match(await html(stacked), /class="pdf-block" data-display="pages"/);
  assert.ok((await read(benMcp, stacked)).markdown.includes(`{id=${pdf} display=pages}`));
  assert.match(made, new RegExp(`<audio[^>]*src="${url(audio)}"`));
  assert.match(made, /<li>.*data-office-file/s);

  // Only files the writer may read; no new outside embeds; clear errors.
  const secret = await file("gehalt.pdf", "application/pdf", salaries);
  for (const [markdown, message] of [
    [`::file{id=${secret}}`, /Datei gibt es nicht|does not exist/],
    [`::file{id=${id()}}`, /Datei gibt es nicht|does not exist/],
    ["::file[x.pdf]", /id=/],
    [`::file{id=${pdf} size=3}`, /size/],
    [`::file{id=${pdf} width=33}`, /33/],
    [`::file{id=${sheet} display=pages}`, /PDF/],
    ["::embed{url=https://www.youtube-nocookie.com/embed/abcdefghijk}", /Einbettung|embed/],
  ] as const) {
    const refused = await call(benMcp, "update_page", { pageId: fresh, markdown });
    assert.equal(refused.error, true, markdown);
    assert.match(refused.text, message);
  }
  // One the text holds stays, also for a writer who may not read the file.
  await sync(fresh, card(`data-pdf="${url(secret)}"`, secret, "gehalt.pdf"));
  await ok(benMcp, "update_page", { pageId: fresh, markdown: (await read(benMcp, fresh)).markdown.replace(/^# Neu\n\n/, "") + "\n\nEnde" });
  assert.match(await html(fresh), new RegExp(`data-pdf="${url(secret)}"`));
});
