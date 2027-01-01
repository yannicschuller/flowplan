// The live streams of the page editor (components/editor.tsx): browsers allow
// six connections per server over HTTP/1.1, for all tabs together. A tab in
// the background gives its stream back and catches up when it is shown, and
// where connections are few only the first two synced blocks of a page hold
// one of their own.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as Y from "yjs";
import { createElement } from "react";
import { act, mount, openEditor, pass, server, setHidden, stateOf, until, win } from "./helpers/editor-page";

const open = () => server.streams.filter((s) => !s.closed && s.url.startsWith("/api/documents/live"));
const from64 = (text: string) => new Uint8Array(Buffer.from(text, "base64"));
server.answer = ({ path }) => (path.startsWith("/api/pages/") ? { generation: "g1", state: null, html: "" } : undefined);
const to64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");

test("a tab hidden for a minute closes the document's stream, and catches up when it is shown", async (t) => {
  const page = await openEditor({ html: "<p>Hello</p>" });
  assert.equal(open().length, 1);
  const first = open()[0];
  await act(async () => first.onmessage?.({ data: JSON.stringify({ type: "ready", generation: "g1", update: "AAA=" }) }));
  // Only the stream's minute is skipped over.
  const later = globalThis.setTimeout;
  const minutes: (() => void)[] = [];
  t.mock.method(globalThis, "setTimeout", ((fn: () => void, ms?: number, ...rest: unknown[]) => (ms === 60_000 ? (minutes.push(fn), 0) : later(fn, ms, ...rest))) as typeof setTimeout);
  await setHidden(true);
  assert.equal(first.closed, false, "a quick look at another tab changes nothing");
  await act(async () => minutes.splice(0).forEach((fn) => fn()));
  assert.equal(first.closed, true);
  const asked = server.asked.length;
  await pass(2200);
  assert.deepEqual(server.asked.slice(asked).filter((a) => a.path === "/api/pages/p1"), [], "and asks nothing meanwhile");
  // Someone else wrote in the meantime; this tab has a word of its own, too.
  await act(async () => void page.editor.commands.insertContentAt(page.editor.state.doc.content.size, "<p>Mine</p>"));
  await setHidden(false);
  assert.equal(open().length, 1);
  const url = new URL(open()[0].url, "https://flowplan.test");
  // What it has now, not what it had when the page opened.
  const now = Y.decodeStateVector(from64(url.searchParams.get("vector")!));
  assert.ok(now.size > Y.decodeStateVector(from64(new URL(first.url, "https://flowplan.test").searchParams.get("vector")!)).size);
  const theirs = new Y.Doc();
  Y.applyUpdate(theirs, from64(stateOf("<p>Hello</p>")));
  const paragraph = new Y.XmlElement("paragraph");
  paragraph.insert(0, [new Y.XmlText("Theirs")]);
  theirs.getXmlFragment("default").push([paragraph]);
  await act(async () => open()[0].onmessage?.({ data: JSON.stringify({ type: "ready", generation: "g1", update: to64(Y.encodeStateAsUpdate(theirs)) }) }));
  const text = page.editor.getText();
  for (const word of ["Mine", "Theirs"]) assert.ok(text.includes(word), word);
  await page.end();
  assert.equal(open().length, 0);
});

test("a page with five synced blocks holds three streams over HTTP/1.1, and all over HTTP/2", async () => {
  for (const [protocol, streams] of [
    ["http/1.1", 3],
    ["h2", 6],
  ] as const) {
    Object.assign(globalThis.performance, { getEntriesByType: (type: string) => (type === "navigation" ? [{ name: `${win.location.origin}/`, nextHopProtocol: protocol }] : []) });
    const pages = [await openEditor({ html: "<p>Page</p>" })];
    for (let i = 0; i < 5; i++) pages.push(await openEditor({ html: "<p>Block</p>", pageId: `s${i}`, embedded: true }));
    assert.equal(open().length, streams, protocol);
    // The blocks without a stream ask by themselves.
    server.asked.length = 0;
    await pass(2200);
    const asking = new Set(server.asked.map((a) => a.path).filter((path) => path.startsWith("/api/pages/s")));
    if (streams === 3) for (const id of ["s2", "s3", "s4"]) assert.ok(asking.has(`/api/pages/${id}`), id);
    for (const page of pages) await page.end();
    assert.equal(open().length, 0);
  }
});

test("a guest's tab in the background asks nothing while its channel is down, and still sends what it wrote", async () => {
  const { useSharedLive } = await import("../components/shared-live");
  const state = stateOf("<p>Shared</p>");
  let live: ReturnType<typeof useSharedLive> | null = null;
  function Guest() {
    live = useSharedLive({ token: "t", pageId: "p1", active: true, onVersion: () => {} });
    return null;
  }
  server.answer = () => ({ pgen: "1", version: "1", update: state });
  const page = mount();
  await page.draw(createElement(Guest));
  await until(() => assert.ok(live?.doc));
  const asked = () => server.asked.filter((a) => a.path === "/api/share/t").length;
  await setHidden(true);
  const before = asked();
  await pass(2600);
  assert.equal(asked(), before);
  live!.doc!.getXmlFragment("default").push([new Y.XmlElement("paragraph")]);
  await until(() => assert.equal(asked(), before + 1));
  await setHidden(false);
  await until(() => assert.ok(asked() > before + 1), 4000);
  await page.end();
});
