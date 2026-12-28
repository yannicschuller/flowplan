// A page link stores one text for everybody who reads the document. Whoever
// may not open the linked page never learns its title from it, nor what it
// is called after a rename; whoever may sees the current title. Text the
// author typed stays (lib/link-labels.ts, lib/link-labels-server.ts,
// lib/link-titles.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { write } from "./rights/pages-content";
import { as, editor, guest, hidden, open, owner, viewer, workspace } from "./rights/world";
import { createHash } from "node:crypto";
import type { Identity } from "../lib/types";
const Y = await import("yjs");
const { all, one, run, id } = await import("../lib/db");
const { pageData } = await import("../lib/api");
const { publicPage } = await import("../lib/publication");
const { sharedContent } = await import("../lib/shared-content");
const { publishedHtml } = await import("../lib/publication");
const { searchWorkspace } = await import("../lib/search-index");
const { exportMarkdown } = await import("../lib/markdown-export");
const { pageExcerpts } = await import("../lib/page-excerpts");
const { linkTargets } = await import("../lib/link-targets");
const { handleMcpMessage } = await import("../lib/mcp");
const { ensureRowDocument, rowDocumentData } = await import("../lib/row-documents");
const { htmlState } = await import("../lib/document-server");
const { whiteboardSnapshotItems } = await import("../lib/whiteboard");
const { identityFromApiToken } = await import("../lib/api-tokens");
const { everyReaderMayOpen } = await import("../lib/link-labels-server");
const { HIDDEN_LINK_LABELS } = await import("../lib/link-labels");

const NEUTRAL = HIDDEN_LINK_LABELS.de;
const chip = (page: string, title: string, more = "") => `<a href="/#page=${page}${more}" data-page-link="">${title}</a>`;
const make = async (space: string, title: string, kind = "document", more: Record<string, unknown> = {}) =>
  (await as(owner, { action: "page.create", workspaceId: workspace, spaceId: space, title, kind, ...more })).id;
