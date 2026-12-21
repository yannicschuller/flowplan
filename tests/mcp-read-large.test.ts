// MCP read_page on large pages: a long document is parsed in parts (the
// whole of it held gigabytes in happy-dom and ended the worker thread with
// "JS heap out of memory", a 500 in the error log), its Markdown comes in
// parts (offset), a database's records a window at a time (recordOffset,
// recordLimit), and a thread that runs out of memory gives a clear tool
// error instead of a crash.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-large-"));
process.env.APP_URL = "https://flowplan.example.test";
process.env.FLOWPLAN_WORKERS = "1";
const { run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { identityFromToken } = await import("../modules/auth/auth");
const { command } = await import("../modules/api/api");
const { identityFromApiToken } = await import("../modules/auth/api-tokens");
const { handleMcpMessage, READ_PAGE_CHARS, READ_PAGE_RECORDS } = await import("../modules/mcp/mcp");
const { cleanHtml, htmlChunks, htmlJson } = await import("../modules/document-model/document-server");
const pool = await import("../modules/platform/worker-pool");
// Node applies a thread's memory limits (resourceLimits) only when the
// process was not started with --max-old-space-size (NODE_OPTIONS): that
// option wins for every thread.
const limitsApply = ![...process.execArgv, process.env.NODE_OPTIONS ?? ""].some((arg) => /max-old-space-size|max_old_space_size/.test(arg));
const noLimits = limitsApply ? false : "--max-old-space-size is set: the threads' memory limits do not apply";
import type { Identity } from "../modules/shared/types";
import { mcpResult, toolResult, type McpArguments } from "./helpers/mcp-response";
import { createdResult } from "./helpers/created-result";
import { tokenResult } from "./helpers/token-result";
import { z } from "zod";

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const session = randomBytes(16).toString("hex");
await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(session).digest("hex"), uid, "[]", Date.now() + 3600_000);
const ana = (await identityFromToken(session))!;
const { token } = tokenResult(await command(ana, { action: "token.create", name: "MCP", scope: "read" }));
const reader = (await identityFromApiToken(`Bearer ${token}`))!;
const wid = await createWorkspace(uid, "Team");
const space = createdResult(await command(ana, { action: "space.create", workspaceId: wid, name: "Archiv" })).id;
const page = async (title: string, kind = "document") =>
  createdResult(await command(ana, { action: "page.create", workspaceId: wid, spaceId: space, title, kind })).id;

let seq = 0;
async function readPage(user: Identity, args: McpArguments) {
  const call = ++seq;
  const result = mcpResult(await handleMcpMessage(user, { jsonrpc: "2.0", id: call, method: "tools/call", params: { name: "read_page", arguments: args } }), call, toolResult);
  const [text, facts] = result.content.map((c) => c.text);
  return { error: !!result.isError, text, facts: facts ? JSON.parse(facts) : null };
}
// The page's Markdown without the content frame of thirdPartyText.
const body = (text: string) => text.replace(/^\[[^\n]*\]\n<<<FLOWPLAN-CONTENT-\w+\n/, "").replace(/\nFLOWPLAN-CONTENT-\w+>>>$/, "");

// Every kind of top-level block, also HTML that was not cleaned (stray list
// items, text between blocks, an unclosed paragraph).
const block = (i: number) =>
  [
    `<p>Absatz ${i} <strong>fett</strong> <a href="https://example.org/${i}">Link</a></p>`,
    `<h2>Kapitel ${i}</h2>`,
    `<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><p>Aufgabe ${i}</p></li></ul>`,
    `<table><tbody><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td><p>${i}</p></td><td><p>x</p></td></tr></tbody></table>`,
    `<pre><code class="language-js">let a = ${i};\n</code></pre>`,
    `<blockquote><p>Zitat ${i}</p></blockquote>`,
    `<ol><li><p>eins</p><ul><li><p>innen</p></li></ul></li></ol>`,
    `<hr>`,
    `<div data-type="callout"><p>Hinweis ${i}</p></div>`,
    `<li>lose ${i}</li>`,
    `freier Text ${i}`,
    `<p>offen ${i}`,
  ][i % 12];

test("a long HTML text parsed in parts gives the same document as parsed whole", () => {
  const raw = Array.from({ length: 3000 }, (_, i) => block(i)).join("\n");
  for (const html of [raw, cleanHtml(raw)]) {
    const parts = htmlChunks(html, 10_000);
    assert.ok(parts.length > 5, "cut into parts");
    assert.equal(parts.join(""), html);
    assert.ok(isDeepStrictEqual(htmlJson(html, 10_000), htmlJson(html, Infinity)), "same document");
  }
  // Nothing to cut between: one part.
  assert.deepEqual(htmlChunks(`<div>${"<p>x</p>".repeat(5000)}</div>`, 1000).length, 1);
});

