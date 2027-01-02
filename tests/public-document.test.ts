// The content of a shared or published page, of a record's page and of each
// entry of a database's Feed view goes through one pipeline (#899,
// lib/public-document.ts): block extensions not allowed on published pages
// keep only their text, links get the short addresses on a custom domain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-public-document-"));
const { one, run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command } = await import("../lib/api");
const { publicPage } = await import("../lib/publication");
const { publicDocumentHtml } = await import("../lib/public-document");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Owner", "owner@example.test");
const owner = { id: uid, name: "Owner", email: "owner@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const wid = await createWorkspace(owner.id, "Feed");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const create = async (input: Record<string, unknown>) => ((await command(owner, { workspaceId: wid, spaceId: space, ...input })) as { id: string }).id;
const table = await create({ action: "page.create", title: "Blog", kind: "database" });
const other = await create({ action: "page.create", title: "Über uns", kind: "document", parentId: table });
const row = (await command(owner, { action: "row.create", pageId: table, cells: { title: "Beitrag" } })) as { id: string };
const token = ((await command(owner, { action: "share.create", pageId: table, role: "viewer", includeChildren: true, name: "public" })) as { token: string }).token;

test("record content: disallowed block extensions keep their text, links get short addresses (#899)", async () => {
  const { pages } = await publicPage(token);
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", table))!;
  const body =
    `<p><a href="/#page=${other}">Über uns</a></p>` +
    `<div data-plugin="not-allowed" data-plugin-type="poll" data-plugin-data='{"q":"?"}'>Pizza? Ja (3)</div>`;
  const options = { token, pages: pages as Page[], page, row: row.id, plugins: new Set<string>() };
  const html = await publicDocumentHtml(body, { ...options, customHost: true });
  assert.doesNotMatch(html, /data-plugin/);
  assert.match(html, /Pizza\? Ja \(3\)/);
  assert.match(html, new RegExp(`href="/${other}"`));
  assert.doesNotMatch(html, new RegExp(`/share/${token}`));
  const allowed = await publicDocumentHtml(body, { ...options, plugins: new Set(["not-allowed"]), customHost: false });
  assert.match(allowed, /data-plugin="not-allowed"/);
  assert.match(allowed, new RegExp(`href="/share/${token}/${other}"`));
});

test("pictures of a published document keep their room, without anything about files the link does not serve", async () => {
  const { pages } = await publicPage(token);
  const page = (await one<Page>("SELECT * FROM pages WHERE id=?", other))!;
  const file = async (pageId: string, size: [number, number] | null) => {
    const fid = id();
    await run("INSERT INTO files(id,page_id,name,mime,size,width,height,thumbhash) VALUES(?,?,?,?,?,?,?,?)", fid, pageId, "a.png", "image/png", 10, size?.[0] ?? null, size?.[1] ?? null, size ? "aGFzaA==" : "");
    return fid;
  };
  const elsewhere = await create({ action: "page.create", title: "Intern", kind: "document" });
  const [free, sized, centred, cropped, unknown, secret] = [await file(other, [2000, 1500]), await file(other, [2000, 1500]), await file(other, [300, 200]), await file(other, [300, 200]), await file(other, null), await file(elsewhere, [1234, 567])];
  const body =
    `<img src="/api/files/${free}"><img src="/api/files/${sized}" width="400" alt='"/api/files/${secret}"'><img src="/api/files/${centred}" style="width:50%">` +
    `<img src="/api/files/${cropped}" data-rotate="90"><img src="/api/files/${unknown}"><img src="/api/files/${secret}"><img src="https://example.org/x.png">` +
    // Written by hand, as the published page would have it.
    `<img src="/api/share/${token}/files/${secret}"><img src="/api/share/other/files/${free}">`;
  await run("INSERT INTO documents(page_id,state,html) VALUES(?,?,?) ON CONFLICT(page_id) DO UPDATE SET html=excluded.html", other, new Uint8Array(), body);
  const html = await publicDocumentHtml(body, { token, pages: pages as Page[], page, plugins: new Set<string>(), customHost: false });
  const tags = html.match(/<img[^>]*>/g)!;
  assert.equal(tags.length, 9);
  assert.match(tags[0], /style="width:2000px;aspect-ratio:auto 2000 \/ 1500"/);
  assert.match(tags[0], /data-thumb="aGFzaA=="/);
  // A width somebody set stays; only the height follows from it.
  assert.match(tags[1], /style="aspect-ratio:auto 2000 \/ 1500"/);
  assert.match(tags[1], /width="400"/);
  assert.match(tags[2], /style="width:300px;aspect-ratio:auto 300 \/ 200;width:50%;?"/);
  for (const tag of tags.slice(3)) assert.doesNotMatch(tag, /aspect-ratio|data-thumb/);
  assert.doesNotMatch(html, /1234/);
});

test("the Feed view renders its entries like a record's page, with the share's token (#899)", () => {
  const source = readFileSync(new URL("../components/public-page.tsx", import.meta.url), "utf8");
  const feed = source.slice(source.indexOf('activeView?.type === "feed"'), source.indexOf("public-feed-entry") + 2000);
  const entry = /<ReadOnlyDocument[^>]*\/>/.exec(feed.slice(feed.indexOf("body.trim()")))?.[0] || "";
  assert.match(entry, /shareToken=\{token\}/);
  assert.match(entry, /html=\{await documentHtml\(body, r\.id\)\}/);
});
