// The SSR loaders (src/server/, e.g. workspaceData for GET /) run in a read
// memo of their own request (app/http-entry.ts), as the API routes do
// (modules/platform/content-locale.ts, withRequestLocale): the start page's
// bootstrap then checks the sidebar's pages with the roles kept from earlier
// requests instead of a few statements per page, a write in the request
// still clears the memo, and two requests never share one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-ssr-read-memo-"));
process.env.APP_URL = "https://app.example.org";
// Counts the SQL statements (modules/platform/runtime-metrics.ts).
process.env.FLOWPLAN_METRICS_LOOP = "1";
const { run, id } = await import("../modules/platform/db");
const { startRuntimeMetrics } = await import("../modules/platform/runtime-metrics");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { memoized, inReadMemo } = await import("../modules/platform/read-memo");
const { handleHttp } = await import("../app/http-entry");
startRuntimeMetrics();

const metrics: typeof globalThis & { flowplanRuntimeMetrics?: { sqlCount: number } } = globalThis;
// Statements are counted on SQLite only (modules/platform/db.ts).
const statements = () => metrics.flowplanRuntimeMetrics?.sqlCount ?? 0;
const counting = async <T>(fn: () => Promise<T>) => {
  const before = statements();
  const value = await fn();
  return { value, statements: statements() - before };
};
const ssr = (render: () => Promise<Response>) => handleHttp(new Request("https://app.example.org/"), render);

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ssr", "ssr@example.test");
const owner: Identity = { id: uid, name: "Ssr", email: "ssr@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Ssr");
const space = (await bootstrap(owner, wid)).spaces[0].id;
for (let i = 0; i < 120; i++) await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: `Seite ${i}`, kind: "document" });
const pages = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: space, title: "Letzte", kind: "document" })).id;

// A change of rights (here a new member) moves the version "roles": the
// next bootstrap checks every page of the sidebar again
// (modules/workspaces/bootstrap-pages.ts, sidebarPages).
const moveRoles = async () => {
  const other = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", other, other, "Other", `${other}@example.test`);
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, other, "viewer");
};

test("an SSR render runs in a read memo: the start page's bootstrap checks the pages from the roles computed once", async () => {
  await moveRoles();
  const outside = await counting(() => bootstrap(owner, wid));
  await moveRoles();
  let inside = { statements: 0, ids: [] as string[] };
  const res = await ssr(async () => {
    const { value, statements } = await counting(() => bootstrap(owner, wid));
    inside = { statements, ids: value.pages.map((p) => p.id) };
    return new Response("ok", { headers: { "content-type": "text/html" } });
  });
  assert.equal(res.status, 200);
  assert.ok(inside.ids.includes(pages));
  assert.deepEqual(inside.ids, outside.value.pages.map((p) => p.id));
  if (metrics.flowplanRuntimeMetrics) {
    assert.ok(outside.statements > 120, `without a memo: ${outside.statements} statements`);
    assert.ok(inside.statements * 3 < outside.statements, `SSR: ${inside.statements} statements, without a memo ${outside.statements}`);
  }
});

test("a write in the SSR render clears its memo; two renders never share one", async () => {
  let calls = 0;
  const seen: number[] = [];
  const memo: boolean[] = [];
  const render = async () => {
    memo.push(inReadMemo());
    seen.push(await memoized("ssr-probe", () => ++calls), await memoized("ssr-probe", () => ++calls));
    await new Promise((resolve) => setImmediate(resolve));
    await run("UPDATE pages SET title=title WHERE id=?", pages);
    seen.push(await memoized("ssr-probe", () => ++calls));
    return new Response("ok", { headers: { "content-type": "text/html" } });
  };
  const answers = await Promise.all([ssr(render), ssr(render)]);
  assert.deepEqual(answers.map((res) => res.status), [200, 200]);
  assert.deepEqual(memo, [true, true]);
  // Each render: one computed value, remembered once, computed again after
  // the write – never a value of the other render.
  assert.equal(calls, 4);
  assert.equal(new Set(seen).size, 4);
  assert.equal(inReadMemo(), false);
});