const html = async (user: Identity, page: string) => ((await pageData(user, page)) as { html: string }).html;
const stored = async (page: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", page))!.html;
const rename = async (page: string, title: string, by = owner) => await as(by, { action: "page.update", pageId: page, patch: { title } });
const share = async (page: string, user: Identity) =>
  await run("INSERT INTO grants(resource_id,resource_kind,workspace_id,user_id,role) VALUES(?,?,?,?,?)", page, "page", workspace, user.id, "viewer");

test("a member, a guest and a visitor read a neutral label, before and after a rename", async () => {
  const secret = await make(hidden.space, "SECRET plan");
  const doc = await make(open.space, "Linking page");
  await write(doc, `<p>See ${chip(secret, "SECRET plan")} and ${chip(secret, "SECRET plan › first words", "&amp;block=b-1")} and <a href="/#page=${secret}">my own words</a>.</p>`);
  await share(doc, guest);
  await as(owner, { action: "page.publish", pageId: doc, enabled: true });
  const token = (await one<{ public_token: string }>("SELECT public_token FROM pages WHERE id=?", doc))!.public_token;
  const visitor = async () => {
    const s = await publicPage(token, doc);
    return await publishedHtml(await stored(doc), token, (s as unknown as { pages: { id: string }[] }).pages);
  };
  const views = async () => [await html(editor, doc), await html(viewer, doc), await html(guest, doc), await visitor()];
  for (const text of await views()) {
    assert.doesNotMatch(text, /SECRET/);
    assert.match(text, /my own words/);
  }
  assert.ok((await html(viewer, doc)).includes(NEUTRAL));
  assert.match(await html(owner, doc), /SECRET plan/);

  await rename(secret, "SECRET second name");
  assert.doesNotMatch(await stored(doc), /SECRET/, "the new title is not written into the shared text");
  for (const text of await views()) {
    assert.doesNotMatch(text, /SECRET/);
    assert.match(text, /my own words/);
  }
  const own = await html(owner, doc);
  assert.match(own, />SECRET second name</);
  assert.match(own, /SECRET second name › first words/);
  await rename(secret, "SECRET third name");
  assert.match(await html(owner, doc), />SECRET third name</);
  for (const text of await views()) assert.doesNotMatch(text, /SECRET/);

  // The live state of an open editor has none either.
  const state = (await one<{ state: Uint8Array }>("SELECT state FROM documents WHERE page_id=?", doc))!.state;
  const live = new Y.Doc();
  Y.applyUpdate(live, state);
  assert.doesNotMatch(JSON.stringify(live.getXmlFragment("default").toString()), /SECRET/);
  // The store of the editors: a title only for those who may.
  assert.deepEqual(await linkTargets(viewer, [secret], { titles: true }), {});
  assert.equal((await linkTargets(owner, [secret], { titles: true }))[secret].title, "SECRET third name");
});

test("a rename reaches texts the person may not edit, when others there may not open the page", async () => {
  const doc = await make(open.space, "Locked page");
  const theirs = (await as(editor, { action: "space.create", workspaceId: workspace, name: "Editor's own", private: true })).id;
  const secret = (await as(editor, { action: "page.create", workspaceId: workspace, spaceId: theirs, title: "SECRET of the editor", kind: "document" })).id;
  await write(doc, `<p>${chip(secret, "SECRET of the editor")}</p>`);
  await as(owner, { action: "page.update", pageId: doc, patch: { locked: true } });
  await rename(secret, "SECRET renamed by the editor", editor);
  assert.doesNotMatch(await stored(doc), /SECRET/);
  assert.doesNotMatch(await html(viewer, doc), /SECRET/);
  assert.match(await html(editor, doc), /SECRET renamed by the editor/);
});

test("where everybody may open the page, its title is written as before", async () => {
  const target = await make(open.space, "Open plan");
  const doc = await make(open.space, "Open linking page");
  await write(doc, `<p>${chip(target, "Open plan")} ${chip(target, "…")}</p>`);
  assert.equal(await everyReaderMayOpen({ pageId: doc }, { pageId: target }), true);
  await rename(target, "Open plan 2");
  assert.equal((await stored(doc)).match(/>Open plan 2</g)?.length, 2);
  assert.match(await html(viewer, doc), /Open plan 2/);
  // Once the page is shared with a guest who may not open the target, no longer.
  await share(doc, guest);
  assert.equal(await everyReaderMayOpen({ pageId: doc }, { pageId: target }), false);
  assert.doesNotMatch(await html(guest, doc), /Open plan/);
});

test("records and their texts", async () => {
  const row = (await as(owner, { action: "row.create", pageId: hidden.db, cells: { title: "SECRET customer" } })).id;
  const from = (await as(owner, { action: "row.create", pageId: open.db, cells: { title: "Shown customer" } })).id;
  await ensureRowDocument((await one("SELECT * FROM rows WHERE id=?", from)) as never);
  const text = `<p>${chip(hidden.db, "SECRET customer", `&amp;row=${row}`)}</p>`;
  await run("UPDATE row_documents SET html=?,state=? WHERE row_id=?", text, htmlState(text), from);
  const read = async (user: Identity) => JSON.stringify((await rowDocumentData(user, open.db, from)).html);
  assert.doesNotMatch(await read(viewer), /SECRET/);
  assert.match(await read(owner), /SECRET customer/);
  const version = (await one<{ version: number }>("SELECT version FROM rows WHERE id=?", row))!.version;
  await as(owner, { action: "row.update", pageId: hidden.db, rowId: row, version, cells: { title: "SECRET buyer" } });
  assert.doesNotMatch((await one<{ html: string }>("SELECT html FROM row_documents WHERE row_id=?", from))!.html, /SECRET/);
  assert.match(await read(owner), /SECRET buyer/);
});

test("whiteboards", async () => {
  const secret = await make(hidden.space, "SECRET board plan");
  const board = await make(open.space, "Board", "whiteboard");
  await pageData(owner, board);
  const doc = new Y.Doc();
  const item = new Y.Map<unknown>(Object.entries({ type: "sticky", x: 0, y: 0, w: 100, h: 100, text: `[SECRET board plan](/#page=${secret})` }));
  doc.getMap("items").set(id(), item);
  await run("UPDATE whiteboards SET state=? WHERE page_id=?", Buffer.from(Y.encodeStateAsUpdate(doc)), board);
  await run("UPDATE documents SET html=? WHERE page_id=?", `<p>${chip(secret, "SECRET board plan")}</p>`, board);
  assert.doesNotMatch(await html(viewer, board), /SECRET/);
  await rename(secret, "SECRET board plan 2");
  const items = await whiteboardSnapshotItems((await one("SELECT * FROM pages WHERE id=?", board)) as never);
  assert.doesNotMatch(JSON.stringify(items), /SECRET/);
  const link = (await as<{ token: string }>(owner, { action: "share.create", pageId: board, role: "viewer", name: "Link" })).token;
  assert.doesNotMatch(JSON.stringify(await sharedContent(link, board)), /SECRET/);
});

test("search, previews, exports, AI and MCP", async () => {
  const secret = await make(hidden.space, "SECRET zebracrossing");
  const doc = await make(open.space, "Findable page");
  await write(doc, `<p>Findable words ${chip(secret, "SECRET zebracrossing")}</p>`);
  const hits = async (user: Identity, query: string) => JSON.stringify(await searchWorkspace(user, workspace, query));
  assert.ok(!(await hits(viewer, "zebracrossing")).includes(doc));
  assert.doesNotMatch(await hits(viewer, "Findable"), /SECRET/);
  assert.doesNotMatch(JSON.stringify(await pageExcerpts(viewer, [doc])), /SECRET/);
  const read = async (user: Identity) => {
    const session = id();
    await run("INSERT INTO sessions(token,user_id,groups_json,expires) VALUES(?,?,?,?)", createHash("sha256").update(session).digest("hex"), user.id, "[]", Date.now() + 3600_000);
    const { token } = await as<{ token: string }>(user, { action: "token.create", name: "MCP", scope: "read" });
    const reader = (await identityFromApiToken(`Bearer ${token}`))!;
    return JSON.stringify(await handleMcpMessage(reader, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_page", arguments: { pageId: doc } } }));
  };
  assert.doesNotMatch(await read(viewer), /SECRET/);
  assert.match(await read(owner), /SECRET zebracrossing/);
  const exported = async (user: Identity) => Buffer.from((await exportMarkdown(user, { pageId: doc, format: "markdown", includeSubpages: false })).bytes).toString("utf8");
  assert.doesNotMatch(await exported(viewer), /SECRET/);
  assert.match(await exported(owner), /SECRET zebracrossing/);
});

test("notices about a comment", async () => {
  const secret = await make(hidden.space, "SECRET comment plan");
  const doc = await make(open.space, "Commented page");
  await run("DELETE FROM notifications");
  await as(owner, {
    action: "comment.create", pageId: doc,
    content: { type: "doc", content: [{ type: "paragraph", content: [
      { type: "mention", attrs: { userId: viewer.id, label: "viewer" } }, { type: "text", text: " see " },
      { type: "pageMention", attrs: { pageId: secret, label: "SECRET comment plan" } }] }] },
  });
  const notices = await all<{ user_id: string }>("SELECT * FROM notifications WHERE user_id=?", viewer.id);
  assert.equal(notices.length, 1);
  assert.doesNotMatch(JSON.stringify(notices), /SECRET/);
});
