// The block options of a linked database (#852): "Kompakt" and "Volle
// Breite" are attributes of the block – off by default, kept through the
// stored HTML and its sanitizer, Yjs, pasting and duplicating, the views'
// own changes, page copies, templates and the archive; a compact block on a
// public page shows its table without the title line.
import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import { Fragment, Slice } from "@tiptap/pm/model";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-linked-options-"));
const { documentSchema } = await import("../modules/document-model/document-schema");
const { freshLinkedIds } = await import("../modules/documents/linked-paste");
const { cleanHtml, escaped, htmlJson, htmlState, jsonHtml, stateHtml } = await import("../modules/document-model/document-server");
const { linkedBlockOptions } = await import("../modules/database-model/linked-block-options");
const { id, run, one, all } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { linkedDatabaseData } = await import("../modules/databases/linked-databases");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { exportArchive, importArchive } = await import("../modules/import-export/archive");
const { withPublicEmbeds } = await import("../modules/publishing/public-embeds");
import type { Field, Identity, Page, View } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";

const schema = documentSchema();
const block = (source: string, blockId: string, views: View[], extra = "") =>
  `<div data-linked-database="${blockId}" data-linked-source="${source}" data-linked-version="1" data-linked-views="${escaped(JSON.stringify(views))}"${extra}>Verknüpfte Datenbank</div>`;
const OPTIONS = ` data-linked-compact="true" data-linked-width="full"`;
const tags = (html: string) => [...html.matchAll(/<div[^>]*data-linked-database[^>]*>/g)].map((m) => m[0]);

test("the options are off by default and come from the stored attributes only", () => {
  const node = schema.nodes.linkedDatabase.create({ id: "b", source: "s" });
  assert.equal(node.attrs.compact, false);
  assert.equal(node.attrs.fullWidth, false);
  assert.deepEqual(linkedBlockOptions(node.attrs), { compact: false, fullWidth: false, borderless: false });
  assert.deepEqual(linkedBlockOptions(undefined), { compact: false, fullWidth: false, borderless: false });
  // Only the values the editor writes switch them on.
  const odd = htmlJson(cleanHtml(block("s", "b", [], ` data-linked-compact="yes" data-linked-width="wide"`)));
  assert.ok(Array.isArray(odd.content));
  const attrs = odd.content[0].attrs;
  assert.deepEqual(linkedBlockOptions(attrs), { compact: false, fullWidth: false, borderless: false });
  // Off, nothing is written: blocks stored before #852 stay byte for byte.
  const plain = jsonHtml(htmlJson(cleanHtml(block("s", "b", []))));
  assert.doesNotMatch(plain, /data-linked-compact|data-linked-width|data-linked-border/);
});

test("Ohne Rahmen (#1347): only the frame, kept through the sanitizer, Yjs and pasting", () => {
  const html = `<p>Lines</p>${block("s", "b1", [], ` data-linked-border="none"`)}${block("s", "b2", [], ` data-linked-border="thin"`)}`;
  const json = htmlJson(cleanHtml(html));
  const nodes = z.array(z.object({ type: z.string(), attrs: z.record(z.string(), z.unknown()).default({}) })).parse(json.content);
  assert.deepEqual(linkedBlockOptions(nodes[1].attrs), { compact: false, fullWidth: false, borderless: true });
  // Only the value the editor writes switches it on.
  assert.equal(linkedBlockOptions(nodes[2].attrs).borderless, false);
  const out = tags(jsonHtml(json));
  assert.match(out[0], /data-linked-border="none"/);
  assert.doesNotMatch(out[1], /data-linked-border/);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  const back = tags(stateHtml(doc));
  assert.match(back[0], /data-linked-border="none"/);
  assert.doesNotMatch(back[1], /data-linked-border/);
  doc.destroy();
  const original = schema.nodes.linkedDatabase.create({ id: "b", source: "s", views: "[]", borderless: true });
  const fresh = freshLinkedIds(new Slice(Fragment.from(original), 0, 0)).content.child(0);
  assert.equal(linkedBlockOptions(fresh.attrs).borderless, true);
});

