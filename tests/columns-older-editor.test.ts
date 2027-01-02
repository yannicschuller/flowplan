// Four columns and columns in columns next to an editor of before them
// (#1955, lib/document-format.ts): what a window that stayed open across the
// update would do to them, and that the server never lets it.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as Y from "yjs";
import { closeWindow, editorOf, open } from "./helpers/document-editor";
import type { Identity } from "../lib/types";

const { Editor } = await import("@tiptap/core");
const Collaboration = (await import("@tiptap/extension-collaboration")).default;
const { Plugin } = await import("@tiptap/pm/state");
const { Columns } = await import("../lib/columns-block");
const { documentExtensions } = await import("../lib/document-schema");
const { htmlState, stateHtml } = await import("../lib/document-server");
const { mergeUnsent } = await import("../lib/document-lineage");
const format = await import("../lib/document-format");
const { olderEditor } = await import("../lib/document-format-guard");
const { id, one, run } = await import("../lib/db");
const { command, bootstrap, pageData } = await import("../lib/api");
const { createWorkspace, createPage } = await import("../lib/seed");
const { documentKey, watchDocument } = await import("../lib/document-live");
const { documentCatchUp } = await import("../lib/document-catch-up");
const { mutateSharedContent } = await import("../lib/shared-content");
const { localizedMessage } = await import("../lib/i18n-errors");

after(() => closeWindow());
const cols = (...x: string[]) => `<div data-columns="true">${x.map((i) => `<div data-column="true">${i}</div>`).join("")}</div>`;
const FOUR = cols("<p>A</p>", "<p>B</p>", "<p>C</p>", "<p>D</p>");
const NESTED = cols(`<p>A</p>${cols("<p>x</p>", "<p>y</p>")}`, "<p>B</p>");
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const plain = (html: string) => html.replace(/ class="[^"]*"/g, "");
const copyOf = (doc: Y.Doc) => {
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
  return copy;
};
const docOf = (html: string) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  return doc;
};
// The document as 0.17 edited it: at most three columns, columns in columns
// put one after another by the first change made there.
const older = documentExtensions.map((extension) =>
  extension.name !== "columns"
    ? extension
    : (extension as typeof Columns).extend({
        content: "column{2,3}",
        addProseMirrorPlugins: () => [
          new Plugin({
            appendTransaction: (trs, _before, state) => {
              if (!trs.some((tr) => tr.docChanged && !tr.getMeta("y-sync$"))) return null;
              const tr = state.tr;
              state.doc.descendants((node, pos) => {
                const $pos = state.doc.resolve(pos);
                if (node.type.name !== "columns" || $pos.parent.type.name !== "column") return;
                const blocks: (typeof node)[] = [];
                node.forEach((column) => column.forEach((block) => void blocks.push(block)));
                tr.replaceWith(pos, pos + node.nodeSize, blocks);
              });
              return tr.docChanged ? tr : null;
            },
          }),
        ],
      }),
);
const olderEditorOn = (doc: Y.Doc) => new Editor({ extensions: [...older, Collaboration.configure({ document: doc })] });
// The layout inserted by someone else, on the document `doc` holds.
function insertedElsewhere(doc: Y.Doc, html: string) {
  const theirs = open(copyOf(doc));
  const their = (theirs.extensionManager.extensions.find((e) => e.name === "collaboration")!.options as { document: Y.Doc }).document;
  theirs.commands.insertContentAt(theirs.state.doc.firstChild!.nodeSize, html);
  const update = Y.encodeStateAsUpdate(their);
  theirs.destroy();
  return update;
}

