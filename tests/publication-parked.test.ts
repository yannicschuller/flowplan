// "Im Web veröffentlichen" off and on again (#1413, modules/publishing/publication.ts
// parkPublication): the same address comes back with its password, end
// date, sub-pages and copy setting. While off nothing of it is served –
// the address answers 404 like any unknown one, the settings read as
// unpublished – and a takedown (report, administrator) forgets it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { tokenResult } from "./helpers/token-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-publication-parked-"));
const { id, run, one } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { publicTree, publicationSettings, publishPage } = await import("../modules/publishing/publication");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.com`);
  return { id: uid, name, email: `${name}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const owner = await user("owner"),
  wid = await createWorkspace(owner.id, "Kunden"),
  space = (await bootstrap(owner, wid)).spaces[0].id;
const create = async (title: string, parentId?: string, spaceId = space) =>
  createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId, title, parentId })).id;
const tokenOf = async (pageId: string) => (await one<{ public_token: string | null }>("SELECT public_token FROM pages WHERE id=?", pageId))?.public_token ?? null;
const pageOf = async (pageId: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pageId))!;
const status = (code: number) => (e: { status?: number }) => e.status === code;

test("switched off and on again, a publication keeps its address and settings", async () => {
  const root = await create("Lieferung");
  for (const title of ["Teil 1", "Teil 2", "Teil 3"]) await create(title, root);
  await command(owner, { action: "page.publish", pageId: root, enabled: true, includeChildren: true, autoChildren: true, allowCopy: false, sidebar: false });
  await command(owner, { action: "publication.protect", pageId: root, password: "kunde-123", expiresAt: Date.now() + 30 * 86400_000 });
  const token = (await tokenOf(root))!;
  const before = await publicationSettings(root);
  assert.equal(before.count, 4);

  await command(owner, { action: "page.publish", pageId: root, enabled: false });
  // Off: nothing served, nothing reads as published.
  assert.equal(await tokenOf(root), null);
  await assert.rejects(publicTree(token), status(404));
  const off = await publicationSettings(root);
  assert.equal(off.password, false);
  assert.equal(off.expiresAt, null);
  assert.equal(off.includeChildren, false);
  assert.equal(await one("SELECT 1 FROM publications WHERE page_id=?", root), undefined);
  assert.equal(await one("SELECT 1 FROM pages WHERE public_token=?", token), undefined);

  // On again, as the switch sends it (nothing but `enabled`).
  await command(owner, { action: "page.publish", pageId: root, enabled: true });
  assert.equal(await tokenOf(root), token, "the same address");
  const after = await publicationSettings(root);
  assert.equal(after.password, true);
  assert.equal(after.expiresAt, before.expiresAt);
  assert.equal(after.includeChildren, true);
  assert.equal(after.autoChildren, true);
  assert.equal(after.allowCopy, false);
  assert.equal(after.sidebar, false);
  assert.equal(after.count, 4);
  assert.equal(await one("SELECT 1 FROM publication_parked WHERE page_id=?", root), undefined, "kept aside only while off");
});

test("settings sent explicitly win over the kept ones; a page never published starts fresh", async () => {
  const root = await create("Explizit");
  await create("Kind", root);
  await command(owner, { action: "page.publish", pageId: root, enabled: true, includeChildren: true, allowCopy: false });
  const token = await tokenOf(root);
  await command(owner, { action: "page.publish", pageId: root, enabled: false });
  await command(owner, { action: "page.publish", pageId: root, enabled: true, includeChildren: false, allowCopy: true });
  assert.equal(await tokenOf(root), token);
  const s = await publicationSettings(root);
  assert.equal(s.includeChildren, false);
  assert.equal(s.allowCopy, true);

  const fresh = await create("Neu");
  await command(owner, { action: "page.publish", pageId: fresh, enabled: true });
  const n = await publicationSettings(fresh);
  assert.equal(n.includeChildren, false);
  assert.equal(n.allowCopy, true);
  assert.equal(n.password, false);
});

test("a takedown is not brought back by switching on again", async () => {
  const root = await create("Gemeldet");
  await command(owner, { action: "page.publish", pageId: root, enabled: true });
  await command(owner, { action: "publication.protect", pageId: root, password: "geheim-123" });
  const token = await tokenOf(root);
  // Switched off by its owner, then ended for good (a report).
  await command(owner, { action: "page.publish", pageId: root, enabled: false });
  await publishPage(owner, await pageOf(root), false, false, undefined, undefined, undefined, undefined, undefined, { park: false });
  await command(owner, { action: "page.publish", pageId: root, enabled: true });
  assert.notEqual(await tokenOf(root), token);
  assert.equal((await publicationSettings(root)).password, false);
});

test("a space's publication comes back with its address and password", async () => {
  const site = createdResult(await command(owner, { action: "space.create", workspaceId: wid, name: "Website" })).id;
  const start = await create("Start", undefined, site);
  await create("Über uns", undefined, site);
  const first = tokenResult(await command(owner, { action: "space.publish", spaceId: site, enabled: true, allowCopy: false }));
  await command(owner, { action: "publication.protect", pageId: start, password: "website-123" });
  const off = z.object({ published: z.boolean(), token: z.string().nullable() }).parse(await command(owner, { action: "space.publish", spaceId: site, enabled: false }));
  assert.equal(off.published, false);
  assert.equal(off.token, null);
  await assert.rejects(publicTree(first.token), status(404));
  const again = z
    .object({ token: z.string(), startPageId: z.string(), settings: z.object({ password: z.boolean(), allowCopy: z.boolean() }) })
    .parse(await command(owner, { action: "space.publish", spaceId: site, enabled: true }));
  assert.equal(again.token, first.token);
  assert.equal(again.startPageId, start);
  assert.equal(again.settings.password, true);
  assert.equal(again.settings.allowCopy, false);
});