// Another process (an instance of a cluster) ends someone's access to a
// database and renames a favourite record in it while the bootstrap runs:
// after the bootstrap checked the rights (and remembered them) and before
// it reads the favourite records. This process's memo does not learn of a
// write elsewhere; the version "roles" does (modules/platform/cache-versions.ts).
const { beforeStatements } = await import("./helpers/statement-hook");
const { trackedAnswer } = await import("../modules/platform/kept-answers");
const { withReadMemo } = await import("../modules/platform/read-memo");
const writes: typeof globalThis & { flowplanWrites?: number } = globalThis;
let beforeStatement: ((sql: string) => Promise<void>) | null = null;
beforeStatements(async (sql) => await beforeStatement?.(sql));
const reader = await (async () => {
  const rid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", rid, rid, "Reader", `${rid}@example.test`);
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, rid, "viewer");
  const who: Identity = { id: rid, name: "Reader", email: `${rid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
  return who;
})();
async function favourite() {
  const project = createdResult(await command(owner, { action: "space.create", workspaceId: wid, name: `Projekt ${id()}` })).id;
  const db = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: project, title: "Aufgaben", kind: "database" })).id;
  const row = id();
  await run("INSERT INTO rows(id,page_id,cells,created_by) VALUES(?,?,?,?)", row, db, JSON.stringify({ title: "Offen" }), owner.id);
  await run("INSERT INTO row_favorites(user_id,row_id,page_id) VALUES(?,?,?)", reader.id, row, db);
  return { project, row };
}
// Before the statement that follows the rights check (the person's
// introduction state), once: the space turns private and the record gets
// a title the reader never may read – written as by another process.
function revokeElsewhere(project: string, row: string) {
  beforeStatement = async (sql) => {
    if (!sql.includes("onboarded_at")) return;
    beforeStatement = null;
    const generation = writes.flowplanWrites;
    await run("UPDATE spaces SET visibility='private',owner_id=? WHERE id=?", owner.id, project);
    await run("UPDATE rows SET cells=? WHERE id=?", JSON.stringify({ title: "Geheim" }), row);
    writes.flowplanWrites = generation;
  };
}
const titles = (answer: { favoriteRows: { title: string }[] }) => answer.favoriteRows.map((r) => r.title);

test("SSR: rights that end while the bootstrap runs never show what was written after", async () => {
  const { project, row } = await favourite();
  assert.deepEqual(titles(await bootstrap(reader, wid)), ["Offen"]);
  revokeElsewhere(project, row);
  let shown: string[] = [];
  await ssr(async () => {
    shown = titles(await bootstrap(reader, wid));
    return new Response("ok", { headers: { "content-type": "text/html" } });
  });
  assert.equal(beforeStatement, null, "the change was made during the bootstrap");
  assert.ok(!shown.includes("Geheim"), `shown: ${shown.join(", ")}`);
});

// As GET /api/bootstrap answers (withRequestLocale's memo, the kept answer).
test("API: rights that end while the bootstrap runs never show what was written after", async () => {
  const { project, row } = await favourite();
  assert.ok(titles(await bootstrap(reader, wid)).includes("Offen"));
  revokeElsewhere(project, row);
  const { value } = await withReadMemo(() => trackedAnswer(() => bootstrap(reader, wid)));
  assert.equal(beforeStatement, null, "the change was made during the bootstrap");
  assert.ok(!titles(value).includes("Geheim"), `shown: ${titles(value).join(", ")}`);
});

// Rights that change again while the bootstrap runs once more: each change
// late in a pass (the statement that asks whether the person saw the
// introduction, once per pass), written as by another process.
function duringPasses(changes: (() => Promise<void>)[]) {
  let pass = 0;
  beforeStatement = async (sql) => {
    if (!sql.includes("onboarded_at") || sql.includes("seen_version")) return;
    const change = changes[pass++];
    if (pass >= changes.length) beforeStatement = null;
    const generation = writes.flowplanWrites;
    await change();
    writes.flowplanWrites = generation;
  };
}
const elsewhere = async () => {
  const other = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", other, other, "Elsewhere", `${other}@example.test`);
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, other, "viewer");
};

// The reader becomes a guest after the second pass read its membership:
// that pass already took the full member list (with addresses), which only
// members may see. No pass with a change of rights in it is answered.
test("SSR: a reader who becomes a guest during the second pass never gets the members' list", async () => {
  const rid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", rid, rid, "Later guest", `${rid}@example.test`);
  await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,?)", wid, rid, "viewer");
  const later: Identity = { id: rid, name: "Later guest", email: `${rid}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
  assert.ok((await bootstrap(later, wid)).members.length > 1);
  const becomeGuest = async () => {
    await run("INSERT INTO workspace_guests(workspace_id,user_id) VALUES(?,?)", wid, rid);
  };
  duringPasses([elsewhere, becomeGuest]);
  let members: string[] = [];
  await ssr(async () => {
    members = (await bootstrap(later, wid)).members.map((m) => m.id);
    return new Response("ok", { headers: { "content-type": "text/html" } });
  });
  assert.equal(beforeStatement, null, "both changes were made during the bootstrap");
  assert.deepEqual(members, [rid]);
});

