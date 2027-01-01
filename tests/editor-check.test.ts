// The open editor's check with the server (components/editor.tsx,
// components/document-check.ts): it says what it has and applies what it
// lacks; another generation and a page that is closed to it are told apart by
// the page itself, as before.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { act, openEditor, pass, server, stateOf, until, type Asked } from "./helpers/editor-page";

const from64 = (text: string) => new Uint8Array(Buffer.from(text, "base64"));
const to64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const html = "<p>Hello</p>";
const asks = (path: string) => server.asked.filter((a) => a.path === path);
const CHECK = "/api/documents/check";

// The stored document: saves of the editor arrive, others write in it.
function stored() {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, from64(stateOf(html)));
  const write = (text: string) => {
    const paragraph = new Y.XmlElement("paragraph");
    paragraph.insert(0, [new Y.XmlText(text)]);
    doc.getXmlFragment("default").push([paragraph]);
  };
  const lacking = (asked: Asked) => {
    const update = to64(Y.encodeStateAsUpdate(doc, from64(asked.headers.get("x-flowplan-vector")!)));
    const tag = `"${update}"`;
    return asked.headers.get("if-none-match") === tag ? new Response(null, { status: 304 }) : new Response(JSON.stringify({ update, generation: "g1" }), { headers: { "Content-Type": "application/json", ETag: tag } });
  };
  const save = (asked: Asked) => {
    Y.applyUpdate(doc, from64(asked.body!.update as string));
    return { state: to64(Y.encodeStateAsUpdate(doc, from64(asked.body!.vector as string))), peers: [] };
  };
  return { doc, write, lacking, save };
}

test("without its channel the editor hears what others write, and never loads the page for it", async () => {
  const there = stored();
  server.answer = (asked) => (asked.path === CHECK ? there.lacking(asked) : asked.path === "/api/command" ? there.save(asked) : undefined);
  const page = await openEditor({ html, state: to64(Y.encodeStateAsUpdate(there.doc)) });
  await until(() => assert.ok(asks(CHECK).length));
  await act(async () => void page.editor.commands.insertContentAt(page.editor.state.doc.content.size, "<p>Mine</p>"));
  await until(() => assert.match(there.doc.getXmlFragment("default").toString(), /Mine/));
  there.write("Theirs");
  await until(() => assert.match(page.editor.getText(), /Theirs/));
  assert.match(page.editor.getText(), /Hello[^]*Mine/);
  // Unchanged since: asked again, answered 304, nothing applied.
  let changes = 0;
  page.editor.on("transaction", ({ transaction }) => void (transaction.docChanged && changes++));
  const before = asks(CHECK).length;
  await until(() => assert.ok(asks(CHECK).length >= before + 2));
  assert.equal(changes, 0);
  assert.equal(asks("/api/pages/p1").length, 0);
  assert.equal(page.statuses.at(-1), "saved");
  assert.deepEqual(page.errors, []);
  await page.end();
});

test("another generation is loaded anew, and a refusal is the page's to say", async () => {
  server.asked.length = 0;
  const state = stateOf(html);
  server.answer = ({ path }) => (path === CHECK ? { full: true } : path === "/api/pages/p2" ? { generation: "g2", state: null, html: "" } : undefined);
  const restored = await openEditor({ html, state, pageId: "p2" });
  await until(() => assert.equal(restored.statuses.at(-1), "reloading"));
  await restored.end();
  const refused = (error: string, status: number) => new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json", "X-Flowplan-Build": "test" } });
  server.answer = ({ path }) => (path === CHECK ? refused("Seite nicht gefunden.", 404) : path === "/api/pages/p2" ? refused("Seite nicht gefunden.", 404) : undefined);
  const gone = await openEditor({ html, state, pageId: "p2" });
  await until(() => assert.ok(gone.errors.length));
  assert.ok(asks("/api/pages/p2").length);
  await gone.end();
  // A server that is away is asked once, not twice.
  server.asked.length = 0;
  server.answer = ({ path }) => (path === CHECK ? new Response("bad gateway", { status: 502 }) : undefined);
  const away = await openEditor({ html, state, pageId: "p2" });
  await until(() => assert.equal(away.statuses.at(-1), "retrying"));
  assert.equal(asks("/api/pages/p2").length, 0);
  assert.deepEqual(away.errors, []);
  await away.end();
});

test("a document written by very many devices loads the page as before", async () => {
  server.asked.length = 0;
  const many = new Y.Doc();
  Y.applyUpdate(many, from64(stateOf(html)));
  for (let i = 0; i < 700; i++) {
    const one = new Y.Doc();
    one.getMap("m").set(`k${i}`, i);
    Y.applyUpdate(many, Y.encodeStateAsUpdate(one));
  }
  const state = to64(Y.encodeStateAsUpdate(many));
  server.answer = ({ path }) => (path === "/api/pages/p3" ? { generation: "g1", state, html } : undefined);
  const page = await openEditor({ html, state, pageId: "p3" });
  await until(() => assert.ok(asks("/api/pages/p3").length));
  assert.equal(asks(CHECK).length, 0);
  await pass(50);
  assert.equal(page.statuses.at(-1), "saved");
  await page.end();
});
