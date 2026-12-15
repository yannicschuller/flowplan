// Text and highlight colours over MCP (#1101): read_page writes them as
// bracketed spans ([text]{.highlight-red}, [text]{color=#123456}),
// update_page reads the same, so a read → write round trip keeps every
// mark – the same HTML, not 55 highlights turned into 99 without colour.
// Only palette names and "#rrggbb" give a colour; anything else is text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-colors-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { command, bootstrap } = await import("../modules/api/api");
const { identityFromApiToken } = await import("../modules/auth/api-tokens");
const { handleMcpMessage } = await import("../modules/mcp/mcp");
const { htmlState } = await import("../modules/document-model/document-server");
const { htmlToMarkdown } = await import("../modules/document-model/markdown");
const { parseSpanAttributes } = await import("../modules/document-model/markdown-directives");
// Highlights and text colours as the Notion importers write them.
const { colored } = await import("../modules/import-export/importers/notion-html");
import type { Identity } from "../modules/shared/types";

async function person(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  const token = randomBytes(16).toString("hex");
  await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(token).digest("hex"), uid, "[]", Date.now() + 3600_000);
  return (await identityFromToken(token))!;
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
// The page's Markdown as read_page gives it, without the title heading.
async function read(user: Identity, pageId: string) {
  const answer = await call(user, "read_page", { pageId });
  assert.equal(answer.error, false, answer.text);
  const body = /<<<FLOWPLAN-CONTENT-\w+\n([\s\S]*)\nFLOWPLAN-CONTENT-\w+>>>/.exec(answer.parts[0])![1];
  return { markdown: body.replace(/^# [^\n]*\n\n/, ""), ...(JSON.parse(answer.parts[1]) as { revision: string }) };
}
const html = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
const marks = (text: string) => [...text.matchAll(/<mark\b([^>]*)>/g)].map((m) => /background-color:\s*(#[0-9a-f]{6})/i.exec(m[1])?.[1] ?? "plain");
const tally = (list: string[]) => Object.fromEntries([...new Set(list)].sort().map((c) => [c, list.filter((x) => x === c).length]));

const ana = await person("Ana");
const wid = await createWorkspace(ana.id, "Team");
const team = (await bootstrap(ana, wid)).spaces[0].id;
const { token } = (await command(ana, { action: "token.create", name: "MCP", scope: "write" })) as { token: string };
const mcp = (await identityFromApiToken(`Bearer ${token}`))!;
const page = async (title: string) => ((await command(ana, { action: "page.create", workspaceId: wid, spaceId: team, title, kind: "document" })) as { id: string }).id;
const sync = async (pageId: string, body: string) => {
  const generation = String((await one<{ generation: string }>("SELECT generation FROM documents WHERE page_id=?", pageId))!.generation);
  await run("UPDATE documents SET state=NULL,html='' WHERE page_id=?", pageId);
  await command(ana, { action: "document.sync", workspaceId: wid, pageId, generation, update: Buffer.from(htmlState(body)).toString("base64") });
};

const GRAY = { color: "gray", background: true } as const,
  RED = { color: "red", background: true } as const,
  GREEN = { color: "green", background: true } as const;
const hl = (html: string, color: typeof GRAY | typeof RED | typeof GREEN) => colored(html, color);
// The reporter's page (Notion API import): 55 highlights, 20 grey, 8 red,
// 27 green, next to and inside bold, italic, links, code, text colours,
// line breaks and bold text that ends with a space.
const grayParagraph = (i: number) =>
  `<p>Start ${hl("Anfang ", GRAY)}${hl("<strong>fett</strong>", GRAY)}${hl(" weiter", GRAY)} und ${hl("<strong>Wichtig: </strong>", GRAY)}danach <span style="color: #e03131">rot ${i}</span>.</p>`;
const redParagraph = (i: number) =>
  `<p><a href="https://example.org/${i}">${hl("Link", RED)}</a>${hl(" rot", RED)} – ${hl("erste Zeile", RED)}<br>${hl("<em>zweite</em>", RED)} x<sup>2</sup> <span style="color: #123456">eigene Farbe</span></p>`;
const greenParagraph = (i: number) =>
  `<p>Und ${hl("<strong><em>beides</em></strong>", GREEN)}${hl(" <code>code</code>", GREEN)} <s>weg ${i}</s></p>`;
const reporterPage = [
  ...Array.from({ length: 5 }, (_, i) => grayParagraph(i)),
  ...Array.from({ length: 2 }, (_, i) => redParagraph(i)),
  ...Array.from({ length: 9 }, (_, i) => greenParagraph(i)),
].join("");

test("a round trip keeps every highlight and text colour: the same HTML, 55 highlights stay 55", async () => {
  const doc = await page("Notion-Import");
  await sync(doc, reporterPage);
  const before = await html(doc);
  assert.deepEqual(tally(marks(before)), { "#c3eecb": 27, "#e2e1dd": 20, "#ffcaca": 8 });
  const { markdown, revision } = await read(mcp, doc);
  assert.doesNotMatch(markdown, /<mark>/);
  // One span per run of text with the same colours, other marks inside.
  assert.match(markdown, /\[Anfang \*\*fett\*\* weiter\]\{\.highlight-gray\}/);
  assert.match(markdown, /\[\[Link\]\(<https:\/\/example\.org\/0>\) rot\]\{\.highlight-red\}/);
  assert.match(markdown, /\[\*\*\*beides\*\*\* `code`\]\{\.highlight-green\}/);
  // Bold with a space at its end keeps the space inside (no extra mark).
  assert.match(markdown, /\[<strong>Wichtig: <\/strong>\]\{\.highlight-gray\}/);
  assert.match(markdown, /\[rot 0\]\{\.color-red\}/);
  assert.match(markdown, /\[eigene Farbe\]\{color=#123456\}/);
  assert.match(markdown, /x<sup>2<\/sup>/);
  const result = await ok(mcp, "update_page", { pageId: doc, markdown, revision });
  assert.equal(result.warning, undefined);
  const after = await html(doc);
  assert.equal(after, before);
  assert.equal(marks(after).length, 55);
  // And again: nothing drifts.
  const again = await read(mcp, doc);
  assert.equal(again.markdown, markdown);
});

test("palette names and hex colours are written and read back", async () => {
  const doc = await page("Farben");
  await ok(mcp, "update_page", {
    pageId: doc,
    markdown:
      "[rot]{.color-red} [hex]{color=#1A2b3C} [grau]{.highlight-gray} [eigen]{highlight=#abcdef} [beides]{.color-blue .highlight-red} " +
      "[**fett** und [Link](https://example.org)]{.highlight-green} <mark>gelb</mark>",
  });
  const stored = await html(doc);
  assert.match(stored, /<span style="color:\s*#e03131">rot<\/span>/);
  assert.match(stored, /<span style="color:\s*#1a2b3c">hex<\/span>/);
  assert.deepEqual(tally(marks(stored)), { "#abcdef": 1, "#c3eecb": 3, "#e2e1dd": 1, "#ffcaca": 1, plain: 1 });
  const { markdown } = await read(mcp, doc);
  assert.equal(
    markdown.trim(),
    "[rot]{.color-red} [hex]{color=#1a2b3c} [grau]{.highlight-gray} [eigen]{highlight=#abcdef} [beides]{.color-blue .highlight-red} " +
      "[**fett** und [Link](<https://example.org/>)]{.highlight-green} <mark>gelb</mark>",
  );
});

test("anything but a palette name or #rrggbb gives no colour: the text stays, no CSS gets through", async () => {
  assert.deepEqual(parseSpanAttributes(".color-red .highlight-gray"), { color: "#e03131", highlight: "#e2e1dd" });
  assert.deepEqual(parseSpanAttributes('color="red; background:url(x)"'), {});
  assert.equal(parseSpanAttributes("not a span"), null);
  const doc = await page("Ungültig");
  await ok(mcp, "update_page", {
    pageId: doc,
    markdown:
      '[a]{.color-nope} [b]{color=red} [c]{highlight="#fff; background:url(https://evil.test/x)"} [d]{color=#12345g style=x} ' +
      '[e]{.highlight-red onclick=alert(1)} <span style="color: #e03131">f</span> <mark style="background-color: #e2e1dd">g</mark>',
  });
  const stored = await html(doc);
  assert.doesNotMatch(stored, /evil|onclick|<span style|url\(/);
  assert.match(stored, /<p>a b c d <mark style="background-color:\s*#ffcaca">e<\/mark> &lt;span style="color: #e03131"&gt;f&lt;\/span&gt; &lt;mark style="background-color: #e2e1dd"&gt;g<\/p>/);
});

test("formatting Markdown cannot carry is named in update_page's result", async () => {
  const doc = await page("Vorschläge");
  await sync(doc, `<p>Text <span data-suggestion="insert" data-suggestion-id="s1" data-suggestion-author="${ana.id}">neu</span> und ${hl("markiert", RED)}</p>`);
  const { markdown, revision } = await read(mcp, doc);
  const result = await ok(mcp, "update_page", { pageId: doc, markdown, revision });
  assert.match(result.warning, /suggested changes \(1×\)/);
  assert.doesNotMatch(result.warning, /highlight/);
  assert.match(await html(doc), /<mark style="background-color:\s*#ffcaca">markiert<\/mark>/);
});

test("the download's Markdown stays as it was: no spans", () => {
  const md = htmlToMarkdown(`<p>${hl("<strong>Wichtig: </strong>", GRAY)}x <span style="color: #e03131">rot</span></p>`, { url: (u) => u, linked: () => null });
  assert.equal(md.trim(), "<mark>**Wichtig:** </mark>x rot");
});