// Rights that change in every pass: no answer at all, but an error the app
// retries (HTTP 503; modules/ui/ui/ui.tsx counts it as a failure of the moment).
test("API: rights that change in every pass answer a retryable error, never a stale answer", async () => {
  const { RightsChangedError } = await import("../modules/workspaces/permissions");
  duringPasses([elsewhere, elsewhere, elsewhere]);
  let answered = false;
  await assert.rejects(
    withReadMemo(() => trackedAnswer(async () => {
      const value = await bootstrap(reader, wid);
      answered = true;
      return value;
    })),
    RightsChangedError,
  );
  assert.equal(new RightsChangedError().status, 503);
  assert.equal(beforeStatement, null, "three changes were made");
  assert.equal(answered, false);
});

// GET /api/navigation reads the tree with recordParents itself, outside
// the bootstrap: a space made private by another process while the record
// grants are read answers the tree without that space's database.
test("navigation: rights that end while the record grants are read never answer the old tree", async () => {
  const { navigationTreeOf } = await import("../modules/api/navigation");
  const project = createdResult(await command(owner, { action: "space.create", workspaceId: wid, name: `Projekt ${id()}` })).id;
  const db = createdResult(await command(owner, { action: "page.create", workspaceId: wid, spaceId: project, title: "Kunden", kind: "database" })).id;
  const row = id();
  await run("INSERT INTO rows(id,page_id,cells,created_by) VALUES(?,?,?,?)", row, db, JSON.stringify({ title: "Kunde" }), owner.id);
  await run("INSERT INTO pages(id,workspace_id,space_id,parent_id,parent_row_id,title,kind,position) VALUES(?,?,?,?,?,?,?,?)", id(), wid, project, db, row, "Notiz", "document", 0);
  const has = (tree: { stored: readonly { id: string }[]; listed: Uint8Array }) => {
    const i = tree.stored.findIndex((p) => p.id === db);
    return i >= 0 && (tree.listed[i >> 3] & (1 << (i & 7))) !== 0;
  };
  assert.ok(has(await withReadMemo(() => navigationTreeOf(reader, wid))));
  beforeStatement = async (sql) => {
    if (!sql.includes("row_grants")) return;
    beforeStatement = null;
    const generation = writes.flowplanWrites;
    await run("UPDATE spaces SET visibility='private',owner_id=? WHERE id=?", owner.id, project);
    writes.flowplanWrites = generation;
  };
  const tree = await withReadMemo(() => navigationTreeOf(reader, wid));
  assert.equal(beforeStatement, null, "the change was made while the record grants were read");
  assert.ok(!has(tree));
});
