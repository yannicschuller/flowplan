// Still pictures of Flowlets, and Flowlets in copies, templates and imports
// (#1318, modules/document-model/flowlet-snapshot.ts, modules/flowlets/flowlet-snapshots.ts,
// modules/document-model/flowlet-copy.ts): who may take one, what a tree may hold, what
// visitors get and what never leaves with a page.
import { z } from "zod";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Field, Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { tokenResult } from "./helpers/token-result";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-flowlet-snapshots-"));
process.env.APP_URL = "https://app.example.org";
const { id, one, all, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, database, pageData } = await import("../modules/api/api");
const { writeZip, readZip, exportArchive, importArchive } = await import("../modules/import-export/archive");
const { saveInstanceSettings } = await import("../modules/instance/instance-settings");
const flowlets = await import("../modules/flowlets/flowlets");
const tree = await import("../modules/document-model/flowlet-snapshot");
const { saveFlowletSnapshot, flowletSnapshots, MAX_FLOWLET_SNAPSHOTS } = await import("../modules/flowlets/flowlet-snapshots");
const { pluginBlocks, templateFlowlets } = await import("../modules/document-model/flowlet-copy");
const { flowletMessageSchema, flowletPermissionError } = await import("../modules/flowlets/flowlet-protocol");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { publicDocumentHtml } = await import("../modules/publishing/public-document");
const { publicTree } = await import("../modules/publishing/publication");
const { publicationSearch } = await import("../modules/publishing/public-site");
const { sharedContent, mutateSharedContent } = await import("../modules/publishing/shared-content");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { exportDocx } = await import("../modules/import-export/export-docx");
const { cleanHtml, stateHtml } = await import("../modules/document-model/document-server");

async function person(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const as = (who: Identity, more: Partial<Identity>): Identity => ({ ...who, ...more });
async function fails<T>(fn: () => T, status: number, message?: RegExp) {
  await assert.rejects(
    async () => fn(),
    (error: { status?: number; name?: string; message?: string }) =>
      (error.status === status || (status === 400 && error.name === "ZodError")) && (!message || message.test(error.message || "")),
  );
}
const owner = await person("sn-owner"),
  editor = await person("sn-editor"),
  viewer = await person("sn-viewer"),
  stranger = await person("sn-stranger");
const wid = await createWorkspace(owner.id, "Still pictures");
for (const [who, role] of [[editor, "editor"], [viewer, "viewer"]] as const) await run("INSERT INTO members VALUES(?,?,?)", wid, who.id, role);
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
type Patch = z.core.$loose["in"];
const create = async (title: string, extra: Patch = {}) =>
  createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title, kind: "document", ...extra })).id;

const dir = "examples/flowlet-tasks";
const manifest = JSON.parse(readFileSync(join(dir, "flowplan-plugin.json"), "utf8"));
const upload = async (patch: Patch = {}) => {
  const files = new Map(readdirSync(dir).map((name) => [name, readFileSync(join(dir, name))]));
  files.set("flowplan-plugin.json", Buffer.from(JSON.stringify({ ...manifest, ...patch })));
  return await flowlets.uploadFlowlet(owner, { workspaceId: wid, zip: await writeZip(files) });
};
const flowlet = await upload();
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const STATE = "STATE-SECRET",
  TEXT = "TEXT-SECRET",
  PICTURE = "Order <b>now</b> & \"later\"";
const attr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const blockHtml = (blockId: string, bindings: Patch | null, extra = "", pluginId = flowlet.id) =>
  `<div data-block-id="${blockId}" data-plugin="${pluginId}" data-plugin-type="tasks" data-plugin-label="Task list" data-plugin-data="${attr(JSON.stringify({ note: STATE }))}"${bindings ? ` data-plugin-bindings="${attr(JSON.stringify(bindings))}"` : ""}${extra} class="plugin-block">${TEXT}</div>`;
