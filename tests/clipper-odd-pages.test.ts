// A clip of a page whose HTML is odd – empty, white space only, a document
// without a body, a frameset, plain text, an XML or SVG document, a
// selection with only a comment, a <details> as web pages write it (an FAQ:
// no <div> inside, which failed with a 500 "Cannot read properties of null
// (reading 'firstChild')") – is saved (title and link at least) or refused
// with a clear message, never a 500.
import { test } from "node:test";
import { z } from "zod";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-clipper-odd-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { bootstrap } = await import("../modules/api/api");
const { createApiToken } = await import("../modules/auth/api-tokens");
const { POST } = await import("../app/api/clipper/[action]/handler");
const { htmlJson, jsonHtml } = await import("../modules/document-model/document-server");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Odile", "odile@example.test");
const odile: Identity = { id: uid, name: "Odile", email: "odile@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(odile.id, "Clips");
const space = (await bootstrap(odile, wid)).spaces[0].id;
const token = (await createApiToken(odile, { name: "Browser", scope: "clipper" })).token;
const ORIGIN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const INSTANCE = "https://flowplan.example.test";
const URL_ = "https://odd.example/page";

async function post(body: { mode: string; target: { workspaceId: string; spaceId: string }; url: string; title: string; html: string; text?: string }) {
  const response = await POST(
    new Request(`${INSTANCE}/api/clipper/save`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, origin: ORIGIN, "content-type": "application/json", "accept-language": "en" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ action: "save" }) },
  );
  return { status: response.status, data: z.object({ error: z.string().optional(), pageId: z.string().optional() }).parse(await response.json()) };
}

const ODD: [string, string][] = [
  ["empty", ""],
  ["white space", "  \n\t "],
  ["head only", "<html><head></head></html>"],
  ["head with a title", "<html><head><title>T</title></head></html>"],
  ["frameset", '<html><head></head><frameset cols="50%,50%"><frame src="a.html"><frame src="b.html"></frameset></html>'],
  ["plain text", "just some text"],
  ["XML document", '<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Feed</title><item><title>One</title></item></channel></rss>'],
  ["SVG document", '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'],
  ["comment only", "<!-- nothing selected -->"],
  ["doctype only", "<!DOCTYPE html>"],
  ["CDATA", "<![CDATA[ x ]]>"],
  ["processing instruction", '<?xml-stylesheet href="a.css"?>'],
  ["empty elements", "<div><span></span></div><script>x()</script><style>p{}</style>"],
  ["stray closing tags", "</p></div></body></html>"],
  ["template", "<template><p>hidden</p></template>"],
  ["empty table", "<table></table>"],
  ["table without rows", "<table><tbody></tbody></table>"],
  ["empty list", "<ul></ul><ol></ol>"],
  ["empty list item", "<ul><li></li></ul>"],
  ["empty blockquote", "<blockquote></blockquote>"],
  ["empty pre", "<pre></pre>"],
  ["empty details", "<details></details>"],
  ["empty summary", "<details><summary></summary></details>"],
  ["empty heading", "<h1></h1>"],
  ["empty figure", "<figure></figure>"],
  ["empty dl", "<dl><dt></dt><dd></dd></dl>"],
  ["empty table cell", "<table><tr><td></td></tr></table>"],
  ["empty th", "<table><tr><th></th></tr></table>"],
  ["table with caption only", "<table><caption>C</caption></table>"],
  ["nested empty lists", "<ul><li><ul></ul></li></ul>"],
  ["img without src", "<img>"],
  ["hr only", "<hr>"],
  ["br only", "<br>"],
  ["empty details", "<details></details>"],
  ["details with an empty summary", "<details><summary></summary></details>"],
  ["details without a div (an FAQ)", "<details><summary>Question?</summary><p>Answer.</p></details>"],
  ["details with text only", "<details>Only text</details>"],
];

for (const mode of ["page", "selection", "highlight"] as const)
  test(`odd HTML as a clip (${mode}) is saved or refused clearly, never a 500`, async () => {
    const failures: string[] = [];
    for (const [name, html] of ODD)
      for (const text of [undefined, "Some text"]) {
        const saved = await post({ mode, target: { workspaceId: wid, spaceId: space }, url: URL_, title: `Odd ${name}`, html, text });
        if (saved.status === 200) {
          const stored = (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", saved.data.pageId!))?.html || "";
          if (!stored.includes(URL_)) failures.push(`${name}${text ? " + text" : ""}: saved without the link`);
          if (html.includes("Answer.") && mode !== "highlight" && !stored.includes("Answer.")) failures.push(`${name}: saved without its content`);
        } else if (saved.status !== 400) failures.push(`${name}${text ? " + text" : ""}: ${saved.status} ${saved.data.error}`);
      }
    assert.deepEqual(failures, []);
  });

test("a <details> as web pages write it becomes a toggle with its title and content", () => {
  const toggle = (html: string) => jsonHtml(htmlJson(html));
  assert.equal(toggle("<details><summary>Question?</summary><p>Answer.</p></details>"), '<details title="Question?" open="true"><summary>Question?</summary><div><p>Answer.</p></div></details>');
  assert.equal(toggle("<details></details>"), '<details title="Details" open="true"><summary>Details</summary><div><p></p></div></details>');
  assert.equal(toggle("<details>Only <b>text</b></details>"), '<details title="Details" open="true"><summary>Details</summary><div><p>Only <strong>text</strong></p></div></details>');
  // Everything next to the <summary> counts, not only a first <div>.
  assert.equal(toggle("<details><summary>Q</summary><div>A</div><p>more</p></details>"), '<details title="Q" open="true"><summary>Q</summary><div><p>A</p><p>more</p></div></details>');
  // A <summary> further down is not the title.
  assert.equal(toggle("<details><section><summary>inner</summary></section></details>"), '<details title="Details" open="true"><summary>Details</summary><div><p>inner</p></div></details>');
  // Flowplan's own form (nested toggles) is read as before.
  const own = '<details title="T" open="true"><summary>T</summary><div><p>a</p><details title="N" open="true"><summary>N</summary><div><p>n</p></div></details></div></details>';
  assert.equal(toggle(own), own);
});
