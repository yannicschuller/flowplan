// A tag reference with a NUL character (page.properties, pages.tag): never an
// id, only a name cleaned like any other. PostgreSQL refuses a NUL in text,
// so looking it up as an id answered HTTP 500 (the API fuzz test found it).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-tag-ref-nul-"));
const { all, id, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { bootstrap, command } = await import("../modules/api/api");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Olga", "olga@example.test");
const owner: Identity = { id: uid, name: "Olga", email: "olga@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Nul");
const space = (await bootstrap(owner, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(input: Input) => command(owner, input);
const tagNames = async () => (await all<{ name: string }>("SELECT name FROM page_tags WHERE workspace_id=? ORDER BY name", wid)).map((t) => t.name);

test("a NUL in a tag reference is a cleaned name, not a server error", async () => {
  const page = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: space, title: "Notiz", kind: "document" })).id;
  await act({ action: "page.properties", pageId: page, addTags: ["Rot\u0000Grün"], removeTags: ["\u0000\u0001\u001f"] });
  assert.deepEqual(await tagNames(), ["Rot Grün"]);
  await act({ action: "page.properties", pageId: page, tags: ["\u0000"] });
  await act({ action: "pages.tag", workspaceId: wid, pageIds: [page], addTags: ["Blau\u0000"], removeTags: ["Rot\u0000Grün"] });
  assert.deepEqual(await tagNames(), ["Blau", "Rot Grün"]);
});