const setHtml = async (pageId: string, html: string) => {
  const { storedDocument } = await import("../modules/document-model/document-server");
  const stored = storedDocument(html);
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", stored.html, stored.state, pageId);
};
const htmlOf = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;
const bindingsOf = (html: string) => pluginBlocks(cleanHtml(html)).map((b) => /data-plugin-bindings="([^"]*)"/.exec(b.tag)?.[1]?.replace(/&quot;/g, '"') ?? null);
const pictures = async (pageId: string) => (await all("SELECT id FROM flowlet_snapshots WHERE page_id=?", pageId)).length;

const db = await create("Tasks", { kind: "database" });
{
  const d = await database(db);
  const fields: Field[] = [
    { id: "title", name: "Title", type: "text" },
    { id: "done", name: "Done", type: "checkbox" },
  ];
  await command(owner, { action: "database.update", pageId: db, version: d.version, fields, views: d.views });
}
const binding = { tasks: { database: db, properties: { title: "title", done: "done" } } };
const doc = await create("Page");
await setHtml(doc, `<p>Before</p>${blockHtml("block-1", binding)}<p>After</p>`);
await command(editor, { action: "flowlet.approve", pluginId: flowlet.id, hash: flowlet.hash, pageId: doc });
const good = { parts: [{ type: "text", text: PICTURE }, { type: "table", columns: ["A|B", "<i>"], rows: [["=1+1", 2]] }, { type: "bars", unit: "h", items: [{ label: "Mo", value: 3 }] }, { type: "image", src: PNG, alt: "A chart" }] };
const save = (who: Identity, extra: Patch = {}) =>
  saveFlowletSnapshot(who, { pluginId: flowlet.id, pageId: doc, blockId: "block-1", blockType: "tasks", snapshot: good, ...extra });

test("the tree: only plain parts, no unknown keys, no SVG, no address, limits", () => {
  assert.ok(tree.parseFlowletSnapshot(good));
  const image = (src: string) => ({ parts: [{ type: "image", src, alt: "" }] });
  const huge = Buffer.from(PNG.split(",")[1], "base64");
  huge.writeUInt32BE(50_000, 16);
  for (const bad of [
    null,
    "<b>x</b>",
    { parts: [] },
    { parts: [{ type: "html", html: "<script>" }] },
    { parts: [{ type: "text", text: "x", onclick: "y" }] },
    { parts: [{ type: "text", text: "x" }], html: "x" },
    { parts: [{ type: "text", text: "x", tone: "red" }] },
    { parts: [{ type: "bars", items: [{ label: "x", value: -1 }] }] },
    { parts: [{ type: "bars", items: [{ label: "x", value: Infinity }] }] },
    { parts: Array.from({ length: tree.MAX_SNAPSHOT_PARTS + 1 }, () => ({ type: "text", text: "x" })) },
    { parts: Array.from({ length: 40 }, () => ({ type: "text", text: "x".repeat(4000) })) },
    { parts: Array.from({ length: tree.MAX_SNAPSHOT_IMAGES + 1 }, () => ({ type: "image", src: PNG, alt: "" })) },
    image("data:image/svg+xml;base64,PHN2Zy8+"),
    image("https://evil.example/x.png"),
    image("javascript:alert(1)"),
    image(`data:image/png;base64,${Buffer.from("<svg onload=alert(1)>".padEnd(60)).toString("base64")}`),
    image(PNG.replace("image/png", "image/jpeg")),
    image(`${PNG}" onerror="x`),
    image(`data:image/png;base64,${huge.toString("base64")}`),
  ])
    assert.equal(tree.parseFlowletSnapshot(bad), null, JSON.stringify(bad)?.slice(0, 80));
  const cleaned = tree.parseFlowletSnapshot({ parts: [{ type: "text", text: "a\u0000b\u202ec\ud800d" }] })!;
  assert.deepEqual(cleaned.parts[0], { type: "text", text: "abcd" });
});

