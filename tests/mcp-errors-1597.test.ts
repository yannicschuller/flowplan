// #1597: every MCP error is in English, whatever language the call was made
// under; the machine-readable codes stay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { mcpClient, type McpArguments } from "./helpers/mcp-response";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-mcp-errors-"));
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { withContentLocale } = await import("../modules/platform/content-locale");
const { registerCatalog } = await import("../modules/i18n/i18n-catalogs");
const { handleMcpMessage } = await import("../modules/mcp/mcp");
const { call, rpcError } = mcpClient(handleMcpMessage);
registerCatalog("fr", JSON.parse(readFileSync(new URL("../locales/fr.json", import.meta.url), "utf8")));

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ana", "ana@example.test");
const ana: Identity = { id: uid, name: "Ana", email: "ana@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "", apiScope: "write" };
const wid = await createWorkspace(uid, "Team");
const space = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id;
const doc = await createPage(wid, space, uid, "Text");
const db = await createPage(wid, space, uid, "Table", "database");
const nowhere = id();

const wrong: [string, McpArguments][] = [
  ["read_page", { pageId: nowhere }],
  ["update_page", { pageId: doc, markdown: ":::synced\n:::" }],
  ["update_page", { pageId: doc, markdown: "::query{mode=list}" }],
  ["query_database", { databaseId: doc }],
  ["query_database", { databaseId: db, viewId: "nope" }],
  ["create_record", { databaseId: db, properties: { Nope: "x" } }],
  ["create_record", { databaseId: db, properties: { Status: "Nope" } }],
  ["update_page", { pageId: db, markdown: "x" }],
  ["update_property", { databaseId: db, property: "Nope", name: "X" }],
  ["add_property", { databaseId: db, name: "R", type: "relation" }],
  ["set_view", { databaseId: db, view: "Nope", name: "X" }],
  ["update_record", { databaseId: db, recordId: nowhere, version: 1, properties: {} }],
  ["upload_file", { pageId: doc }],
  ["read_whiteboard", { pageId: doc }],
  ["duplicate_space", { spaceId: nowhere }],
];
const GERMAN = /„|\b(?:nicht|der|die|das|ein|eine|einen|gibt|fehlt|keine?|braucht|und|oder|Gib|Seite|Datenbank)\b/;
for (const locale of ["de", "en", "fr"] as const)
  test(`errors of tools are in English under the locale ${locale}`, async () => {
    const texts: string[] = [];
    for (const [name, args] of wrong) {
      const answer = await withContentLocale(locale, () => call(ana, name, args));
      assert.equal(answer.error, true, `${name} ${JSON.stringify(args)}`);
      assert.doesNotMatch(answer.text, GERMAN, name);
      texts.push(answer.text);
    }
    assert.ok(texts.includes("Page not found."), texts.join("\n"));
    assert.equal((await withContentLocale(locale, () => rpcError(ana, "tools/call", { name: "nope", arguments: {} }))).code, -32602);
  });
