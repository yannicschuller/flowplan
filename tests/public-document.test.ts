// The content of a shared or published page, of a record's page and of each
// entry of a database's Feed view goes through one pipeline (#899,
// modules/publishing/public-document.ts): block extensions not allowed on published pages
// keep only their text, links get the short addresses on a custom domain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { tokenResult } from "./helpers/token-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-public-document-"));
const { one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command } = await import("../modules/api/api");
const { publicPage } = await import("../modules/publishing/publication");
const { publicDocumentHtml } = await import("../modules/publishing/public-document");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Owner", "owner@example.test");
const owner: Identity = { id: uid, name: "Owner", email: "owner@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Feed");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const create = async <Input extends { action: string }>(input: Input) => createdResult(await command(owner, { workspaceId: wid, spaceId: space, ...input })).id;
const table = await create({ action: "page.create", title: "Blog", kind: "database" });
const other = await create({ action: "page.create", title: "Über uns", kind: "document", parentId: table });
const row = createdResult(await command(owner, { action: "row.create", pageId: table, cells: { title: "Beitrag" } }));
const token = tokenResult(await command(owner, { action: "share.create", pageId: table, role: "viewer", includeChildren: true, name: "public" })).token;

test("record content: disallowed block extensions keep their text, links get short addresses (#899)", async () => {
  const { pages } = await publicPage(token);
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", table))!;
  const body =
    `<p><a href="/#page=${other}">Über uns</a></p>` +
    `<div data-plugin="not-allowed" data-plugin-type="poll" data-plugin-data='{"q":"?"}'>Pizza? Ja (3)</div>`;
  const options = { token, pages: pages, page, row: row.id, plugins: new Set<string>() };
  const html = await publicDocumentHtml(body, { ...options, customHost: true });
  assert.doesNotMatch(html, /data-plugin/);
  assert.match(html, /Pizza\? Ja \(3\)/);
  assert.match(html, new RegExp(`href="/${other}"`));
  assert.doesNotMatch(html, new RegExp(`/share/${token}`));
  const allowed = await publicDocumentHtml(body, { ...options, plugins: new Set(["not-allowed"]), customHost: false });
  assert.match(allowed, /data-plugin="not-allowed"/);
  assert.match(allowed, new RegExp(`href="/share/${token}/${other}"`));
});

test("the Feed view renders its entries like a record's page, with the share's token (#899)", () => {
  const source = readFileSync(new URL("../modules/publishing/ui/public-page.tsx", import.meta.url), "utf8");
  const feed = source.slice(source.indexOf('activeView?.type === "feed"'), source.indexOf("public-feed-entry") + 2000);
  const entry = /<ReadOnlyDocument[^>]*\/>/.exec(feed.slice(feed.indexOf("body.trim()")))?.[0] || "";
  assert.match(entry, /shareToken=\{token\}/);
  assert.match(entry, /html=\{await documentHtml\(body, r\.id\)\}/);
});
