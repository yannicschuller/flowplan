// Folding records in a database's feed view (#981): the pure rules
// (lib/feed-folds.ts) and the state per person and database in the account
// (page_view_prefs.feed_folds, command `database.feedFolds`, delivered with
// the database's page data as `feedFolds`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-feed-folds-"));
const { one, run, id, SCHEMA_VERSION } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, pageData } = await import("../lib/api");
const { commandActionNames, commandActions } = await import("../lib/openapi");
const { FEED_FOLD_LIMITS, feedFoldsOf, isFeedRowFolded, withFeedAllFolded, withFeedRowFolded, withFeedViewFolds } = await import("../lib/feed-folds");
const { deleteInactiveAccount } = await import("../lib/account-deletion");

test("a record is folded when it differs from the view's 'all'", () => {
  assert.equal(isFeedRowFolded(undefined, "a"), false);
  assert.equal(isFeedRowFolded({ all: false, rows: ["a"] }, "a"), true);
  assert.equal(isFeedRowFolded({ all: true, rows: [] }, "b"), true);
  assert.equal(isFeedRowFolded({ all: true, rows: ["a"] }, "a"), false);
});

test("folding one record lists it only while it differs", () => {
  let view = withFeedRowFolded(undefined, "a", true);
  assert.deepEqual(view, { all: false, rows: ["a"] });
  view = withFeedRowFolded(view, "b", true);
  view = withFeedRowFolded(view, "a", false);
  assert.deepEqual(view, { all: false, rows: ["b"] });
  // Under "Alle einklappen" the opened records are listed.
  view = withFeedRowFolded(withFeedAllFolded(true), "c", false);
  assert.deepEqual(view, { all: true, rows: ["c"] });
  assert.deepEqual(withFeedRowFolded(view, "c", true), { all: true, rows: [] });
});

test("'all' forgets the records' own choices", () => {
  assert.deepEqual(withFeedAllFolded(true), { all: true, rows: [] });
  assert.deepEqual(withFeedAllFolded(false), { all: false, rows: [] });
});

test("stored values are read defensively and stay bounded", () => {
  assert.deepEqual(feedFoldsOf(null), {});
  assert.deepEqual(feedFoldsOf("not json"), {});
  assert.deepEqual(feedFoldsOf("[1,2]"), {});
  assert.deepEqual(feedFoldsOf({ v: { all: "yes", rows: ["a", "a", 3, ""] } }), { v: { all: false, rows: ["a"] } });
  // Views that fold nothing are dropped.
  assert.deepEqual(feedFoldsOf({ v: { all: false, rows: [] } }), {});
  // The oldest records go first.
  let view = withFeedAllFolded(false);
  for (let i = 0; i < FEED_FOLD_LIMITS.rows + 5; i++) view = withFeedRowFolded(view, `r${i}`, true);
  assert.equal(view.rows.length, FEED_FOLD_LIMITS.rows);
  assert.equal(view.rows[0], "r5");
  // The view changed longest ago goes first.
  let folds = {};
  for (let i = 0; i < FEED_FOLD_LIMITS.views + 2; i++) folds = withFeedViewFolds(folds, `v${i}`, withFeedAllFolded(true));
  assert.equal(Object.keys(folds).length, FEED_FOLD_LIMITS.views);
  assert.ok(!("v0" in folds) && !("v1" in folds) && "v2" in folds);
  // Opening every record drops the view.
  assert.ok(!("v2" in withFeedViewFolds(folds, "v2", withFeedAllFolded(false))));
});

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}

test("stored per person, database and view; readers fold too", async () => {
  assert.ok(SCHEMA_VERSION >= 186);
  const owner = await account("Olga"),
    viewer = await account("Vera"),
    stranger = await account("Sven");
  const wid = await createWorkspace(owner.id, "Agentur");
  await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
  const team = (await bootstrap(owner, wid)).spaces[0].id;
  const act = async (input: Record<string, unknown>, as = owner) => (await command(as, input)) as Record<string, unknown>;
  const page = async (title: string, kind: string) => ((await act({ action: "page.create", workspaceId: wid, spaceId: team, title, kind })) as { id: string }).id;
  const folds = async (pageId: string, as = owner) => ((await pageData(as, pageId)) as { feedFolds?: unknown }).feedFolds;
  const set = (pageId: string, viewId: string, value: unknown, as = owner) => act({ action: "database.feedFolds", pageId, viewId, folds: value }, as);
  const db = await page("Blog", "database");
  const other = await page("Andere", "database");
  const doc = await page("Notiz", "document");

  assert.deepEqual(await folds(db), {});
  assert.deepEqual(await set(db, "feed", { all: true, rows: ["r1"] }), { viewId: "feed", folds: { all: true, rows: ["r1"] } });
  await set(db, "feed2", { all: false, rows: ["r2"] });
  assert.deepEqual(await folds(db), { feed: { all: true, rows: ["r1"] }, feed2: { all: false, rows: ["r2"] } });
  // Another person and another database are untouched; a reader may fold.
  assert.deepEqual(await folds(other), {});
  assert.deepEqual(await folds(db, viewer), {});
  await set(db, "feed", { all: true, rows: [] }, viewer);
  assert.deepEqual(await folds(db, viewer), { feed: { all: true, rows: [] } });
  // It shares the row with the other choices and leaves them alone.
  await act({ action: "database.collapseRelated", pageId: db, collapsed: true });
  await set(db, "feed", { all: false, rows: [] });
  await set(db, "feed2", { all: false, rows: [] });
  assert.deepEqual(await folds(db), {});
  assert.equal(((await pageData(owner, db)) as { recordRelatedCollapsed?: boolean }).recordRelatedCollapsed, true);
  // Nothing chosen any more: no row.
  await act({ action: "database.collapseRelated", pageId: db, collapsed: null });
  assert.equal(await one("SELECT 1 AS ok FROM page_view_prefs WHERE user_id=? AND page_id=?", owner.id, db), undefined);
  // Only databases, only who may open them, only well-formed states.
  await assert.rejects(set(doc, "feed", { all: true, rows: [] }));
  await assert.rejects(set(db, "feed", { all: true, rows: [] }, stranger));
  await assert.rejects(set(db, "feed", { all: true, rows: Array.from({ length: FEED_FOLD_LIMITS.rows + 1 }, (_, i) => `r${i}`) }));
  await assert.rejects(set(db, "x".repeat(FEED_FOLD_LIMITS.id + 1), { all: true, rows: [] }));
  // Gone with the account.
  await deleteInactiveAccount(viewer.id);
  assert.equal(await one("SELECT 1 AS ok FROM page_view_prefs WHERE user_id=?", viewer.id), undefined);
});

test("listed for the API", () => {
  assert.ok(commandActionNames.includes("database.feedFolds"));
  assert.ok(commandActions.some((a) => a.action === "database.feedFolds"));
});