test("the figure escapes every text", () => {
  const evil = '"><img src=x onerror=alert(1)>';
  const snapshot = tree.parseFlowletSnapshot({
    parts: [
      { type: "text", text: evil },
      { type: "heading", text: evil },
      { type: "list", items: [{ text: evil, items: [{ text: evil }] }] },
      { type: "table", columns: [evil], rows: [[evil]] },
      { type: "bars", title: evil, unit: "<b>", items: [{ label: evil, value: 1 }] },
      { type: "image", src: PNG, alt: evil },
    ],
  });
  const words = { only: "Only in Flowplan", taken: (d: string) => d };
  for (const html of [
    tree.snapshotFigure({ name: evil, snapshot, day: "2026-01-01", words }),
    tree.snapshotFigure({ name: evil, snapshot: null, day: "", words }),
    tree.snapshotDocumentHtml({ name: evil, snapshot, day: "2026-01-01", words, image: () => null }),
    tree.snapshotDocumentHtml({ name: evil, snapshot: null, day: "", words, image: () => null, text: evil }),
  ]) {
    assert.ok(!html.includes("<img src=x"), html);
    assert.ok(!html.includes('""'), html);
  }
});

test("the message: only with the grant, never from a frame that only reads", () => {
  const message = flowletMessageSchema.parse({ protocol: "flowplan-plugin/2", type: "snapshot.set", id: "1", nonce: "n".repeat(16), snapshot: good });
  assert.equal(message.type, "snapshot.set");
  assert.equal(flowletPermissionError(message, { readOnly: true, grants: ["snapshot"], bound: [] }), "read-only");
  assert.ok(flowletPermissionError(message, { readOnly: false, grants: [], bound: [] }));
  assert.equal(flowletPermissionError(message, { readOnly: false, grants: ["snapshot"], bound: [] }), null);
});

test("who may take one: refused for everyone and everywhere else", async () => {
  await fails(() => save(viewer), 403);
  await fails(() => save(stranger), 403);
  await fails(() => save(as(editor, { apiScope: "read" })), 403);
  await fails(() => save(as(editor, { apiScope: "write" })), 403);
  await fails(() => save(as(editor, { demo: true })), 403, /Demo/);
  await fails(() => save(editor, { blockType: "other" }), 404);
  await fails(() => save(editor, { pluginId: id() }), 404);
  await fails(() => save(editor, { blockId: "a/b" }), 400);
  await fails(() => save(editor, { takenBy: owner.id }), 400);
  await fails(() => save(editor, { pageId: db }), 400, /Dokumenten/);
  await fails(() => save(editor, { snapshot: { parts: [{ type: "html" }] } }), 400, /Standbild/);
  // Without the grant, and before the approval.
  const plain = await upload({ name: "No picture", grants: manifest.grants.filter((g: string) => g !== "snapshot") });
  const waiting = await upload({ name: "Waiting" });
  await command(editor, { action: "flowlet.approve", pluginId: plain.id, hash: plain.hash, pageId: doc });
  await fails(() => save(editor, { pluginId: plain.id }), 403, /snapshot/);
  await fails(() => save(editor, { pluginId: waiting.id }), 403, /Freigabe/);
  // A locked page, a blocked or switched-off Flowlet, Flowlets off.
  await run("UPDATE pages SET locked=1 WHERE id=?", doc);
  await fails(() => save(editor), 409);
  await run("UPDATE pages SET locked=0 WHERE id=?", doc);
  await flowlets.blockFlowlet(owner, { pluginId: flowlet.id, blocked: true });
  await assert.rejects(save(editor));
  await flowlets.blockFlowlet(owner, { pluginId: flowlet.id, blocked: false });
  await command(owner, { action: "plugin.update", pluginId: flowlet.id, enabled: false });
  await assert.rejects(save(editor));
  await command(owner, { action: "plugin.update", pluginId: flowlet.id, enabled: true });
  await saveInstanceSettings({ flowlets: false });
  await fails(() => save(editor), 403);
  await saveInstanceSettings({ flowlets: true });
  // An encrypted space never gets one.
  const secret = id();
  await run("INSERT INTO spaces(id,workspace_id,name) VALUES(?,?,?)", secret, wid, "Secret");
  const hidden = await create("Hidden");
  await run("DELETE FROM documents WHERE page_id=?", hidden);
  await run("UPDATE pages SET space_id=? WHERE id=?", secret, hidden);
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", secret);
  await assert.rejects(save(owner, { pageId: hidden }), /[Vv]erschlüsselt/);
  assert.equal((await all("SELECT id FROM flowlet_snapshots")).length, 0);
});

