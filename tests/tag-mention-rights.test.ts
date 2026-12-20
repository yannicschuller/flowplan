// Tags in the text (#984): a name no tag has creates the tag with the
// rights of creating one elsewhere – what the editor sends (tag.save for
// the page's space) – and the chip does not tag the page. Flowplan's own
// Markdown over MCP reads a tag chip back only for a tag the page may use.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-tag-mention-"));
const { all, run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { htmlState, stateHtml } = await import("../lib/document-server");
const { mcpMarkdownHtml } = await import("../lib/mcp-blocks");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const owner = await account("Olga"),
  editor = await account("Emil"),
  viewer = await account("Vera"),
  guest = await account("Gustav");
const wid = await createWorkspace(owner.id, "Agentur");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
await run("INSERT INTO members VALUES(?,?,?)", wid, guest.id, "viewer");
await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, guest.id);
const team = (await bootstrap(owner, wid)).spaces[0].id;
const act = async (as: Identity, input: Record<string, unknown>) => (await command(as, input)) as { id: string } & Record<string, unknown>;
const page = (await act(owner, { action: "page.create", workspaceId: wid, spaceId: team, title: "Notizen", kind: "document" })).id;
// What the editor sends for "Tag „…“ erstellen" (components/editor.tsx).
const createFromText = (as: Identity, name: string) => act(as, { action: "tag.save", workspaceId: wid, name, spaceId: team });

test("members who may edit create a tag of the page's space from the text", async () => {
  const made = await createFromText(editor, "Rückruf");
  const rows = await all<{ id: string; name: string; space_id: string | null }>("SELECT id,name,space_id FROM page_tags WHERE workspace_id=? AND name='Rückruf'", wid);
  assert.deepEqual(rows, [{ id: made.id, name: "Rückruf", space_id: team }]);
  // The same name again is refused (the list offers the existing tag).
  await assert.rejects(async () => await createFromText(editor, "rückruf"), /gibt es|schon/i);
});

test("viewers and guests create no tags", async () => {
  await assert.rejects(async () => await createFromText(viewer, "Lesend"));
  await assert.rejects(async () => await createFromText(guest, "Gast"));
  assert.deepEqual(await all("SELECT 1 FROM page_tags WHERE workspace_id=? AND name IN ('Lesend','Gast')", wid), []);
});

test("a chip survives the collaborative document and does not tag the page", async () => {
  const tagId = (await createFromText(owner, "Kunde A")).id;
  const html = `<p>Siehe <span data-tag="${tagId}" class="tag-mention">#Kunde A</span></p>`;
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  assert.match(stateHtml(doc), new RegExp(`<span data-tag="${tagId}" class="tag-mention">#Kunde A</span>`));
  await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), page);
  assert.deepEqual(await all("SELECT 1 FROM page_tag_links WHERE page_id=?", page), []);
});

test("MCP: a tag directive becomes a chip only for a tag of the page's workspace and space", async () => {
  const tagId = (await act(owner, { action: "tag.save", workspaceId: wid, name: "Strategie", spaceId: null })).id;
  const other = (await act(owner, { action: "space.create", workspaceId: wid, name: "Anderer Bereich" })).id;
  const foreign = (await act(owner, { action: "tag.save", workspaceId: wid, name: "Fremd", spaceId: other })).id;
  const host = { page: { id: page, workspace_id: wid, space_id: team } as never };
  const html = await mcpMarkdownHtml(owner, `Siehe :mention[Alt]{tag=${tagId}} und :mention[Fremd]{tag=${foreign}}`, host, (href) => href);
  assert.match(html, new RegExp(`<span data-tag="${tagId}" class="tag-mention">#Strategie</span>`));
  assert.doesNotMatch(html, new RegExp(foreign));
  assert.match(html, /#Fremd/);
});