test("read_page reads a document too large for a thread's memory as a whole, in parts", { skip: noLimits }, async (t) => {
  // A thread with little memory, as on a small server: the whole document
  // in happy-dom (more than 300 MB for these 0.7 MB of HTML) did not fit
  // and the thread ended ("JS heap out of memory").
  await pool.resetWorkerPool(undefined, { maxOldGenerationSizeMb: 320 });
  t.after(async () => await pool.resetWorkerPool());
  const doc = await page("Protokolle");
  const html = Array.from({ length: 8000 }, (_, i) => `<p>Absatz ${i} mit <strong>fett</strong> und etwas längerem Text, der die Zeile füllt.</p>`).join("");
  await run("UPDATE documents SET html=?,state=NULL WHERE page_id=?", html, doc);
  const first = await readPage(reader, { pageId: doc });
  assert.equal(first.error, false, first.text);
  assert.equal(pool.workerPoolState().completed, 1, "converted in the worker thread");
  const text = z.object({ offset: z.number(), end: z.number(), length: z.number(), nextOffset: z.number() }).parse(first.facts.text);
  assert.equal(text.offset, 0);
  assert.ok(text.length > READ_PAGE_CHARS && text.nextOffset === text.end && text.end <= READ_PAGE_CHARS);
  assert.match(first.text, new RegExp(`Call read_page again with offset=${text.nextOffset} for the rest`));
  assert.match(first.text, /Do not write a part back as the whole text/);
  // The parts follow each other without a gap; the last one has no next.
  const note = /\n\n\[This is part of the text[^\n]*\]$/;
  let markdown = body(first.text).replace(note, "");
  let next: number | undefined = text.nextOffset;
  let calls = 1;
  while (next !== undefined) {
    const part = await readPage(reader, { pageId: doc, offset: next });
    calls++;
    assert.equal(part.error, false, part.text);
    assert.equal(part.facts.text.offset, next);
    markdown += body(part.text).replace(note, "");
    next = part.facts.text.nextOffset;
  }
  assert.equal(calls, Math.ceil(text.length / READ_PAGE_CHARS));
  assert.equal(markdown.length, text.length);
  assert.match(markdown, /^# Protokolle\n\nAbsatz 0 mit \*\*fett\*\*/);
  assert.match(markdown, /Absatz 7999 mit \*\*fett\*\* und etwas längerem Text, der die Zeile füllt\.\n$/);
});

test("a short page comes whole", async () => {
  const short = await page("Kurz");
  const whole = await readPage(reader, { pageId: short });
  assert.equal(whole.error, false);
  assert.equal(whole.facts.text, undefined);
  assert.doesNotMatch(whole.text, /This is part of the text/);
});

test("read_page gives a database's records a window at a time", async () => {
  const db = await page("Tickets", "database");
  for (let i = 0; i < 120; i++) await command(ana, { action: "row.create", pageId: db, cells: { title: `Ticket ${i}` } });
  const first = await readPage(reader, { pageId: db });
  assert.equal(first.error, false, first.text);
  assert.deepEqual(first.facts.records, { total: 120, offset: 0, returned: READ_PAGE_RECORDS, nextRecordOffset: READ_PAGE_RECORDS });
  assert.equal((first.text.match(/<a id="record-/g) || []).length, READ_PAGE_RECORDS);
  assert.match(first.text, new RegExp(`Records 1–${READ_PAGE_RECORDS} of 120\\. Call read_page again with recordOffset=${READ_PAGE_RECORDS}`));
  const last = await readPage(reader, { pageId: db, recordOffset: 100, recordLimit: 50 });
  assert.deepEqual(last.facts.records, { total: 120, offset: 100, returned: 20 });
  assert.equal((last.text.match(/<a id="record-/g) || []).length, 20);
  assert.match(last.text, /Records 101–120 of 120\.\]/);
  const beyond = await readPage(reader, { pageId: db, recordOffset: 500 });
  assert.match(beyond.text, /No records from recordOffset=500 on; the database has 120\./);
  // The properties and views stay in the facts.
  assert.ok(Array.isArray(first.facts.properties) && Array.isArray(first.facts.views));
});

test("a worker thread out of memory gives read_page a clear tool error, not a crash", { skip: noLimits }, async (t) => {
  // The stand-in thread uses up its memory on every Markdown export; Node
  // ends it (ERR_WORKER_OUT_OF_MEMORY).
  await pool.resetWorkerPool(new URL("./helpers/fake-worker.mjs", import.meta.url), { maxOldGenerationSizeMb: 16 });
  t.after(async () => await pool.resetWorkerPool());
  const doc = await page("Riesig");
  const answer = await readPage(reader, { pageId: doc });
  assert.equal(answer.error, true);
  assert.equal(answer.text, "This page is too large to read at once. Open it in Flowplan, or find the passage you need with search.");
  const db = await page("Große Tabelle", "database");
  const refused = await readPage(reader, { pageId: db });
  assert.equal(refused.error, true);
  assert.match(refused.text, /^This database is too large to read at once\. Read fewer records per call with recordLimit/);
});