test("stored, read, replaced, removed; who reads the page sees them", async () => {
  await save(editor);
  const list = (await flowletSnapshots(viewer, { pageId: doc })).snapshots;
  assert.equal(list.length, 1);
  assert.equal(list[0].blockId, "block-1");
  assert.match(list[0].html, /Order &lt;b&gt;now&lt;\/b&gt;/);
  await fails(() => flowletSnapshots(stranger, { pageId: doc }), 403);
  assert.equal((await one<{ taken_by: string }>("SELECT taken_by FROM flowlet_snapshots"))!.taken_by, editor.id);
  await save(editor);
  assert.equal(await pictures(doc), 1);
  await fails(() => save(viewer, { snapshot: null }), 403);
  await save(editor, { snapshot: null });
  assert.equal(await pictures(doc), 0);
});

test("at most 50 per page; those of deleted blocks make room", async () => {
  const page = await create("Many");
  await setHtml(page, Array.from({ length: MAX_FLOWLET_SNAPSHOTS + 1 }, (_, i) => blockHtml(`m-${i}`, null)).join(""));
  for (let i = 0; i < MAX_FLOWLET_SNAPSHOTS; i++) await save(editor, { pageId: page, blockId: `m-${i}`, snapshot: { parts: [{ type: "text", text: "x" }] } });
  await fails(() => save(editor, { pageId: page, blockId: "m-50" }), 409);
  await setHtml(page, blockHtml("m-1", null) + blockHtml("m-50", null));
  await save(editor, { pageId: page, blockId: "m-50" });
  assert.equal(await pictures(page), 2);
});

const { readExportZip } = await import("./helpers/read-export-zip");
async function published(pageId: string, locale: "de" | "en" = "de") {
  const token = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", pageId))!.public_token;
  const { pages } = await publicTree(token);
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
  return { token, html: await publicDocumentHtml(await htmlOf(pageId), { token, pages, page, plugins: new Set(), customHost: false, locale }) };
}
const clean = (html: string) => {
  for (const secret of [STATE, TEXT, db, "data-plugin-bindings", "<iframe"]) assert.ok(!html.includes(secret), `${secret} in ${html}`);
};

test("published: the still picture, never state, bindings or text; a placeholder without one", async () => {
  await command(owner, { action: "page.publish", pageId: doc, enabled: true });
  const before = await published(doc);
  clean(before.html);
  assert.match(before.html, /flowlet-snapshot is-empty.*Task list.*Nur in Flowplan/);
  // In the reader's language.
  assert.match((await published(doc, "en")).html, /Only in Flowplan/);
  await save(editor);
  const after = await published(doc);
  clean(after.html);
  assert.match(after.html, /Order &lt;b&gt;now&lt;\/b&gt; &amp; &quot;later&quot;/);
  assert.ok(after.html.includes(PNG));
  assert.deepEqual((await publicationSearch(after.token, TEXT)).results, []);
  // Blocked or switched off: the placeholder again.
  await flowlets.blockFlowlet(owner, { pluginId: flowlet.id, blocked: true });
  assert.doesNotMatch((await published(doc)).html, /now&lt;/);
  await flowlets.blockFlowlet(owner, { pluginId: flowlet.id, blocked: false });
  await saveInstanceSettings({ flowlets: false });
  assert.doesNotMatch((await published(doc)).html, /now&lt;/);
  await saveInstanceSettings({ flowlets: true });
});