test("why: an older editor deletes four columns the moment it receives them, and flattens nested ones with its next change there", () => {
  const doc = docOf("<p>Vor</p><p>Nach</p>");
  const editor = olderEditorOn(doc);
  let sent = 0;
  doc.on("update", (_: Uint8Array, origin: unknown) => void (origin !== "remote" && sent++));
  Y.applyUpdate(doc, insertedElsewhere(doc, FOUR), "remote");
  // Nobody typed anything there: the layout and its text are gone for everyone.
  assert.ok(sent > 0);
  assert.equal(plain(stateHtml(doc)), "<p>Vor</p><p>Nach</p>");
  editor.destroy();
  const second = docOf("<p>Vor</p><p>Nach</p>");
  const other = olderEditorOn(second);
  Y.applyUpdate(second, insertedElsewhere(second, NESTED), "remote");
  assert.equal(format.newerLayouts(stateHtml(second)), 1);
  let at = -1;
  other.state.doc.descendants((n, pos) => void (n.isText && n.text === "B" && (at = pos)));
  other.view.dispatch(other.state.tr.insertText("!", at));
  assert.equal(format.newerLayouts(stateHtml(second)), 0);
  assert.match(plain(stateHtml(second)), /<p>A<\/p><p>x<\/p><p>y<\/p>/);
  other.destroy();
});

test("this editor receives both unchanged, and opening a document changes no byte of it", () => {
  for (const html of [FOUR, NESTED, cols("<p>A</p>", "<p>B</p>"), cols("<p>A</p>", "<p>B</p>", "<p>C</p>"), cols("<h2>A</h2>", "<p>B</p>")]) {
    const { editor, doc } = editorOf(`<p>Vor</p>${html}<p>Nach</p>`);
    const before = htmlState(`<p>Vor</p>${html}<p>Nach</p>`).byteLength;
    assert.ok(before);
    const opened = docOf(`<p>Vor</p>${html}<p>Nach</p>`);
    const state = Buffer.from(Y.encodeStateAsUpdate(opened));
    const again = open(opened);
    assert.ok(state.equals(Buffer.from(Y.encodeStateAsUpdate(opened))));
    again.destroy();
    Y.applyUpdate(doc, insertedElsewhere(doc, FOUR), "remote");
    Y.applyUpdate(doc, insertedElsewhere(doc, NESTED), "remote");
    assert.ok(format.newerLayouts(stateHtml(doc)) >= 2);
    editor.destroy();
  }
});

// Every way two people change the number of columns at once.
test("two people who change the number of columns at the same time lose no text", () => {
  const run2 = (html: string, a: (doc: Y.Doc) => void, b: (doc: Y.Doc) => void) => {
    const base = docOf(html);
    const [one, two] = [copyOf(base), copyOf(base)];
    a(one);
    b(two);
    const editor = open(base);
    Y.applyUpdate(base, Y.encodeStateAsUpdate(one), "remote");
    Y.applyUpdate(base, Y.encodeStateAsUpdate(two), "remote");
    const received = editor.state.doc.textContent;
    // This person's next change there puts the layout in order.
    let at = -1;
    editor.state.doc.descendants((n, pos) => void (n.isText && n.text === "C" && (at = pos)));
    editor.view.dispatch(editor.state.tr.insertText("!", at));
    const count = editor.state.doc.child(1).type.name === "columns" ? editor.state.doc.child(1).childCount : 0;
    const text = editor.state.doc.textContent;
    editor.destroy();
    return { received, text, count };
  };
  const layout = (doc: Y.Doc) => doc.getXmlFragment("default").get(1) as Y.XmlElement;
  const add = (text: string) => (doc: Y.Doc) => {
    const column = new Y.XmlElement("column"),
      paragraph = new Y.XmlElement("paragraph");
    paragraph.insert(0, [new Y.XmlText(text)]);
    column.insert(0, [paragraph]);
    layout(doc).insert(layout(doc).length, [column]);
  };
  const three = `<p>Vor</p>${cols("<p>A</p>", "<p>B</p>", "<p>C</p>")}`;
  const added = run2(three, add("D"), add("E"));
  assert.match(added.received, /^VorABC(DE|ED)$/);
  assert.match(added.text, /^VorAB!C(DE|ED)$/);
  assert.equal(added.count, 4);
  const removed = run2(three, (doc) => layout(doc).delete(0, 1), (doc) => layout(doc).delete(1, 1));
  assert.deepEqual(removed, { received: "VorC", text: "Vor!C", count: 0 });
});

