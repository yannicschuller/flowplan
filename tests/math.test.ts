import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { htmlState, stateHtml, cleanHtml } from "../modules/document-model/document-server";
import { renderMath, mathError } from "../modules/ui/math-render";
import { MAX_MATH_LENGTH } from "../modules/shared/latex-pattern";
import { ensureCatalog } from "../modules/i18n/i18n-catalogs-server";
import { documentPreview } from "../modules/document-model/document-preview";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { tokenResult } from "./helpers/token-result";
const html =
  '<p>Die Gleichung <span data-math="E = mc^2" class="math-inline">E = mc^2</span> bleibt im Satz.</p><div data-math="\\frac{a}{b}" class="math-block">\\frac{a}{b}</div>';
function roundtrip(source: string) {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(source));
  const result = stateHtml(doc);
  doc.destroy();
  return result;
}
test("inline and block math keep their placement, expressions and surrounding formatting through canonical CRDT serialization", () => {
  const result = roundtrip(html);
  assert.match(
    result,
    /<p>Die Gleichung <span data-math="E = mc\^2" class="math-inline">E = mc\^2<\/span> bleibt im Satz\.<\/p>/,
  );
  assert.match(result, /<div data-math="\\frac\{a\}\{b\}" class="math-block">/);
  assert.equal(roundtrip(result), result);
  const markup = roundtrip(
    '<p><strong>A <span data-math="x &lt; y">x &lt; y</span> B</strong></p>',
  );
  assert.match(markup, /<strong>/);
  assert.match(markup, /data-math="x &lt; y"/);
  assert.equal(
    documentPreview(result).text,
    "Die Gleichung E = mc^2 bleibt im Satz. \\frac{a}{b}",
  );
});
test("math rendering distinguishes inline layout, validates errors and rejects trusted HTML, URLs and unbounded input", () => {
  assert.match(renderMath("x^2", false), /katex-display/);
  assert.doesNotMatch(renderMath("x^2", true), /katex-display/);
  assert.equal(mathError("\\frac{a}{b}", true, "de"), null);
  assert.ok(mathError("\\frac{", true, "de"));
  assert.equal(mathError(" ", true, "de"), "Bitte eine Formel eingeben.");
  assert.equal(mathError("x".repeat(MAX_MATH_LENGTH + 1), true, "de"), "Die Formel darf höchstens 10.000 Zeichen enthalten.");
  assert.equal(mathError("x".repeat(MAX_MATH_LENGTH), true, "de"), null);
  assert.match(
    renderMath("x".repeat(MAX_MATH_LENGTH + 1), true),
    /Formel zu lang/,
  );
  for (const expression of [
    String.raw`\href{javascript:alert(1)}{run}`,
    String.raw`\htmlClass{evil}{test}`,
    String.raw`\includegraphics{https://evil.invalid/x}`,
  ]) {
    const rendered = renderMath(expression, true);
    assert.match(rendered, /katex/, "rendered, not dropped");
    assert.doesNotMatch(rendered, /<a |<img |class="evil"/);
  }
  const imported = cleanHtml(
    '<p><span data-math="&lt;img src=x onerror=alert(1)&gt;" onclick="alert(1)">safe</span></p>',
  );
  assert.doesNotMatch(imported, /onclick=/);
  assert.doesNotMatch(renderMath("<img src=x onerror=alert(1)>", true), /<img/);
});
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-math-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, pageData } = await import("../modules/api/api");
const { exportArchive, importArchive } = await import("../modules/import-export/archive");
const { sharedContent, mutateSharedContent } =
  await import("../modules/publishing/shared-content");
const { replaceRowDocument } = await import("../modules/document-model/row-document");
const uid = id();
await run(
  "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
  uid,
  uid,
  "Math owner",
  "math@test.invalid",
);
const owner: Identity = {
  id: uid,
  name: "Math owner",
  email: "math@test.invalid",
  groups: [],
  isAdmin: false,
  disabled: 0,
  created_at: "",
};
const wid = await createWorkspace(uid, "Math workspace"),
  boot = await bootstrap(owner, wid);
