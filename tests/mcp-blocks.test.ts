// Flowplan's own blocks over MCP (#920, modules/import-export/markdown-directives.ts,
// modules/mcp/mcp-blocks.ts): read_page and get_record write mentions, badges,
// spoilers, link cards, columns, embeds, the table of contents and sub-page
// lists as directives, placeholders for synced, query and linked database
// blocks; writing them back (whole text or one section) keeps every block,
// writing new ones stores the right node – with the writer's rights.
import { test } from "node:test";
import { z } from "zod";
import { documentFacts, mcpClient, mcpJson, type McpArguments } from "./helpers/mcp-response";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-blocks-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { command, bootstrap } = await import("../modules/api/api");
const { identityFromApiToken } = await import("../modules/auth/api-tokens");
const { handleMcpMessage } = await import("../modules/mcp/mcp");
const { htmlState } = await import("../modules/document-model/document-server");
const { htmlToMarkdown } = await import("../modules/import-export/markdown");
const { markdownToHtml } = await import("../modules/import-export/markdown-import");
const { parseAttributes, formatAttributes, scanContainer } = await import("../modules/import-export/markdown-directives");
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { tokenResult } from "./helpers/token-result";
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
}
async function tokenFor(user: Identity) {
  const { token } = tokenResult(await command(user, { action: "token.create", name: "MCP", scope: "write" }));
  return (await identityFromApiToken(`Bearer ${token}`))!;
}
const { call } = mcpClient(handleMcpMessage);
const ok = async (user: Identity, name: string, args: McpArguments) => {
  const answer = await call(user, name, args);
  assert.equal(answer.error, false);
  return JSON.parse(answer.text);
};
// The page's Markdown as read_page gives it (without the content frame).
async function read(user: Identity, pageId: string) {
  const answer = await call(user, "read_page", { pageId });
  assert.equal(answer.error, false);
  const body = /<<<FLOWPLAN-CONTENT-\w+\n([\s\S]*)\nFLOWPLAN-CONTENT-\w+>>>/.exec(answer.parts[0])![1];
  return { markdown: body, ...mcpJson(answer, documentFacts, 1) };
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
const act = async <Input extends { action: string }>(input: Input, as = ana) => createdResult(await command(as, input));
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
  assert.match(markdown, new RegExp(`::embed\\[Handbuch\\]\\{page=${handbook} section=h-setup heading=Einrichtung\\}`));
  assert.match(markdown, /::synced\{keep=[0-9a-f]{12}\}/);
  assert.match(markdown, /::query\{keep=[0-9a-f]{12}\}/);
  assert.match(markdown, /::database\[Aufgaben\]\{keep=[0-9a-f]{12}\}/);
  // The section with all of them back as it was: nothing changes.
  const section = markdown.slice(markdown.indexOf("## Oben"), markdown.indexOf("## Unten"));
  await ok(benMcp, "update_page", { pageId: doc, section: "Oben", markdown: section, revision });
  assert.equal((await read(benMcp, doc)).markdown, markdown);
  const after = await html(doc);
  for (const part of [`data-mention="${ben.id}"`, "@Benjamin", 'data-status-badge="green"', "data-spoiler", 'data-link-card="https://example.org/a"', 'data-link-image="https://example.org/a.png"', 'data-width="40"', 'data-toc-block="2"', "data-sub-pages", 'data-embed-block="h-setup"', `data-synced-block="${synced}"`, "data-query-block", 'data-linked-database="ld1"'])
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

test("journal days as mentions: today's entry, other days only when they exist", async () => {
  await page("Journal", team, "journal");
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
    assert.match(refused.text, /nicht lesen|Keine Seite „Gehälter“/);
  }
  assert.equal((await html(doc)).includes(salaries), false);
  // Ana may.
  await ok(anaMcp, "update_page", { pageId: doc, markdown: `::embed{page=${salaries}}` });
  // Someone outside the workspace is no one to mention.
  const outside = await call(benMcp, "update_page", { pageId: doc, markdown: `:mention[O]{user=${olga.id}}` });
  assert.equal(outside.error, true);
  assert.match(outside.text, /nicht erwähnen/);
  // A guest mentions nobody but themselves.
  const guestDoc = await page("Gast");
  const byGuest = await call(gusMcp, "update_page", { pageId: guestDoc, markdown: `:mention[B]{user=${ben.id}}` });
  assert.equal(byGuest.error, true);
  // A placeholder made up or from another page keeps nothing.
  const fake = await call(benMcp, "update_page", { pageId: doc, markdown: "::synced{keep=0123456789ab}" });
  assert.equal(fake.error, true);
  assert.match(fake.text, /Platzhalter/);
  const fresh = await call(benMcp, "update_page", { pageId: doc, markdown: "::query" });
  assert.equal(fresh.error, true);
  // Raw HTML still stays text.
  await ok(benMcp, "update_page", { pageId: doc, markdown: `<span data-mention="${olga.id}">@Olga</span>` });
  assert.equal((await html(doc)).includes("<span data-mention"), false);
  assert.match(await html(doc), /&lt;span data-mention/);
  // Malformed blocks say what is wrong.
  const columns = await call(benMcp, "update_page", { pageId: doc, markdown: "::::columns\n:::column\nNur eine\n:::\n::::" });
  assert.equal(columns.error, true);
  assert.match(columns.text, /zwei oder drei/);
  const card = await call(benMcp, "update_page", { pageId: doc, markdown: "::linkcard{url=http://plain.example}" });
  assert.equal(card.error, true);
  assert.match(card.text, /https/);
});

