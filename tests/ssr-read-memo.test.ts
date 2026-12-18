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
