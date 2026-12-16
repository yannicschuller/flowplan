import { z } from "zod";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Y from "yjs";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-reactions-"));
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap, pageData } = await import("../modules/api/api");
const { htmlState, stateHtml } = await import("../modules/document-model/document-server");
const { parseReactions, toggleReaction } = await import("../modules/document-model/block-reactions");

const person = async (name: string) => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } satisfies Identity;
};
const anna = await person("Anna");
const ben = await person("Ben");
const wid = await createWorkspace(anna.id, "Team");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "viewer");
const space = (await bootstrap(anna, wid)).spaces[0].id;
const pageId = createdResult(await command(anna, { action: "page.create", workspaceId: wid, spaceId: space, title: "Idee", kind: "document" })).id;

test("comments collect emoji reactions per person", async () => {
  await command(anna, { action: "comment.create", pageId, body: "Gute Idee?" });
  const commentId = (await one<{ id: string }>("SELECT id FROM comments WHERE page_id=?", pageId))!.id;
  await command(anna, { action: "comment.react", pageId, commentId, emoji: "👍" });
  // Readers may react too.
  await command(ben, { action: "comment.react", pageId, commentId, emoji: "👍" });
  await command(ben, { action: "comment.react", pageId, commentId, emoji: "🎉" });
  await assert.rejects(async () => await command(ben, { action: "comment.react", pageId, commentId, emoji: "<b>" }), /Emoji/);
  const reactions = z.looseObject({ comments: z.array(z.looseObject({ reactions: z.array(z.looseObject({ emoji: z.string(), count: z.number(), mine: z.boolean(), names: z.array(z.string()) })) })) }).parse(await pageData(ben, pageId))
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
  const after = z.looseObject({ comments: z.array(z.looseObject({ reactions: z.array(z.looseObject({ emoji: z.string(), mine: z.boolean() })) })) }).parse(await pageData(anna, pageId)).comments[0].reactions;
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