test("tag mentions: the workspace's tags and the page's space's, by their current name", async () => {
  const tag = async (name: string, spaceId: string | null) => {
    const tid = id();
    await run("INSERT INTO page_tags(id,workspace_id,name,created_at,space_id) VALUES(?,?,?,?,?)", tid, wid, name, Date.now(), spaceId);
    return tid;
  };
  const everywhere = await tag("Überall", null),
    here = await tag("Hier", team),
    elsewhere = await tag("Dort", secretSpace);
  const doc = await page("Tags");
  await ok(benMcp, "update_page", { pageId: doc, markdown: `:mention[#Alt]{tag=${everywhere}} :mention[#Alt]{tag=${here}} :mention[#Fremd]{tag=${elsewhere}}` });
  const stored = await html(doc);
  assert.match(stored, new RegExp(`data-tag="${everywhere}"[^>]*>#Überall<`));
  assert.match(stored, new RegExp(`data-tag="${here}"[^>]*>#Hier<`));
  // Another space's tag stays its text.
  assert.equal(stored.includes(elsewhere), false);
  assert.match(stored, /#Fremd/);
});

test("list_workspaces says who is a guest", async () => {
  const workspaceList = z.object({ workspaces: z.array(z.object({ id: z.string(), guest: z.boolean() })) });
  const guestOf = async (user: Identity) =>
    mcpJson(await call(user, "list_workspaces", {}), workspaceList).workspaces.find((w) => w.id === wid)!.guest;
  assert.equal(await guestOf(gusMcp), true);
  assert.equal(await guestOf(benMcp), false);
});

test("get_record and record documents use the same directives", async () => {
  const { id: recordId } = await ok(benMcp, "create_record", {
    databaseId: tasksDb,
    properties: { Aufgabe: "Mit Text" },
    document: `Für :mention[B]{user=${ben.id}} :badge[Neu]{color=blue}`,
  });
  const record = mcpJson(await call(benMcp, "get_record", { databaseId: tasksDb, recordId }), z.object({ document: z.string() }));
  assert.match(record.document, new RegExp(`:mention\\[Ben\\]\\{user=${ben.id}\\} :badge\\[Neu\\]\\{color=blue\\}`));
});
