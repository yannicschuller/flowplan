// Converting imported documents does not hold the server: htmlJson takes
// time in proportion to the document (happy-dom's sibling lookups made long
// lists quadratic – 60,000 paragraphs held the event loop for half a
// minute), page.import and the importers refuse documents beyond the limits
// of modules/import-export/document-limits.ts before converting them, and a long text is
// converted in a worker thread.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { rejectionMessage, rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { Window } from "happy-dom";
import { DOMParser as SchemaParser } from "@tiptap/pm/model";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-document-limits-"));
const { all, one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { bootstrap, command } = await import("../modules/api/api");
const { writeZip } = await import("../modules/import-export/archive");
const { importFromSource } = await import("../modules/import-export/importers");
const { cleanHtml, htmlJson, stateHtml } = await import("../modules/document-model/document-server");
const { documentSchema } = await import("../modules/document-model/document-schema");
const { MAX_DOCUMENT_ELEMENTS, MAX_DOCUMENT_HTML, assertDocumentFits, documentElements, DOCUMENT_TOO_LARGE } = await import("../modules/import-export/document-limits");
const { englishMessage: english } = await import("../modules/i18n/i18n-errors");
const Y = await import("yjs");

async function editor() {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, `t:${uid}`, "Editor", `${uid}@example.test`);
  const user: Identity = { id: uid, name: "Editor", email: `${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
  const workspaceId = await createWorkspace(user.id, "W");
  const spaceId = (await bootstrap(user, workspaceId)).spaces[0].id;
  return { user, workspaceId, spaceId };
}
async function conversionOutcome<T>(conversion: Promise<T>) {
  try {
    return { value: await conversion };
  } catch (error) {
    return { error };
  }
}
// The longest stretch the event loop did not turn while `work` ran.
async function longestGap<T>(work: () => Promise<T>) {
  let gap = 0,
    last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    gap = Math.max(gap, now - last);
    last = now;
  }, 5);
  try {
    const outcome = await conversionOutcome(work());
    return { gap: Math.max(gap, performance.now() - last), ...outcome };
  } finally {
    clearInterval(timer);
  }
}
// V8's full collection without --expose-gc on the test runner's command
// line: with the flag set now, a new context gets its gc().
const collectGarbage = (() => {
  try {
    setFlagsFromString("--expose-gc");
    return z.function().parse(runInNewContext("gc"));
  } catch {
    return () => {};
  }
})();
const pageCount = async (spaceId: string) => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM pages WHERE space_id=?", spaceId))!.n);

test("htmlJson gives what ProseMirror gives on a fresh DOM, also for long lists a parse rule changes", async () => {
  const schema = documentSchema();
  const reference = async (html: string) => {
    const window = new Window();
    const body = window.document.createElement("body");
    body.innerHTML = html;
    try {
      const node = z.custom<Node>((value) => value instanceof window.Node).parse(body);
      return SchemaParser.fromSchema(schema).parse(node).toJSON();
    } finally {
      await window.happyDOM.close();
    }
  };
  const items = Array.from({ length: 150 }, (_, i) =>
    // Directly nested lists (ProseMirror moves them into the item above),
    // text, whitespace and marks between the items.
    i % 7 === 3 ? `<ul><li><p>nested ${i}</p></li></ul>` : i % 11 === 5 ? ` \n ` : `<li><p>item <strong>${i}</strong></p></li>`,
  ).join("");
  const samples = [
    `<ul>${items}</ul>`,
    `<ol>${items}</ol><p>after</p>`,
    Array.from({ length: 200 }, (_, i) => (i % 5 === 0 ? `text ${i} <em>inline</em>` : i % 9 === 0 ? "<hr>" : `<p>p${i}</p>`)).join(""),
    `<p>${Array.from({ length: 300 }, (_, i) => `w${i} <a href="https://example.test/${i}">a</a> `).join("")}</p>`,
    `<table><tbody>${Array.from({ length: 80 }, (_, i) => `<tr><td><p>${i}</p></td><td><p>x</p></td></tr>`).join("")}</tbody></table>`,
    `<blockquote>${"<p>q</p>".repeat(100)}</blockquote>`,
  ];
  for (const html of samples) assert.deepEqual(htmlJson(cleanHtml(html)), await reference(cleanHtml(html)));
  // The shared DOM is used again: the next call is not disturbed by the last.
  assert.deepEqual(htmlJson("<p>a</p><p>b</p>"), await reference("<p>a</p><p>b</p>"));
});

test("the limits count elements in one pass", () => {
  assert.equal(documentElements("<p>a</p><ul><li>b</li></ul> 1 < 2 &lt;x"), 3);
  assert.equal(documentElements("<p>w</p>".repeat(MAX_DOCUMENT_ELEMENTS + 100)), MAX_DOCUMENT_ELEMENTS + 1, "counted only up to one past the limit");
  assert.doesNotThrow(() => assertDocumentFits("<p>w</p>".repeat(MAX_DOCUMENT_ELEMENTS)));
  assert.throws(() => assertDocumentFits("<p>w</p>".repeat(MAX_DOCUMENT_ELEMENTS + 1)), (e: { status?: number; message?: string }) => e.status === 413 && e.message === DOCUMENT_TOO_LARGE);
  assert.throws(() => assertDocumentFits(`<p>${"w".repeat(MAX_DOCUMENT_HTML)}</p>`), { status: 413 });
  assert.match(english(DOCUMENT_TOO_LARGE), /^The document is too large for one page/);
});

test("page.import of 60,000 paragraphs is refused without holding the event loop, and makes no page", async () => {
  const { user, workspaceId, spaceId } = await editor();
  const before = await pageCount(spaceId);
  const content = "w\n\n".repeat(60_000);
  const { gap, error } = await longestGap(() => command(user, { action: "page.import", workspaceId, spaceId, title: "Huge", format: "markdown", content }));
  assert.equal(rejectionStatus(error), 413);
  assert.equal(rejectionMessage(error), DOCUMENT_TOO_LARGE);
  assert.ok(gap < 250, `event loop held for ${gap.toFixed(0)} ms`);
  assert.equal(await pageCount(spaceId), before);
  // As text and as HTML alike.
  await assert.rejects(command(user, { action: "page.import", workspaceId, spaceId, title: "Huge", format: "text", content: "w\n".repeat(60_000) }), { status: 413 });
  await assert.rejects(command(user, { action: "page.import", workspaceId, spaceId, title: "Huge", format: "html", content: "<p>w</p>".repeat(60_000) }), { status: 413 });
  assert.equal(await pageCount(spaceId), before);
});

test("page.import of a long real text still works (converted off the request thread)", async () => {
  const { user, workspaceId, spaceId } = await editor();
  const content = `---\ntags: [book]\n---\n# Chapter\n\n${Array.from({ length: 3000 }, (_, i) => `Paragraph ${i} with **bold** text.`).join("\n\n")}\n\n- [ ] a task\n`;
  const { gap, value, error } = await longestGap(() => command(user, { action: "page.import", workspaceId, spaceId, title: "Book", format: "markdown", content }));
  assert.ok(error === undefined, "Unexpected conversion failure");
  const pageId = createdResult(value).id;
  assert.ok(gap < 1000, `event loop held for ${gap.toFixed(0)} ms`);
  const doc = await one<{ html: string; state: Uint8Array }>("SELECT html,state FROM documents WHERE page_id=?", pageId);
  assert.match(doc!.html, /<h1>Chapter<\/h1>/);
  assert.doesNotMatch(doc!.html, /tags: \[book\]/, "the frontmatter became the page's tags");
  const ydoc = new Y.Doc();
  Y.applyUpdate(ydoc, new Uint8Array(doc!.state));
  const html = stateHtml(ydoc);
  assert.match(html, /Paragraph 2999 with <strong>bold<\/strong> text\./);
  assert.equal(html.match(/<p>Paragraph \d+/g)?.length, 3000);
  // A short one stays on the request thread, as before.
  const short = createdResult(await command(user, { action: "page.import", workspaceId, spaceId, title: "Short", format: "text", content: "one\ntwo" }));
  assert.equal((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", short.id))!.html, "<p>one</p><p>two</p>");
});

// An Obsidian vault of a single note that embeds a PDF over and over.
const vault = (note: string) =>
  writeZip(
    new Map<string, Buffer>([
      [".obsidian/app.json", Buffer.from("{}")],
      ["A.md", Buffer.from(note)],
      ["a.pdf", Buffer.from("%PDF-1.4\n%%EOF\n")],
    ]),
  );

test("an import whose note embeds a file 50,000 times is refused without holding the event loop", async () => {
  const { user, workspaceId, spaceId } = await editor();
  const before = await pageCount(spaceId);
  const bytes = await vault(`start ${"w ![[a.pdf]] ".repeat(50_000)}\n`);
  assert.ok(bytes.length < 4000, "a few kilobytes of ZIP");
  const { gap, error } = await longestGap(() => importFromSource(user, workspaceId, spaceId, { name: "V.zip", bytes }));
  assert.equal(rejectionStatus(error), 413);
  assert.match(rejectionMessage(error), /^„A“ ist zu umfangreich für eine Seite/);
  assert.match(english(rejectionMessage(error)), /^“A” is too large for one page/);
  assert.ok(gap < 250, `event loop held for ${gap.toFixed(0)} ms`);
  assert.equal(await pageCount(spaceId), before);
});

test("an import of a note with many embeds within the limits keeps the event loop turning", async () => {
  const { user, workspaceId, spaceId } = await editor();
  const bytes = await vault(`start ${"w ![[a.pdf]] ".repeat(3000)}\n\n${"para\n\n".repeat(3000)}`);
  const { gap, value, error } = await longestGap(() => importFromSource(user, workspaceId, spaceId, { name: "V.zip", bytes }));
  assert.ok(error === undefined, "Unexpected conversion failure");
  assert.ok(gap < 1000, `event loop held for ${gap.toFixed(0)} ms`);
  assert.ok(value);
  const pageId = value.rootIds[0];
  const rows = await all<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId);
  // Each embed splits its paragraph: closed before the PDF block, opened after.
  const html = rows[0].html;
  assert.equal(html.match(/<div data-pdf="/g)?.length, 3000);
  assert.equal(html.match(/<\/p><div data-pdf="[^"]+" data-title="a\.pdf"[^>]*>.*?<\/div><p>w/g)?.length, 2999, "the last embed ends its paragraph");
  assert.equal(html.match(/<p>para<\/p>/g)?.length, 3000);
});

// Last: it leaves a large heap behind, whose collection would count as
// a gap of the tests above.
test("htmlJson's time grows in proportion to the number of blocks", () => {
  // Eight conversions of 8,000 blocks against one of 64,000: the same work
  // when the time is linear, and the two measurements about as long. They
  // take turns, so a busy runner (six test files at a time) slows both alike;
  // before, the short runs of 8,000 blocks found quiet moments that runs of
  // seconds could not (on CI 8,000 blocks 506 ms, 64,000 blocks 6171 ms:
  // 12.2 times, where a quiet machine gives 7–9.5). The time counted is the
  // process's CPU time (the collector's threads included), not the wall
  // clock, which also counts the time other processes had the core; and each
  // measurement starts on a collected heap, not on the garbage of the last.
  const smallHtml = "<p>w</p>".repeat(8000),
    largeHtml = "<p>w</p>".repeat(64000);
  const cpuTime = (work: () => void) => {
    collectGarbage();
    const start = process.cpuUsage();
    work();
    const { user, system } = process.cpuUsage(start);
    return (user + system) / 1000;
  };
  htmlJson(smallHtml);
  htmlJson(largeHtml);
  let small = Infinity,
    large = Infinity;
  // The bound lies between the two: a busy runner has shown 1.47 on linear
  // code (its large heap shares the memory with five other test files), the
  // square starts at 1.75. Above it, more rounds look for a quiet moment;
  // they do not help code that really is slower.
  const linear = () => large < small * 1.5;
  for (let i = 0; i < 3 || (i < 6 && !linear()); i++) {
    small = Math.min(small, cpuTime(() => Array.from({ length: 8 }, () => htmlJson(smallHtml))));
    large = Math.min(large, cpuTime(() => htmlJson(largeHtml)));
  }
  // The same time, give or take (1.1–1.2 here, also next to other test
  // files). The square showed as 1.75–2 times (14–16 times the time for
  // eight times the blocks, 64,000 blocks over 5 s instead of 2); happy-dom's
  // own sibling lookup and removal back in place give 2 to 2.4.
  assert.ok(linear(), `8 × 8,000 blocks ${small.toFixed(0)} ms, 64,000 blocks ${large.toFixed(0)} ms of CPU time`);
});
