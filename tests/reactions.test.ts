import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-reactions-"));
const { run, id, one } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap, pageData } = await import("../lib/api");
const { htmlState, stateHtml } = await import("../lib/document-server");
const { parseReactions, toggleReaction } = await import("../lib/block-reactions");
const { statementsOf } = await import("./helpers/statement-log");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "viewer");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const pageId = (
  (await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Idee", kind: "document" })) as { id: string }
).id;

test("comments collect emoji reactions per person", async () => {
  await command(anna, { action: "comment.create", pageId, body: "Gute Idee?" });
  const commentId = (await one<{ id: string }>("SELECT id FROM comments WHERE page_id=?", pageId))!.id;
  await command(anna, { action: "comment.react", pageId, commentId, emoji: "👍" });
  // Readers may react too.
  await command(ben, { action: "comment.react", pageId, commentId, emoji: "👍" });
  await command(ben, { action: "comment.react", pageId, commentId, emoji: "🎉" });
  await assert.rejects(async () => await command(ben, { action: "comment.react", pageId, commentId, emoji: "<b>" }), /Emoji/);
  const reactions = ((await pageData(ben, pageId)) as { comments: { reactions: { emoji: string; count: number; mine: boolean; names: string[] }[] }[] })
    .comments[0].reactions;
  assert.deepEqual(
    reactions.map((r) => [r.emoji, r.count, r.mine]),
    [
      ["👍", 2, true],
      ["🎉", 1, true],
    ],
  );
  assert.deepEqual(reactions[0].names, ["Anna", "Ben"]);
  await command(ben, { action: "comment.react", pageId, commentId, emoji: "🎉", active: false });
  const after = ((await pageData(anna, pageId)) as { comments: { reactions: { emoji: string; mine: boolean }[] }[] }).comments[0].reactions;
  assert.deepEqual(after.map((r) => [r.emoji, r.mine]), [["👍", true]]);
});

test("block reactions live in the document and survive saving", () => {
  const map = toggleReaction(toggleReaction(null, "👍", anna.id), "👍", ben.id);
  assert.deepEqual(map, { "👍": [anna.id, ben.id] });
  assert.equal(toggleReaction({ "👍": [anna.id] }, "👍", anna.id), null);
  const html = `<p data-reactions='${JSON.stringify(map)}'>Vorschlag</p><h2 data-reactions='{"x":"kaputt"}'>Titel</h2>`;
  const doc = new Y.Doc();
  Y.applyUpdate(doc, htmlState(html));
  const saved = stateHtml(doc);
  assert.match(saved, /data-reactions=/);
  const stored = /<p data-reactions="([^"]+)"/.exec(saved)![1].replace(/&quot;/g, '"');
  assert.deepEqual(parseReactions(stored), map);
  // Malformed values are dropped.
  assert.doesNotMatch(saved.split("<h2")[1], /data-reactions/);
});

test("the reactions of all comments of a page come with one query, each person's own marked", async () => {
  const database = ((await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Tickets", kind: "database" })) as { id: string }).id;
  const loaded = async (who: Identity) => {
    const { value, statements } = await statementsOf(() => pageData(who, database));
    return {
      comments: (value as { comments: { id: string; reactions: { emoji: string; count: number; mine: boolean; names: string[] }[] }[] }).comments,
      reads: statements.filter((s) => /comment_reactions/.test(s)).length,
    };
  };
  const expected = new Map<string, unknown>();
  const comment = async (reactions: [Identity, string][], rowId: string) => {
    const commentId = id();
    await run("INSERT INTO comments(id,page_id,row_id,author_id,body) VALUES(?,?,?,?,?)", commentId, database, rowId, anna.id, "Hallo");
    for (const [i, [who, emoji]] of reactions.entries())
      await run("INSERT INTO comment_reactions(comment_id,user_id,emoji,created_at) VALUES(?,?,?,?)", commentId, who.id, emoji, i);
    expected.set(commentId, reactions.length);
    return commentId;
  };
  const record = async (access = "inherit") => {
    const rowId = id();
    await run("INSERT INTO rows(id,page_id,cells,created_by,access) VALUES(?,?,?,?,?)", rowId, database, JSON.stringify({ title: "T" }), anna.id, access);
    return rowId;
  };
  const both = await comment([[ben, "🎉"], [anna, "👍"], [ben, "👍"]], await record());
  const none = await comment([], await record());
  // A private record: its comments, and so their reactions, are not for Ben.
  const secret = await comment([[anna, "👀"]], await record("private"));
  const first = await loaded(anna);
  const of = (from: typeof first, commentId: string) => from.comments.find((c) => c.id === commentId)?.reactions;
  assert.deepEqual(of(first, both), [
    { emoji: "🎉", count: 1, mine: false, names: ["Ben"] },
    { emoji: "👍", count: 2, mine: true, names: ["Anna", "Ben"] },
  ]);
  assert.deepEqual(of(first, none), []);
  assert.equal(of(first, secret)?.length, 1);
  const reader = await loaded(ben);
  assert.equal(of(reader, both)?.[0].mine, true);
  assert.equal(of(reader, secret), undefined);
  assert.doesNotMatch(JSON.stringify(reader.comments), /👀/);
  for (let i = 0; i < 20; i++) await comment([[ben, "👍"]], await record());
  const more = await loaded(anna);
  assert.equal(more.comments.length, 23);
  assert.deepEqual([first.reads, more.reads], [1, 1]);
});