test("newerLayouts: only what older editors do not know", () => {
  const { newerLayouts } = format;
  assert.equal(newerLayouts(null), 0);
  assert.equal(newerLayouts("<p>data-columns</p>"), 0);
  assert.equal(newerLayouts(cols("<p>A</p>", "<p>B</p>") + cols("<p>A</p>", "<p>B</p>", "<p>C</p>")), 0);
  assert.equal(newerLayouts(FOUR), 1);
  assert.equal(newerLayouts(NESTED + FOUR), 2);
  // Through other boxes, as the server stores it.
  assert.equal(newerLayouts(stateHtml(docOf(cols(`<details data-toggle="true"><summary>T</summary><div>${cols("<p>x</p>", "<p>y</p>")}</div></details>`, "<p>B</p>")))), 1);
  // Only names count, not the words in a value.
  assert.equal(newerLayouts(`<div data-columns="true"><div data-column="true"><div title="> data-columns data-column "></div></div><div data-column="true"></div></div>`), 0);
});

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const ana = { id: uid, name: "Ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as unknown as Identity;
const wid = await createWorkspace(uid, "WS");
const space = (await bootstrap(ana, wid)).spaces[0].id;
const stored = async (page: string) => (await one<{ state: Uint8Array; html: string; generation: string }>("SELECT state,html,generation FROM documents WHERE page_id=?", page))!;
const documentWith = async (html: string) => {
  const page = await createPage(wid, space, uid, "Notes");
  await run("UPDATE documents SET state=?,html=? WHERE page_id=?", htmlState(html), html, page);
  return page;
};
const refused = (run: () => unknown) =>
  assert.rejects(async () => run(), (e: { status?: number; message: string }) => e.status === 409 && /Bitte lade die Seite neu/.test(e.message) && /reload the page/.test(localizedMessage(e.message, "en")));

test("the server gives an older editor neither the text nor an answer with it, and stores nothing of it", async () => {
  // What an older window without the header is, and a script with a token.
  assert.equal(olderEditor(new Headers()), true);
  assert.equal(olderEditor(new Headers(format.formatHeaders)), false);
  assert.equal(olderEditor(new Headers(), { apiScope: "write" }), false);
  for (const html of [FOUR, NESTED]) {
    const page = await documentWith(`<p>Vor</p>${html}`);
    const before = await stored(page);
    const update = b64(insertedElsewhere(docOf("<p>Vor</p>"), "<p>Alt</p>"));
    await refused(() => command(ana, { action: "document.sync", pageId: page, generation: before.generation, update, olderEditor: true }));
    assert.ok(Buffer.from((await stored(page)).state).equals(Buffer.from(before.state)));
    const vector = Y.encodeStateVector(new Y.Doc());
    assert.equal(await documentCatchUp(page, null, before.generation, vector, true), null);
    assert.ok((await documentCatchUp(page, null, before.generation, vector))?.update);
    // This editor's change goes in.
    const mine = docOf("<p></p>");
    Y.applyUpdate(mine, new Uint8Array(before.state));
    await command(ana, { action: "document.sync", pageId: page, generation: before.generation, update: b64(Y.encodeStateAsUpdate(mine)), olderEditor: false });
  }
  // A document without such layouts: everything as before.
  const page = await documentWith(cols("<p>A</p>", "<p>B</p>"));
  const { generation, state } = await stored(page);
  await command(ana, { action: "document.sync", pageId: page, generation, update: b64(new Uint8Array(state)), olderEditor: true });
  assert.ok((await pageData(ana, page)) as unknown);
});

test("the live channel: an older window hears of the change without its text, others get it", async () => {
  const page = await documentWith("<p>Vor</p>");
  const { generation, state } = await stored(page);
  const heard = { older: [] as string[], current: [] as string[] };
  const key = documentKey(page, null, generation);
  const stops = [watchDocument(key, crypto.randomUUID(), (e) => heard.older.push(e), undefined, true), watchDocument(key, crypto.randomUUID(), (e) => heard.current.push(e))];
  const save = async (html: string) => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, new Uint8Array(state));
    await command(ana, { action: "document.sync", pageId: page, generation, update: b64(insertedElsewhere(doc, html)), client: crypto.randomUUID() });
    await new Promise((done) => setTimeout(done, 20));
  };
  const types = (events: string[]) => events.splice(0).filter((e) => e.startsWith("data:")).map((e) => (JSON.parse(e.slice(5)) as { type: string }).type).filter((t) => t !== "ready");
  types(heard.older), types(heard.current);
  await save("<p>Text</p>");
  assert.deepEqual([types(heard.older), types(heard.current)], [["update"], ["update"]]);
  await save(FOUR);
  assert.deepEqual([types(heard.older), types(heard.current)], [["check"], ["update"]]);
  for (const stop of stops) stop();
});

