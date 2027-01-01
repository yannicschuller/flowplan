import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-search-first-"));
const { one, run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { searchWorkspace } = await import("../lib/search-index");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "First", "first@example.test");
const owner = { id: uid, name: "First", email: "first@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
const wid = await createWorkspace(owner.id, "Index");
const space = (await bootstrap(owner, wid)).spaces[0];
await command(owner, { action: "page.create", workspaceId: wid, spaceId: space.id, title: "Zwetschgenkuchen" });

// A new instance or a restored one: the first searches and the background
// prepare the index at the same time. On PostgreSQL all but one failed, and
// their searches answered from the index as it was, without the page.
for (const [what, clear] of [
  ["a new instance", null],
  ["a rebuild", "DELETE FROM search_state"],
  ["comments, messages and files", "DELETE FROM search_meta"],
] as const)
  test(`several first searches at the same time all find the page: ${what}`, async (t) => {
    if (clear) await run(clear);
    const log = t.mock.method(console, "error", () => {});
    const found = await Promise.all(Array.from({ length: 5 }, () => searchWorkspace(owner, wid, "Zwetschgenkuchen")));
    assert.deepEqual(log.mock.calls.map((call) => call.arguments), []);
    assert.deepEqual(found.map((hits) => hits.length), [1, 1, 1, 1, 1]);
    assert.equal(Number((await one<{ n: number }>("SELECT count(*) n FROM search_index WHERE title='Zwetschgenkuchen'"))?.n), 1);
  });