test("stored HTML, the sanitizer and Yjs keep both options", () => {
  const html = `<p>Lines</p>${block("s", "b1", [], OPTIONS)}${block("s", "b2", [], ` data-linked-width="full"`)}`;
  const json = htmlJson(cleanHtml(html));
  const nodes = json.content;
  assert.ok(Array.isArray(nodes));
  assert.deepEqual(linkedBlockOptions(nodes[1].attrs), { compact: true, fullWidth: true, borderless: false });
  assert.deepEqual(linkedBlockOptions(nodes[2].attrs), { compact: false, fullWidth: true, borderless: false });
  const out = jsonHtml(json);
  assert.match(tags(out)[0], /data-linked-compact="true"/);
  assert.match(tags(out)[0], /data-linked-width="full"/);
  assert.doesNotMatch(tags(out)[1], /data-linked-compact/);
  // Through the collaborative document and back.
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  const back = tags(stateHtml(doc));
  assert.match(back[0], /data-linked-compact="true"/);
  assert.match(back[0], /data-linked-width="full"/);
  assert.match(back[1], /data-linked-width="full"/);
  assert.doesNotMatch(back[1], /data-linked-compact/);
  doc.destroy();
});

test("pasting and duplicating give a fresh id and keep the options", () => {
  const original = schema.nodes.linkedDatabase.create({ id: "b", source: "s", views: "[]", version: "3", compact: true, fullWidth: true });
  const fresh = freshLinkedIds(new Slice(Fragment.from(original), 0, 0)).content.child(0);
  assert.notEqual(fresh.attrs.id, "b");
  assert.equal(fresh.attrs.version, "1");
  assert.deepEqual(linkedBlockOptions(fresh.attrs), { compact: true, fullWidth: true, borderless: false });
});

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}

test("view changes, page copies, templates and the archive keep the options; a compact public embed has no title line", async () => {
  const owner = await user("owner");
  const wid = await createWorkspace(owner.id, "Linked options"),
    boot = await bootstrap(owner, wid);
  const act = async <Input extends { action: string }>(body: Input): Promise<any> => await command(owner, body);
  const create = async (kind = "document", extra = {}) =>
    createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind, title: "Lines", ...extra })).id;
  const host = await create(),
    source = await create("database"),
    a = id(),
    b = id();
  const fields: Field[] = [{ id: "title", name: "Line", type: "text" }];
  const views: View[] = [{ id: "table", name: "Table", type: "table", filters: [], sorts: [] }];
  await act({ action: "database.update", pageId: source, version: (await database(source)).version, fields, views });
  await act({ action: "row.create", pageId: source, cells: { title: "Hello there" } });
  const html = `<p>Script</p>${block(source, a, views, OPTIONS)}${block(source, b, views)}`;
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), host);
  const stored = async (page: string) => (await one<{ html: string; generation: string }>("SELECT html,generation FROM documents WHERE page_id=?", page))!;
  const check = async (page: string, label: string) => {
    const [first, second] = tags((await stored(page)).html);
    assert.match(first, /data-linked-compact="true"/, label);
    assert.match(first, /data-linked-width="full"/, label);
    assert.doesNotMatch(second, /data-linked-compact|data-linked-width/, label);
  };
  // A change of the block's own view (written into the host document).
  const current = await linkedDatabaseData(owner, host, a);
  await act({
    action: "linked.command",
    pageId: host,
    blockId: a,
    generation: (await stored(host)).generation,
    sourceVersion: current.sourceVersion,
    mutation: { action: "database.update", version: current.database.version, fields: current.database.fields, views: [{ ...views[0], name: "Voice lines" }] },
  });
  assert.equal((await linkedDatabaseData(owner, host, a)).database.views[0].name, "Voice lines");
  await check(host, "after a view change");
  const copy = (await act({ action: "page.duplicate", pageId: host })).id;
  await check(copy, "page copy");
  const templateName = `Linked options ${id()}`;
  const template = (await act({ action: "template.save", pageId: host, name: templateName })).id;
  await check(await create("document", { templateId: template }), "from a template");
  const destination = await createWorkspace(owner.id, "Linked options archive");
  const imported = await importArchive(owner, destination, await exportArchive(owner, wid));
  await check(imported.pageIds[host], "archive");
  const restoredTemplate = (await all<{ id: string }>("SELECT id FROM templates WHERE workspace_id=? AND name=?", destination, templateName))[0];
  assert.ok(restoredTemplate);
  // A public page: the compact block's table without its title line.
  const sourcePage: Page = { ...current.page, id: source, kind: "database", title: "VA Lines" };
  const published = await withPublicEmbeds(html, html, "token", [sourcePage]);
  const embeds = [...published.matchAll(/<div class="public-embed"[^>]*>[\s\S]*?<\/table>/g)].map((m) => m[0]);
  assert.equal(embeds.length, 2);
  assert.match(embeds[0], /data-linked-compact="true"/);
  assert.doesNotMatch(embeds[0], /public-embed-title/);
  assert.match(embeds[0], /Hello there/);
  assert.match(embeds[1], /public-embed-title/);
});
