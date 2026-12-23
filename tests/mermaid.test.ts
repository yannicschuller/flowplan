import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_DIAGRAM,
  diagramSourceError,
  MAX_DIAGRAM_LENGTH,
} from "../lib/mermaid-source";
import {
  htmlState,
  stateHtml,
  escaped,
} from "../lib/document-server";
import { markdownHtml } from "../lib/markdown-import";
import { documentPreview } from "../lib/document-preview";
import type { Identity } from "../lib/types";
const source = DEFAULT_DIAGRAM + '\n  C --> D["Prüfen & abschließen"]';
const html = `<div data-mermaid="${escaped(source)}" class="mermaid-block">${escaped(source).replaceAll("&quot;", '"')}</div>`;
function canonical(input: string) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(input));
  const result = stateHtml(doc);
  doc.destroy();
  return result;
}
test("Mermaid sources preserve syntax and reject resource/configuration injection before rendering", () => {
  assert.equal(diagramSourceError(source), null);
  assert.equal(
    diagramSourceError("sequenceDiagram\n  Alice->>Bob: Hallo"),
    null,
  );
  // Line breaks in labels are Mermaid syntax, not HTML.
  assert.equal(diagramSourceError("flowchart LR\n  A[Erste<br/>Zeile] --> B[x<br>y<br />z]"), null);
  for (const input of [
    "",
    "a".repeat(MAX_DIAGRAM_LENGTH + 1),
    '%%{init: {securityLevel: "loose"}}%%\ngraph LR\nA-->B',
    "---\nconfig:\n theme: dark\n---\ngraph LR\nA-->B",
    'graph LR\nA["<img src=x onerror=alert(1)>"]',
    'graph LR\nA["<br/><script>alert(1)</script>"]',
    'graph LR\nA["<br onclick=alert(1)>"]',
    'graph LR\nA@{ img: "https://example.org/tracker" }',
    "graph LR\nclassDef red fill:url(https://example.org/x)",
    '@import "https://example.org/x"',
  ])
    assert.ok(diagramSourceError(input), input);
});
test("Mermaid nodes roundtrip through HTML/Yjs and Markdown without storing generated SVG", () => {
  assert.equal(canonical(html), html);
  assert.equal(canonical(canonical(html)), html);
  // A mermaid fence becomes a code block showing the diagram (#95).
  const imported = canonical(markdownHtml("```mermaid\n" + source + "\n```"));
  assert.match(imported, /<pre data-code-view="preview"><code class="language-mermaid">/);
  assert.match(imported, /Prüfen &amp; abschließen/);
  assert.doesNotMatch(imported, /<svg|<img|<script/);
  const preview = documentPreview(html);
  assert.ok(preview.hasContent);
  assert.ok(preview.text.includes("Prüfen & abschließen"));
  assert.equal(preview.image, undefined);
  const unsafe = 'graph LR\nA["<script>alert(1)</script>"]';
  assert.doesNotMatch(
    canonical(
      `<div data-mermaid="${escaped(unsafe)}">${escaped(unsafe)}</div>`,
    ),
    /<script/i,
  );
});
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(
  join(tmpdir(), "flowplan-mermaid-"),
);
const { run, id, one } = await import("../lib/db");
const { command, bootstrap, pageData } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { exportArchive, importArchive } = await import("../lib/archive");
const { sharedContent, mutateSharedContent } =
  await import("../lib/shared-content");
const { replaceRowDocument } = await import("../lib/row-documents");
const uid = id();
await run(
  "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
  uid,
  uid,
  "Diagram owner",
  "diagram@test.invalid",
);
const owner: Identity = {
  id: uid,
  name: "Diagram owner",
  email: "diagram@test.invalid",
  groups: [],
  isAdmin: false,
  disabled: 0,
  created_at: "",
};
const wid = await createWorkspace(uid, "Diagrams"),
  boot = await bootstrap(owner, wid);
const act = async (body: Record<string, unknown>): Promise<any> => await command(owner, body);
const create = async (kind = "document", extra = {}) =>
  (await act({
    action: "page.create",
    workspaceId: wid,
    spaceId: boot.spaces[0].id,
    title: "Diagram fixture",
    kind,
    ...extra,
  })).id as string;
test("diagram sources survive copies, templates, records, archives and snapshots with guest rights enforced", async () => {
  const host = await create();
  await run(
    "UPDATE documents SET html=?,state=? WHERE page_id=?",
    html,
    htmlState(html),
    host,
  );
  const check = async (page: string) =>
    assert.equal(((await pageData(owner, page)) as any).html, html);
  await check((await act({ action: "page.duplicate", pageId: host })).id);
  await check(
    await create("document", {
      templateId: (await act({
        action: "template.save",
        pageId: host,
        name: "Diagram",
      })).id,
    }),
  );
  await act({ action: "page.snapshot", pageId: host });
  const database = await create("database"),
    row = (await act({
      action: "row.create",
      pageId: database,
      cells: { title: "Diagram entry" },
    })).id;
  await replaceRowDocument(row, html, uid);
  assert.equal(
    (
      (await pageData(
        owner,
        (await act({ action: "page.duplicate", pageId: database })).id,
      )) as any
    ).rows[0].preview.html,
    html,
  );
  const destination = await createWorkspace(uid, "Restored diagrams");
  const restored = await importArchive(
    owner,
    destination,
    await exportArchive(owner, wid),
  );
  await check(restored.pageIds[host]);
  const snapshot = (await one<{ id: string }>(
    "SELECT id FROM snapshots WHERE page_id=?",
    restored.pageIds[host],
  ))!.id;
  await run(
    "UPDATE documents SET html=?,state=? WHERE page_id=?",
    "<p>changed</p>",
    htmlState("<p>changed</p>"),
    restored.pageIds[host],
  );
  await act({
    action: "snapshot.restore",
    pageId: restored.pageIds[host],
    snapshotId: snapshot,
  });
  await check(restored.pageIds[host]);
  const token = (await act({
    action: "share.create",
    pageId: host,
    role: "editor",
    name: "Edit diagrams",
  })).token;
  const read = (await act({
    action: "share.create",
    pageId: host,
    role: "viewer",
    name: "View diagrams",
  })).token;
  const data = await sharedContent(token),
    change = {
      action: "save",
      pageId: host,
      title: data.title,
      version: data.version,
      html: html.replaceAll("Idee", "Start"),
    };
  await assert.rejects(async () => await mutateSharedContent(read, change), /erlaubt/);
  await mutateSharedContent(token, change);
  assert.match((await sharedContent(read)).html, /Start/);
  assert.doesNotMatch((await sharedContent(read)).html, /<svg|<img/);
});
