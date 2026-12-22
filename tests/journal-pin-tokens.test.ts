// A journal PIN is entered for the browser that asked for it: API tokens
// and connected AI clients (MCP) of the same person never count as
// unlocked, as with protected spaces (#950).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonMembers } from "../modules/shared/json-value";
import type { Identity, Page } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-journal-pin-tokens-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, id, one } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const { pageLock, journalUnlock, requireUnlocked } = await import("../modules/workspaces/page-lock-check");
const { lockedPageIds } = await import("../modules/workspaces/page-locks");
const { handleMcpMessage } = await import("../modules/mcp/mcp");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Olga", "olga@example.test");
const olga: Identity = { id: uid, name: "Olga", email: "olga@example.test", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(olga.id, "Privat");
const act = async (input: JsonMembers) => await api.command(olga, input);
const make = async (input: JsonMembers) => createdResult(await act(input)).id;
const token = (scope: "read" | "write"): Identity => ({ ...olga, apiScope: scope });

test("a journal unlocked in the browser stays locked for API tokens and AI clients", async () => {
  const space = await make({ action: "space.create", workspaceId: wid, name: "Ich" });
  const journal = await make({ action: "page.create", workspaceId: wid, spaceId: space, title: "Tagebuch", kind: "journal" });
  const entry = await make({ action: "page.create", workspaceId: wid, spaceId: space, parentId: journal, title: "Eintrag", html: "<p>Nur-fuer-mich-7c1e</p>" });
  const entryPage = await one<Page>("SELECT * FROM pages WHERE id=?", entry);
  assert.ok(entryPage);
  // Setting the PIN unlocks it for the browser; entering it again too.
  await act({ action: "journal.lock", pageId: journal, pin: "246810" });
  await act({ action: "journal.relock", pageId: journal });
  await act({ action: "journal.unlock", pageId: journal, pin: "246810" });
  assert.equal(await pageLock(olga, { id: entry }), null);
  assert.ok(await journalUnlock(olga, { id: entry }));
  assert.ok(![...(await lockedPageIds(olga, wid))].includes(entry));

  for (const scope of ["read", "write"] as const) {
    const api = token(scope);
    assert.deepEqual(await pageLock(api, { id: entry }), { id: journal, protectedSpace: null });
    assert.equal(await journalUnlock(api, { id: entry }), null);
    const locked = await lockedPageIds(api, wid);
    assert.ok([...locked].includes(journal) && [...locked].includes(entry));
    await assert.rejects(async () => await requireUnlocked(api, entryPage), (e: Error & { status?: number }) => e.status === 423);
  }
  const call = async (name: string, args: JsonMembers) =>
    JSON.stringify(await handleMcpMessage(token("read"), { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  assert.doesNotMatch(await call("read_page", { pageId: entry }), /Nur-fuer-mich-7c1e/);
  assert.match(await call("read_page", { pageId: entry }), /gesperrt|locked|ロック/i);
});
