// #1749: tags and properties of pages through MCP: set_page_properties, and
// the frontmatter of create_page and update_page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-page-properties-"));
const { run, one, id } = await import("../lib/db");
const { createWorkspace, createPage } = await import("../lib/seed");
const { command } = await import("../lib/api");
const { handleMcpMessage, mcpToolNames } = await import("../lib/mcp");
const { pageTagNames } = await import("../lib/page-properties-server");

async function person(name: string, apiScope: "read" | "write" = "write") {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name.toLowerCase()}@example.test`);
  return { id: uid, name, email: `${name.toLowerCase()}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "", apiScope } as unknown as Identity;
}
const ana = await person("Ana"),
  ben = await person("Ben"),
  cleo = await person("Cleo");
const wid = await createWorkspace(ana.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, cleo.id, "viewer");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
for (const property of [
  { name: "Status", type: "select", options: ["Open", "Done"] },
  { name: "Date", type: "date" },
  { name: "Owner", type: "person" },
  { name: "Topics", type: "multiselect", options: ["A", "B"] },
  { name: "Final", type: "checkbox" },
  { name: "Count", type: "number" },
  { name: "Position", type: "number" },
])
  await command(ana, { action: "property.save", workspaceId: wid, ...property });

type Meta = { tags: string[]; properties: Record<string, unknown>; availableProperties: { name: string; type: string; options?: string[] }[] };
let seq = 0;
async function call(user: Identity, name: string, args: Record<string, unknown>) {
  const answer = (await handleMcpMessage(user, { jsonrpc: "2.0", id: ++seq, method: "tools/call", params: { name, arguments: args } })) as unknown as {
    result: { content: { text: string }[]; isError?: boolean };
  };
  return { error: !!answer.result.isError, text: answer.result.content[0].text };
}
async function ok<T = Record<string, unknown>>(user: Identity, name: string, args: Record<string, unknown>) {
  const answer = await call(user, name, args);
  assert.equal(answer.error, false, answer.text);
  return JSON.parse(answer.text) as T;
}
const meta = async (pageId: string) => {
  const { tags, properties } = await ok<Meta>(ana, "set_page_properties", { pageId, addTags: [] });
  return { tags, properties };
};
const html = async (pageId: string) => (await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", pageId))!.html;

test("set_page_properties sets, adds, removes and clears", async () => {
  const pageId = await createPage(wid, space, ana.id, "Notes");
  const first = await ok<Meta>(ben, "set_page_properties", {
    pageId,
    tags: ["meeting", "1on1"],
    properties: { status: "open", Date: "2026-12-25", Owner: "ben@example.test", Topics: ["A", "B"], Final: true, Count: 3 },
  });
  assert.deepEqual(first.tags, ["meeting", "1on1"]);
  assert.deepEqual(first.properties, { Status: "Open", Date: "2026-12-25", Owner: "Ben", Topics: ["A", "B"], Final: true, Count: 3 });
  assert.deepEqual(first.availableProperties.find((p) => p.name === "Status"), { name: "Status", type: "select", options: ["Open", "Done"] });
  const second = await ok<Meta>(ben, "set_page_properties", { pageId, addTags: ["weekly"], removeTags: ["1ON1"], properties: { Status: null, Count: 4 } });
  assert.deepEqual(second.tags, ["meeting", "weekly"]);
  assert.deepEqual(second.properties, { Date: "2026-12-25", Owner: "Ben", Topics: ["A", "B"], Final: true, Count: 4 });
});

test("unknown names and values that do not fit change nothing and say what there is", async () => {
  const pageId = await createPage(wid, space, ana.id, "Strict");
  const unknown = await call(ben, "set_page_properties", { pageId, tags: ["never"], properties: { Status: "Open", Source: "Zoom" } });
  assert.equal(unknown.error, true);
  assert.match(unknown.text, /Unknown property: Source\..*Status \(select\)/);
  const option = await call(ben, "set_page_properties", { pageId, properties: { Status: "Later" } });
  assert.match(option.text, /unknown option\. Options: Open, Done\./);
  assert.match((await call(ben, "set_page_properties", { pageId, properties: { Owner: "Nobody" } })).text, /no member/);
  assert.match((await call(ben, "set_page_properties", { pageId, properties: { Date: "tomorrow" } })).text, /invalid value/);
  assert.match((await call(ben, "set_page_properties", { pageId })).text, /Nothing to change/);
  assert.deepEqual(await meta(pageId), { tags: [], properties: {} });
});

test("the rights of the app: viewers, read tokens, locked and encrypted pages", async () => {
  const pageId = await createPage(wid, space, ana.id, "Rights");
  assert.equal((await call(cleo, "set_page_properties", { pageId, addTags: ["x"] })).error, true);
  const reader = { ...ben, apiScope: "read" } as Identity;
  assert.equal(mcpToolNames(reader).includes("set_page_properties"), false);
  assert.match((await call(reader, "set_page_properties", { pageId, addTags: ["x"] })).text, /only read/);
  await run("UPDATE pages SET locked=1 WHERE id=?", pageId);
  assert.equal((await call(ben, "set_page_properties", { pageId, addTags: ["x"] })).error, true);
  assert.deepEqual(await pageTagNames(pageId), []);
  const vault = id();
  await run("INSERT INTO spaces(id,workspace_id,name,icon,visibility,owner_id,encrypted) VALUES(?,?,?,?,?,?,1)", vault, wid, "Vault", "", "workspace", ana.id);
  const sealed = await createPage(wid, vault, ana.id, "Sealed");
  assert.match((await call(ana, "set_page_properties", { pageId: sealed, addTags: ["x"] })).text, /encrypted/i);
});

test("create_page takes the frontmatter over", async () => {
  const made = await ok<{ id: string; warning?: string }>(ben, "create_page", {
    workspaceId: wid,
    spaceId: space,
    title: "Weekly",
    markdown: "---\ntitle: Weekly\ntags: [meeting, 1on1]\naliases: [Jour fixe]\nstatus: Done\ndate: 2026-12-25\nOwner: Ana\n---\n\n## Agenda\n\nText",
  });
  assert.equal(made.warning, undefined);
  assert.deepEqual(await meta(made.id), { tags: ["meeting", "1on1"], properties: { Status: "Done", Date: "2026-12-25", Owner: "Ana" } });
  assert.match(await html(made.id), /^<h2[^>]*>Agenda<\/h2>/);
  assert.doesNotMatch(await html(made.id), /meeting|<hr/);
  assert.equal((await one<{ aliases: string }>("SELECT aliases FROM pages WHERE id=?", made.id))!.aliases, '["Jour fixe"]');
});

test("what cannot be set stays readable in the text and is named", async () => {
  const made = await ok<{ id: string; warning: string }>(ben, "create_page", {
    workspaceId: wid,
    spaceId: space,
    title: "Partly",
    markdown: "---\ntags: [meeting]\nstatus: Later\nsource: Zoom\nCount: 2\n---\nText",
  });
  assert.match(made.warning, /Unknown properties: source\./);
  assert.match(made.warning, /Options: Open, Done\./);
  assert.deepEqual(await meta(made.id), { tags: ["meeting"], properties: { Count: 2 } });
  const text = await html(made.id);
  assert.match(text, /<pre>.*status: Later\nsource: Zoom/s);
  assert.doesNotMatch(text, /Count/);
  assert.equal(await one("SELECT 1 FROM page_property_defs WHERE workspace_id=? AND lower(name)='source'", wid), undefined);
});

test("update_page: a page read and written back keeps its tags and properties", async () => {
  const pageId = await createPage(wid, space, ana.id, "Round");
  await ok(ben, "set_page_properties", { pageId, tags: ["meeting", "weekly"], properties: { Status: "Open", Final: true, Topics: ["B"], Position: 2 } });
  await ok(ben, "update_page", { pageId, markdown: "Old" });
  const before = await meta(pageId);
  assert.deepEqual(before.tags, ["meeting", "weekly"], "a text without frontmatter leaves them");
  const read = (await call(ben, "read_page", { pageId })).text;
  const markdown = read.slice(read.indexOf("---\n"), read.lastIndexOf("\n")).replace("Old", "New");
  const answer = await ok<{ warning?: string }>(ben, "update_page", { pageId, markdown });
  assert.equal(answer.warning, undefined);
  assert.deepEqual(await meta(pageId), before);
  assert.match(await html(pageId), /New/);
  assert.doesNotMatch(await html(pageId), /weekly/);
  // Only what the frontmatter names changes; an empty key clears.
  await ok(ben, "update_page", { pageId, markdown: "---\ntags: [weekly]\nStatus:\n---\nNew" });
  assert.deepEqual(await meta(pageId), { tags: ["weekly"], properties: { Final: true, Topics: ["B"], Position: 2 } });
  // Added text is text.
  await ok(ben, "update_page", { pageId, mode: "append", markdown: "---\ntags: [other]\n---\n" });
  assert.deepEqual((await meta(pageId)).tags, ["weekly"]);
});

test("a text that starts with a rule stays as it is", async () => {
  const made = await ok<{ id: string; warning?: string }>(ben, "create_page", { workspaceId: wid, spaceId: space, title: "Rule", markdown: "---\n\nJust text\n\n---\n\nMore" });
  assert.equal(made.warning, undefined);
  assert.equal((await html(made.id)).match(/<hr/g)?.length, 2);
});