test("a share link: an older guest window's text is saved, the layout stays with the others", async () => {
  const page = await documentWith("<p>Vor</p>");
  const { token } = (await command(ana, { action: "share.create", pageId: page, role: "editor", name: "Gäste" })) as { token: string };
  const guest = new Y.Doc();
  const live = async (more: Record<string, unknown> = {}) => (await mutateSharedContent(token, { action: "live", pageId: page, vector: b64(Y.encodeStateVector(guest)), ...more })) as { pgen: string; update: string };
  const first = await live();
  Y.applyUpdate(guest, Buffer.from(first.update, "base64"));
  // A member adds four columns; the guest's older window writes.
  const { generation, state } = await stored(page);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, new Uint8Array(state));
  await command(ana, { action: "document.sync", pageId: page, generation, update: b64(insertedElsewhere(doc, FOUR)) });
  const typed = insertedElsewhere(guest, "<p>Vom Gast</p>");
  await refused(() => live({ pgen: first.pgen, update: b64(typed) }));
  const html = (await stored(page)).html;
  assert.match(html, /Vom Gast/);
  assert.equal(format.newerLayouts(html), 1);
  // Reloaded, it gets everything.
  assert.ok((await live({ pgen: first.pgen, format: format.DOCUMENT_FORMAT })).update);
});

test("what an older window kept on the device never takes a layout away: it becomes a copy", () => {
  const doc = docOf("<p>Vor</p><p>Nach</p>");
  Y.applyUpdate(doc, insertedElsewhere(doc, FOUR));
  const device = copyOf(doc);
  // The older schema opened it offline and deleted the layout.
  olderEditorOn(device).destroy();
  assert.equal(format.newerLayouts(stateHtml(device)), 0);
  const kept = mergeUnsent(Y.encodeStateAsUpdate(doc), Y.encodeStateAsUpdate(device));
  assert.equal(kept.outcome, "conflict");
  // Text written there without touching the layout merges.
  const clean = copyOf(doc);
  Y.applyUpdate(clean, insertedElsewhere(clean, "<p>Neu</p>"));
  const merged = mergeUnsent(Y.encodeStateAsUpdate(doc), Y.encodeStateAsUpdate(clean));
  assert.equal(merged.outcome, "merged");
  assert.match((merged as { html: string }).html, /Neu/);
});

test("the text on the device lies under a name older editors do not open", () => {
  const name = format.documentStoreName("u", "p", undefined, "g");
  assert.notEqual(name, format.olderStoreName("u", "p", undefined, "g"));
  assert.equal(format.storeKnowsFormat(name), true);
  assert.equal(format.storeKnowsFormat(format.olderStoreName("u", "p", "r", "g")), false);
});

test("every request that brings a document's text says what blocks the editor knows", () => {
  for (const file of ["components/ui.tsx", "components/prefetch.ts", "components/offline.ts", "components/unsent-send.ts", "components/synced-block.tsx", "components/library-view.tsx", "components/whiteboard/embed-view.tsx", "components/offline-queue.tsx"])
    assert.match(readFileSync(file, "utf8"), /formatHeaders/, file);
  assert.match(readFileSync("components/editor.tsx", "utf8"), /format[^\n]*DOCUMENT_FORMAT/);
  assert.match(readFileSync("components/shared-live.ts", "utf8"), /format: DOCUMENT_FORMAT/);
});