const act = <Input extends { action: string }>(body: Input) => command(owner, body);
const create = async (kind = "document") =>
  createdResult(await act({
    action: "page.create",
    workspaceId: wid,
    spaceId: boot.spaces[0].id,
    title: "Mathematik",
    kind,
  })).id;
const check = async (pid: string) => {
  const data = await pageData(owner, pid);
  assert.ok("html" in data && data.html !== undefined && "state" in data && data.state != null);
  assert.match(data.html, /class="math-inline"/);
  assert.match(data.html, /class="math-block"/);
  assert.match(roundtrip(data.html), /bleibt im Satz/);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Buffer.from(data.state, "base64"));
  assert.match(stateHtml(doc), /data-math="E = mc\^2"/);
  doc.destroy();
};
test("math survives document and record copies, templates, ZIP, restore and permission-checked guest editing", async () => {
  const pid = await create();
  await run(
    "UPDATE documents SET html=?,state=? WHERE page_id=?",
    html,
    htmlState(html),
    pid,
  );
  await check(pid);
  await act({ action: "page.snapshot", pageId: pid });
  await check(createdResult(await act({ action: "page.duplicate", pageId: pid })).id);
  const template = createdResult(await act({
    action: "template.save",
    pageId: pid,
    name: "Math template",
  })).id;
  await check(
    createdResult(await act({
      action: "page.create",
      workspaceId: wid,
      spaceId: boot.spaces[0].id,
      title: "Math from template",
      templateId: template,
    })).id,
  );
  const db = await create("database");
  const row = createdResult(await act({
    action: "row.create",
    pageId: db,
    cells: { title: "Math row" },
  })).id;
  await replaceRowDocument(row, html, uid);
  const dbCopy = createdResult(await act({ action: "page.duplicate", pageId: db })).id;
  const copied = await pageData(owner, dbCopy);
  assert.ok("rows" in copied && copied.rows[0].preview);
  assert.match(copied.rows[0].preview.html, /math-inline/);
  const destination = await createWorkspace(uid, "Math restore");
  const imported = await importArchive(
    owner,
    destination,
    await exportArchive(owner, wid),
  );
  const restored = imported.pageIds[pid];
  await check(restored);
  const snapshot = (await one<{ id: string }>(
    "SELECT id FROM snapshots WHERE page_id=?",
    restored,
  ))!.id;
  await run(
    "UPDATE documents SET html=?,state=? WHERE page_id=?",
    "<p>Changed</p>",
    htmlState("<p>Changed</p>"),
    restored,
  );
  await act({ action: "snapshot.restore", pageId: restored, snapshotId: snapshot });
  await check(restored);
  const read = tokenResult(await act({
    action: "share.create",
    pageId: pid,
    name: "Read math",
    role: "viewer",
  })).token;
  const edit = tokenResult(await act({
    action: "share.create",
    pageId: pid,
    name: "Edit math",
    role: "editor",
  })).token;
  assert.match((await sharedContent(read)).html, /math-inline/);
  const data = await sharedContent(edit);
  const mutation = {
    action: "save",
    pageId: pid,
    version: data.version,
    title: data.title,
    html: html.replaceAll("mc^2", "mc^3"),
  };
  await assert.rejects(
    async () => await mutateSharedContent(read, mutation),
    { status: 403 },
  );
  await mutateSharedContent(edit, mutation);
  assert.match((await sharedContent(read)).html, /mc\^3/);
  assert.match(roundtrip((await sharedContent(read)).html), /math-inline/);
});

test("the formula editor's errors come in the editor's language, the cap written as there", async () => {
  await ensureCatalog("ja");
  const tooLong = "x".repeat(MAX_MATH_LENGTH + 1);
  assert.equal(mathError(" ", true, "en"), "Please enter a formula.");
  assert.equal(mathError(tooLong, true, "en"), "The formula can be at most 10,000 characters long.");
  assert.equal(mathError(" ", true, "ja"), "数式を入力してください。");
  assert.equal(mathError(tooLong, true, "ja"), "数式は最大10,000文字です。");
});
