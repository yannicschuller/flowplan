// A page's versions become the record's when the page moves into a database
// (modules/databases/page-to-record.ts, afterRecord). A version saved before
// the editor first stored the page's text has only its HTML
// (documents.state NULL); a record version needs a state, so the move makes
// it from the HTML instead of failing with HTTP 500.
import { createdResult } from "./helpers/created-result";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Field, Identity } from "../modules/shared/types";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-to-record-versions-"));
process.env.FLOWPLAN_OCR = "0";
const { id, all, one, run } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "anna", "anna@example.test");
const anna: Identity = { id: uid, name: "anna", email: "anna@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(anna.id, "Versions");
const sid = (await bootstrap(anna, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(b: Input) => command(anna, { workspaceId: wid, ...b });

test("a page version without a state (saved before the first edit) moves into the record", async () => {
  const db = createdResult(await act({ action: "page.create", spaceId: sid, title: "Notes", kind: "database", databaseKind: "empty" })).id;
  const fields: Field[] = [{ id: "title", name: "Name", type: "text" }];
  await run("UPDATE databases SET fields=? WHERE page_id=?", JSON.stringify(fields), db);
  const pageId = createdResult(await act({ action: "page.create", spaceId: sid, title: "Fresh page" })).id;
  await run("UPDATE documents SET html=? WHERE page_id=?", "<p>Hello</p>", pageId);
  assert.equal((await one<{ state: Uint8Array | null }>("SELECT state FROM documents WHERE page_id=?", pageId))!.state, null);
  await act({ action: "page.snapshot", pageId });
  assert.equal((await one<{ state: Uint8Array | null }>("SELECT state FROM snapshots WHERE page_id=?", pageId))!.state, null);

  const { rowId } = z.object({ rowId: z.string() }).parse(await act({ action: "page.toRecord", pageId, databaseId: db }));
  const versions = await all<{ state: Uint8Array | null; html: string; kind: string }>("SELECT state,html,kind FROM row_snapshots WHERE row_id=?", rowId);
  assert.equal(versions.length, 1);
  assert.equal(versions[0].kind, "manual");
  assert.equal(versions[0].html, "<p>Hello</p>");
  assert.ok(versions[0].state && versions[0].state.byteLength > 0);
});
