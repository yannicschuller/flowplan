// Every action of the API stands in the rights matrix (tests/rights/): who
// may do it is written down and tried by every role. And the matrix itself
// notices what it is there for.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { access } from "./rights/access";
import { data } from "./rights/data";
import { attempt, check, EDITORS, type Call, type Case } from "./rights/matrix";
import { pages } from "./rights/pages";
import { personal } from "./rights/personal";
import type { Identity } from "../modules/shared/types";
import type { JsonMembers, JsonValue } from "../modules/shared/json-value";
const { HttpError } = await import("../modules/platform/http-error");
const { command } = await import("../modules/api/api");
const { one, run } = await import("../modules/platform/db");

const source = readFileSync(new URL("../modules/api/api.ts", import.meta.url), "utf8");
const actions = [...source.slice(source.indexOf("async function runCommand(")).matchAll(/^ {6}case "([a-zA-Z0-9.]+)":/gm)].map((m) => m[1]);

test("every action stands in exactly one area of the rights matrix", () => {
  assert.ok(actions.length > 500, "the actions are read from modules/api/api.ts");
  const areas = [access, personal, pages, data].flatMap((area) => Object.keys(area));
  const missing = [...new Set(actions)].filter((a) => !areas.includes(a));
  assert.deepEqual(missing, [], "Add these to tests/rights/<area>.ts: who may do them, and a valid input.");
  assert.deepEqual(areas.filter((a) => !actions.includes(a)), [], "These are no actions any more.");
  assert.equal(new Set(areas).size, areas.length, "An action stands in two areas.");
});

test("the matrix notices a missing check, a leak and a slipped-in id", async () => {
  const comment: Case = { as: EDITORS, body: (c) => ({ pageId: c.doc, commentId: c.comment }) };
  const finds = async (call: Call, item = comment) => {
    const outcome = await attempt(() => check("x", item, call));
    return outcome.ok ? "" : outcome.message;
  };
  const allowed = async (user: Identity, body: JsonMembers) =>
    await command(user, { action: "page.update", pageId: body.pageId, patch: {} });
  const textOf = async (id: JsonValue | undefined) => (await one<{ body: string }>("SELECT body FROM comments WHERE id=?", String(id)))!.body;
  assert.match(await finds(async () => ({})), /viewer must be refused/);
  assert.match(await finds(async (user, _, body) => { await allowed(user, body); return await textOf(body.commentId); }), /reads something private with a private comment/);
  assert.match(await finds(async (user, _, body) => { await allowed(user, body); await run("DELETE FROM comments WHERE id=?", String(body.commentId)); }), /changes something private with a private comment/);
  assert.match(await finds(async () => { throw new HttpError(400, "Ungültig"); }), /owner should be able to/);
  assert.equal(await finds(async (user, _, body) => {
    await allowed(user, body);
    if (!(await one("SELECT 1 FROM comments WHERE id=? AND page_id=?", String(body.commentId), String(body.pageId)))) throw new HttpError(404, "Nicht gefunden");
  }), "");
});
