// Sub-spaces (#818, modules/workspaces/subspaces.ts, modules/workspaces/permissions.ts spaceRole()):
// inherited and own access (narrower than the parent's), three levels and
// no more, and that nothing of a sub-space someone may not see reaches
// them – page access, the bootstrap's sidebar, search, backlinks, the
// archive export, moves in and out, the trash, deleting with the pages
// going to the parent, duplicating and the overview settings.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { createdResult } from "./helpers/created-result";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity, Page, Space } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-subspaces-"));
const { id, run, one, all } = await import("../modules/platform/db");
const { command, bootstrap, pageData } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { pageRole, requirePage, spaceRole, workspaceRoles } = await import("../modules/workspaces/permissions");
const { searchWorkspace } = await import("../modules/search/search-index");
const { textBacklinks } = await import("../modules/document-model/text-backlinks");
const { exportArchive, readZip } = await import("../modules/import-export/archive");
const { withReadMemo } = await import("../modules/platform/read-memo");
const { rootSpaces, spaceAncestors, spaceDescendants, subtreeHeight, parseSubspaceHash, subspaceHash, pinnedIds, sortOverviewPages } = await import("../modules/workspaces/subspace-tree");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}-${uid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const act = async <Input extends { action: string }>(who: Identity, input: Input): Promise<any> => await command(who, input);
const space = async (sid: string) => (await one<Space>("SELECT * FROM spaces WHERE id=?", sid))!;
const page = async (pid: string) => (await one<Page>("SELECT * FROM pages WHERE id=?", pid))!;
const reads = async (who: Identity, pid: string) => !!(await pageRole(who, await page(pid)));
async function newPage(who: Identity, wid: string, sid: string, title: string, html = "") {
  const { id: pid } = createdResult(await act(who, { action: "page.create", workspaceId: wid, spaceId: sid, title }));
  if (html) await run("UPDATE documents SET html=? WHERE page_id=?", html, pid);
  return pid;
}
async function rejects(promise: Promise<unknown>, status: number) {
  await assert.rejects(promise, (e: { status?: number }) => e.status === status);
}

async function fixture() {
  const owner = await user("Owner"),
    alice = await user("Alice"),
    bob = await user("Bob"),
    carol = await user("Carol");
  const wid = await createWorkspace(owner.id, "Acme", false, false);
  await run("INSERT INTO members VALUES(?,?,?)", wid, alice.id, "editor");
  await run("INSERT INTO members VALUES(?,?,?)", wid, bob.id, "editor");
  await run("INSERT INTO members VALUES(?,?,?)", wid, carol.id, "viewer");
  const firma = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
  const hr = (await act(owner, { action: "group.create", workspaceId: wid, name: "HR" })).id;
  await run("INSERT INTO group_members(group_id,user_id) VALUES(?,?) ON CONFLICT DO NOTHING", hr, alice.id);
  // Handbuch inherits; Personal has its own access: group HR edits.
  const handbuch = (await act(bob, { action: "space.create", workspaceId: wid, name: "Handbuch", parentId: firma })).id;
  const personal = (await act(owner, { action: "space.create", workspaceId: wid, name: "Personal", parentId: firma, private: true })).id;
  await act(owner, { action: "grant.set", resourceId: personal, groupId: hr, role: "editor" });
  const welcome = await newPage(owner, wid, firma, "Willkommen");
  const onboarding = await newPage(bob, wid, handbuch, "Onboarding", "<p>Erste Woche</p>");
  const salaries = await newPage(owner, wid, personal, "Gehaltsbänder", `<p>geheimwortzebra <a href="#page=${onboarding}">Onboarding</a></p>`);
  return { owner, alice, bob, carol, wid, firma, hr, handbuch, personal, welcome, onboarding, salaries };
}

test("the pure tree helpers", () => {
  const spaces = [
    { id: "a", parent_id: null },
    { id: "b", parent_id: "a" },
    { id: "c", parent_id: "b" },
    { id: "d", parent_id: "c" },
    { id: "x", parent_id: "hidden" },
  ];
  assert.deepEqual(rootSpaces(spaces).map((s) => s.id), ["a", "x"]);
  assert.deepEqual(spaceAncestors(spaces, spaces[3]).map((s) => s.id), ["c", "b", "a"]);
  assert.deepEqual(spaceDescendants(spaces, "a").map((s) => s.id), ["b", "c", "d"]);
  assert.equal(subtreeHeight(spaces, "a"), 3);
  assert.equal(subtreeHeight(spaces, "d"), 0);
  // A loop ends.
  assert.deepEqual(spaceAncestors([{ id: "p", parent_id: "q" }, { id: "q", parent_id: "p" }], { id: "p", parent_id: "q" }).map((s) => s.id), ["q"]);
  const uuid = "0b7a1e3c-6f0e-4c39-9b8e-0d6c1f1c2a11";
  assert.equal(parseSubspaceHash(`#${subspaceHash(uuid)}`), uuid);
  assert.equal(parseSubspaceHash("#space/nope"), null);
  assert.deepEqual(pinnedIds('["a","a",3,"b"]'), ["a", "b"]);
  assert.deepEqual(pinnedIds("{"), []);
  const listed = sortOverviewPages([{ title: "b", updated_at: "2026-01-02" }, { title: "a", updated_at: "2026-01-03" }], "updated", true);
  assert.deepEqual(listed.map((p) => p.title), ["a", "b"]);
});

test("inherited access follows the parent, own access is narrower", async () => {
  const f = await fixture();
  // Inherited: everyone who sees Firma, with the same role.
  assert.equal(await reads(f.carol, f.onboarding), true);
  assert.equal(await spaceRole(f.carol, await space(f.handbuch)), "viewer");
  await rejects(requirePage(f.carol, f.onboarding, true), 403);
  // Own: only the owner and HR – not Bob or Carol, who see Firma.
  assert.equal(await reads(f.owner, f.salaries), true);
  assert.equal(await reads(f.alice, f.salaries), true);
  assert.equal(await reads(f.bob, f.salaries), false);
  assert.equal(await reads(f.carol, f.salaries), false);
  await rejects(requirePage(f.bob, f.salaries), 403);
  await rejects(pageData(f.carol, f.salaries), 403);
  // Grants on a sub-space with inherited access do not count.
  await run("INSERT INTO grants(resource_id,user_id,group_id,role,resource_kind,workspace_id) VALUES(?,?,?,?,?,?)", f.handbuch, f.carol.id, "", "editor", "space", f.wid);
  assert.equal(await spaceRole(f.carol, await space(f.handbuch)), "viewer");
  // The bulk roles agree.
  await withReadMemo(async () => {
    const roles = await workspaceRoles(f.carol, f.wid);
    assert.equal(roles.roles.get(f.salaries), null);
    assert.equal(roles.roles.get(f.onboarding), "viewer");
  });
  // Switching to the parent's access opens it – only for who sees it.
  const s = await space(f.personal);
  await rejects(act(f.bob, { action: "space.update", spaceId: f.personal, name: s.name, private: false, version: s.version }), 403);
  await act(f.owner, { action: "space.update", spaceId: f.personal, name: s.name, private: false, version: s.version });
  assert.equal(await reads(f.carol, f.salaries), true);
});

test("a sub-space below a private space and in nested levels: at most three", async () => {
  const f = await fixture();
  const a = (await act(f.alice, { action: "space.create", workspaceId: f.wid, name: "A", parentId: f.personal })).id;
  const b = (await act(f.alice, { action: "space.create", workspaceId: f.wid, name: "B", parentId: a })).id;
  const deep = await newPage(f.alice, f.wid, b, "Tief");
  // Inherited through two levels from Personal's own access.
  assert.equal(await reads(f.alice, deep), true);
  assert.equal(await reads(f.owner, deep), true);
  assert.equal(await reads(f.bob, deep), false);
  assert.equal(await reads(f.carol, deep), false);
  // A fourth level is refused, so is a sub-space where one cannot write.
  await rejects(act(f.alice, { action: "space.create", workspaceId: f.wid, name: "C", parentId: b }), 409);
  await rejects(act(f.bob, { action: "space.create", workspaceId: f.wid, name: "X", parentId: f.personal }), 403);
  await rejects(act(f.carol, { action: "space.create", workspaceId: f.wid, name: "X", parentId: f.firma }), 403);
  // Own access in the third level: only Alice (its owner) – narrower again.
  const sb = await space(b);
  await act(f.alice, { action: "space.update", spaceId: b, name: sb.name, private: true, version: sb.version });
  assert.equal(await reads(f.owner, deep), false);
  assert.equal(await reads(f.alice, deep), true);
  // Moving A under Handbuch would make four levels with B below: refused;
  // a level of its own makes it fit.
  await rejects(act(f.owner, { action: "space.move", workspaceId: f.wid, spaceId: b, parentId: b }), 403);
  await act(f.owner, { action: "space.move", workspaceId: f.wid, spaceId: a, parentId: f.handbuch });
  assert.equal((await space(a)).parent_id, f.handbuch);
  await rejects(act(f.owner, { action: "space.move", workspaceId: f.wid, spaceId: f.handbuch, parentId: a }), 400);
  await rejects(act(f.alice, { action: "space.move", workspaceId: f.wid, spaceId: f.handbuch, parentId: a }), 403);
});

test("the sidebar, search, backlinks and the archive leave out what one may not see", async () => {
  const f = await fixture();
  const boot = (who: Identity) => bootstrap(who, f.wid);
  const carol = await boot(f.carol);
  assert.ok(carol.spaces.some((s) => s.id === f.handbuch && s.parent_id === f.firma));
  assert.ok(!carol.spaces.some((s) => s.id === f.personal));
  assert.ok(!carol.pages.some((p) => p.id === f.salaries));
  const alice = await boot(f.alice);
  assert.ok(alice.spaces.some((s) => s.id === f.personal));
  assert.ok(alice.pages.some((p) => p.id === f.salaries));
  // Search.
  assert.equal((await searchWorkspace(f.carol, f.wid, "geheimwortzebra")).length, 0);
  assert.ok((await searchWorkspace(f.alice, f.wid, "geheimwortzebra")).some((r) => r.id === f.salaries || ("pageId" in r && r.pageId === f.salaries)));
  // Backlinks to Onboarding from the hidden page.
  const target = await page(f.onboarding);
  assert.equal((await textBacklinks(f.carol, target, undefined, 100, { scan: true })).length, 0);
  assert.equal((await textBacklinks(f.alice, target, undefined, 100, { scan: true })).length, 1);
  // The archive export.
  const entry = z.object({ id: z.string() });
  const archive = z.object({ spaces: z.array(entry.extend({ parent_id: z.string().nullish() })), pages: z.array(entry) });
  function assertArchive(value: z.JSONType): asserts value is z.infer<typeof archive> {
    archive.parse(value);
  }
  const exported = async (who: Identity) => {
    const zip = await exportArchive(who, f.wid);
    const entries = await readZip(zip);
    const manifest = JSON.parse(String(entries.get("flowplan.json")));
    assertArchive(manifest);
    return manifest;
  };
  const carolArchive = await exported(f.carol);
  assert.ok(!carolArchive.pages.some((p) => p.id === f.salaries));
  assert.ok(!carolArchive.spaces.some((s) => s.id === f.personal));
  const aliceArchive = await exported(f.alice);
  assert.equal(aliceArchive.spaces.find((s) => s.id === f.personal)?.parent_id, f.firma);
});

test("moving pages in and out changes who sees them; no move into a sub-space one cannot write in", async () => {
  const f = await fixture();
  const note = await newPage(f.bob, f.wid, f.handbuch, "Notiz");
  await rejects(act(f.bob, { action: "page.move", pageId: note, spaceId: f.personal }), 403);
  await act(f.alice, { action: "page.move", pageId: note, spaceId: f.personal });
  assert.equal((await page(note)).space_id, f.personal);
  assert.equal(await reads(f.carol, note), false);
  assert.equal(await reads(f.bob, note), false);
  await act(f.alice, { action: "page.move", pageId: note, spaceId: f.handbuch });
  assert.equal(await reads(f.carol, note), true);
});

test("trash: a sub-space with everything below, restored together; pages to the parent", async () => {
  const f = await fixture();
  const inner = (await act(f.alice, { action: "space.create", workspaceId: f.wid, name: "Intern", parentId: f.personal })).id;
  const innerPage = await newPage(f.alice, f.wid, inner, "Intern-Seite");
  const s = await space(f.personal);
  await act(f.owner, { action: "space.delete", spaceId: f.personal, version: s.version, confirmName: s.name });
  assert.ok((await space(f.personal)).deleted_at);
  assert.ok((await space(inner)).deleted_at);
  assert.ok((await page(innerPage)).deleted_at);
  assert.equal(await reads(f.alice, innerPage), false);
  // The inner one comes back only with its parent.
  const i = await space(inner);
  await rejects(act(f.owner, { action: "space.restore", spaceId: inner, version: i.version }), 409);
  const p = await space(f.personal);
  await act(f.owner, { action: "space.restore", spaceId: f.personal, version: p.version });
  assert.equal((await space(inner)).deleted_at, null);
  assert.equal((await page(innerPage)).deleted_at, null);
  assert.equal(await reads(f.alice, innerPage), true);
  // Deleting with the pages going to the parent: Personal's pages and its
  // sub-space land in Firma. Only who sees Personal may do that.
  const now = await space(f.personal);
  await rejects(act(f.bob, { action: "space.delete", spaceId: f.personal, version: now.version, confirmName: now.name, pagesTo: "parent" }), 403);
  await act(f.owner, { action: "space.delete", spaceId: f.personal, version: now.version, confirmName: now.name, pagesTo: "parent" });
  assert.equal((await page(f.salaries)).space_id, f.firma);
  assert.equal((await page(f.salaries)).deleted_at, null);
  assert.equal((await space(inner)).parent_id, f.firma);
  assert.ok((await space(f.personal)).deleted_at);
  assert.equal(await reads(f.carol, f.salaries), true);
  // Purging the parent takes its sub-spaces along.
  const firmaCopy = (await act(f.owner, { action: "space.create", workspaceId: f.wid, name: "Weg" })).id;
  const sub = (await act(f.owner, { action: "space.create", workspaceId: f.wid, name: "Weg/Sub", parentId: firmaCopy })).id;
  await newPage(f.owner, f.wid, sub, "Weg-Seite");
  let w = await space(firmaCopy);
  await act(f.owner, { action: "space.delete", spaceId: firmaCopy, version: w.version, confirmName: w.name });
  w = await space(firmaCopy);
  await act(f.owner, { action: "space.purge", spaceId: firmaCopy, version: w.version, confirmName: w.name });
  assert.equal(await one("SELECT 1 FROM spaces WHERE id IN (?,?)", firmaCopy, sub), undefined);
  // The last top-level space stays; sub-spaces do not count.
  const f2 = await space(f.firma);
  await rejects(act(f.owner, { action: "space.delete", spaceId: f.firma, version: f2.version, confirmName: f2.name }), 409);
});

test("duplicating a space copies the sub-spaces the person sees, never more", async () => {
  const f = await fixture();
  const bobs = (await act(f.bob, { action: "space.create", workspaceId: f.wid, name: "Bobs", parentId: f.firma, private: true })).id;
  await newPage(f.bob, f.wid, bobs, "Bobs Seite");
  await act(f.owner, { action: "space.overview", spaceId: f.personal, pinned: [f.salaries], overview: "list" });
  const s = await space(f.firma);
  const copy = (await act(f.owner, { action: "space.duplicate", spaceId: f.firma, version: s.version, name: "Firma 2", visibility: "team" })).id;
  const subs = await all<Space>("SELECT * FROM spaces WHERE parent_id=?", copy);
  assert.deepEqual(subs.map((x) => x.name).sort(), ["Handbuch", "Personal"]);
  const personalCopy = subs.find((x) => x.name === "Personal")!;
  assert.equal(personalCopy.visibility, "private");
  assert.equal(personalCopy.overview, "list");
  const pinned = JSON.parse(personalCopy.pinned!);
  assert.equal(pinned.length, 1);
  assert.notEqual(pinned[0], f.salaries);
  // The copy's own access is the copier's alone: HR's grant is not copied.
  const copiedPage = (await one<{ id: string }>("SELECT id FROM pages WHERE space_id=?", personalCopy.id))!.id;
  assert.equal(await reads(f.alice, copiedPage), false);
});

test("the overview settings: who may write, only own pages", async () => {
  const f = await fixture();
  await rejects(act(f.carol, { action: "space.overview", spaceId: f.handbuch, description: "x" }), 403);
  await rejects(act(f.bob, { action: "space.overview", spaceId: f.personal, description: "x" }), 403);
  const saved = await act(f.bob, { action: "space.overview", spaceId: f.handbuch, description: "Alles für neue Leute", pinned: [f.onboarding, f.welcome], overview: "cards" });
  assert.deepEqual(saved.pinned, [f.onboarding]);
  assert.equal((await space(f.handbuch)).description, "Alles für neue Leute");
  await rejects(act(f.bob, { action: "space.overview", spaceId: f.handbuch, overview: "page", overviewPage: f.welcome }), 400);
  await act(f.bob, { action: "space.overview", spaceId: f.handbuch, overview: "page", overviewPage: f.onboarding });
  assert.equal((await space(f.handbuch)).overview_page, f.onboarding);
  // The access list of a sub-space for who manages it (Bob owns Handbuch).
  const info = await act(f.bob, { action: "space.access", spaceId: f.handbuch });
  assert.equal(info.spaceId, f.handbuch);
  await rejects(act(f.alice, { action: "space.access", spaceId: f.handbuch }), 403);
});

test("emptying the trash removes a space with its sub-spaces, in any order", async () => {
  const f = await fixture();
  const gone = (await act(f.owner, { action: "space.create", workspaceId: f.wid, name: "Alt" })).id;
  const a = (await act(f.owner, { action: "space.create", workspaceId: f.wid, name: "Alt/A", parentId: gone })).id;
  const b = (await act(f.owner, { action: "space.create", workspaceId: f.wid, name: "Alt/A/B", parentId: a })).id;
  await newPage(f.owner, f.wid, b, "Tief unten");
  const s = await space(gone);
  await act(f.owner, { action: "space.delete", spaceId: gone, version: s.version, confirmName: s.name });
  await act(f.owner, { action: "trash.empty", workspaceId: f.wid });
  assert.equal(await one("SELECT 1 FROM spaces WHERE id IN (?,?,?)", gone, a, b), undefined);
  assert.equal(await one("SELECT 1 FROM pages WHERE space_id IN (?,?,?)", gone, a, b), undefined);
});

test("a space closed to the AI closes its sub-spaces too", async () => {
  const f = await fixture();
  const inner = (await act(f.alice, { action: "space.create", workspaceId: f.wid, name: "Intern", parentId: f.personal })).id;
  const { withSubspaces } = await import("../modules/workspaces/subspaces");
  const blocked = await withSubspaces(new Set([f.firma]));
  for (const sid of [f.firma, f.handbuch, f.personal, inner]) assert.ok(blocked.has(sid), sid);
  assert.ok(!(await withSubspaces(new Set([f.handbuch]))).has(f.personal));
});