test("a forged picture in the document does nothing, pasted or through live editing", async () => {
  const page = await create("Forged");
  const forged = attr(JSON.stringify({ parts: [{ type: "text", text: "FORGED" }] }));
  const { generation } = z.object({ generation: z.string() }).parse(await pageData(editor, page));
  const { htmlState } = await import("../modules/document-model/document-server");
  const state = new Y.Doc();
  Y.applyUpdate(state, htmlState(blockHtml("block-1", binding, ` data-plugin-snapshot="${forged}" data-snapshot="${forged}"`)));
  // …and as an attribute of the node in the shared state itself.
  const fragment = state.getXmlFragment([...state.share.keys()][0]);
  for (const node of fragment.toArray()) if (node instanceof Y.XmlElement && node.nodeName === "pluginBlock") node.setAttribute("snapshot", JSON.stringify({ parts: [{ type: "text", text: "FORGED" }] }));
  await command(editor, { action: "document.sync", pageId: page, generation, update: Buffer.from(Y.encodeStateAsUpdate(state)).toString("base64") });
  assert.ok(!stateHtml(state).includes("FORGED"));
  assert.match(await htmlOf(page), /data-plugin="/);
  await command(owner, { action: "page.publish", pageId: page, enabled: true });
  const { html } = await published(page);
  assert.ok(!html.includes("FORGED"));
  assert.match(html, /is-empty/);
  // The picture of another page's block with the same id stays there.
  assert.ok(!html.includes("now&lt;"));
  // The figure's own classes in pasted HTML are no picture either.
  assert.ok(!cleanHtml('<figure class="flowlet-snapshot"><img src="data:image/png;base64,AAAA"></figure>').includes("data:image"));
});

test("a guest who edits through a link sees no state or bindings, and the members keep them", async () => {
  const page = await create("Shared");
  await setHtml(page, `<p>Hello</p>${blockHtml("g-1", binding)}`);
  const { token } = tokenResult(await command(owner, { action: "share.create", pageId: page, role: "editor", name: "Guest" }));
  const shared = z.object({ html: z.string(), version: z.string(), title: z.string() });
  const data = shared.parse(await sharedContent(token));
  clean(data.html);
  const live = z.object({ update: z.string() }).parse(await mutateSharedContent(token, { action: "live", pageId: page }));
  const guest = new Y.Doc();
  Y.applyUpdate(guest, Buffer.from(live.update, "base64"));
  clean(stateHtml(guest));
  await mutateSharedContent(token, { action: "save", pageId: page, version: data.version, title: data.title, html: data.html.replace("Hello", "Hello guest") });
  const saved = await htmlOf(page);
  assert.match(saved, /Hello guest/);
  assert.ok(saved.includes(STATE) && saved.includes(TEXT));
  assert.deepEqual(bindingsOf(saved).map((b) => JSON.parse(b!).tasks.database), [db]);
  // A guest cannot bind a Flowlet to a database either.
  const now = shared.parse(await sharedContent(token));
  await mutateSharedContent(token, { action: "save", pageId: page, version: now.version, title: now.title, html: now.html + blockHtml("g-2", binding) });
  assert.deepEqual(bindingsOf(await htmlOf(page)).map((b) => !!b), [true, false]);
});

test("exports: Word, Markdown and its ZIP show the picture, escaped", async () => {
  const word = (await readExportZip(z.instanceof(Buffer).parse((await exportDocx(editor, { pageId: doc })).bytes))).get("word/document.xml")!.toString("utf8");
  assert.match(word, /Order &lt;b&gt;now&lt;\/b&gt; &amp;/);
  assert.ok(!word.includes(STATE) && !word.includes(db));
  const markdown = String((await exportMarkdown(editor, { pageId: doc, format: "markdown", includeSubpages: false, queryResults: true })).bytes);
  assert.ok(!markdown.includes("<b>now</b>"), markdown);
  assert.match(markdown, /now/);
  assert.match(markdown, /A\\\|B/);
  assert.ok(!markdown.includes("base64") && !markdown.includes(STATE));
  // In the ZIP the picture's image is a file next to the text.
  const zip = await readExportZip(z.instanceof(Buffer).parse((await exportMarkdown(editor, { pageId: doc, format: "zip", includeSubpages: false, queryResults: true })).bytes));
  assert.ok([...zip.keys()].some((name) => /assets\/flowlet-[0-9a-f]{8}\.png$/.test(name)), [...zip.keys()].join());
  // Without one: the name, "only in Flowplan" and the member's own search text.
  await save(editor, { snapshot: null });
  const bare = String((await withContentLocale("de", async () => await exportMarkdown(editor, { pageId: doc, format: "markdown", includeSubpages: false, queryResults: true }))).bytes);
  assert.match(bare, /Task list \(Nur in Flowplan\)/);
  assert.match(bare, /TEXT-SECRET/);
  await save(editor);
});

test("page copies: a database copied along is followed, others are cleared, no picture", async () => {
  const parent = await create("Parent");
  const child = await create("Own tasks", { kind: "database", parentId: parent });
  await setHtml(parent, blockHtml("p-1", { tasks: { ...binding.tasks, database: child } }) + blockHtml("p-2", binding));
  await save(editor, { pageId: parent, blockId: "p-1" });
  const copy = createdResult(await command(editor, { action: "page.duplicate", pageId: parent })).id;
  const copied = (await one<{ id: string }>("SELECT id FROM pages WHERE parent_id=? AND kind='database'", copy))!.id;
  const bound = bindingsOf(await htmlOf(copy));
  assert.equal(JSON.parse(bound[0]!).tasks.database, copied);
  assert.equal(JSON.parse(bound[0]!).tasks.properties.title, "title");
  assert.equal(bound[1], null);
  assert.equal(await pictures(copy), 0);
  assert.ok((await htmlOf(copy)).includes(STATE), "the block's own state goes along");
});

test("templates: bindings cleared, those to the template's own database follow it", async () => {
  const template = createdResult(await command(owner, { action: "template.save", pageId: doc, name: "With Flowlet", spaceId: null })).id;
  const payload = (await one<{ payload: string }>("SELECT payload FROM templates WHERE id=?", template))!.payload;
  assert.ok(!payload.includes(db) && !payload.includes("now"));
  const made = await create("From template", { templateId: template });
  assert.deepEqual(bindingsOf(await htmlOf(made)), [null]);
  assert.equal(await pictures(made), 0);
  const own = JSON.stringify({ database: { page_id: db }, rows: [{ content: blockHtml("t-1", binding) }], rowTemplates: [{ html: blockHtml("t-2", { tasks: { ...binding.tasks, database: id() } }) }] });
  const used = JSON.parse(templateFlowlets(own, made));
  assert.equal(JSON.parse(bindingsOf(used.rows[0].content)[0]!).tasks.database, made);
  assert.deepEqual(bindingsOf(used.rowTemplates[0].html), [null]);
});

test("an imported workspace: bindings follow the imported databases, no picture comes along", async () => {
  const archive = await exportArchive(owner, wid);
  assert.ok(!(await readZip(archive)).get("flowplan.json")!.toString("utf8").includes("Order <b>"), "a picture stays out of the archive");
  const target = await createWorkspace(owner.id, "Target");
  const result = await importArchive(owner, target, archive);
  const bound = bindingsOf(await htmlOf(result.pageIds[doc]));
  assert.equal(JSON.parse(bound[0]!).tasks.database, result.pageIds[db]);
  assert.equal(await pictures(result.pageIds[doc]), 0);
});

test("a copied publication: the block without state, bindings or picture", async () => {
  await command(owner, { action: "page.publish", pageId: doc, enabled: true, allowCopy: true });
  const token = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", doc))!.public_token;
  const theirs = await createWorkspace(stranger.id, "Theirs");
  const theirSpace = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", theirs))!.id;
  const copy = createdResult(await command(stranger, { action: "publication.copy", token, workspaceId: theirs, spaceId: theirSpace })).id;
  clean(await htmlOf(copy));
  assert.equal(await pictures(copy), 0);
});

test("deleting the page takes its pictures along", async () => {
  await run("DELETE FROM pages WHERE id=?", doc);
  assert.equal(await pictures(doc), 0);
});
