// Protected pages (#950, modules/page-locks/protected-pages.ts): a space's protection
// password, pages marked "Geschützt", and every way the server could give
// away their content while the space is locked for the session – the page
// itself, its sub-pages, records and record documents, search, exports,
// comments, versions, files, backlinks, duplicating, sharing, the AI, MCP
// and API tokens. Unlocking (password or passkey) is per session, expires,
// and is limited like the journal PIN.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import type { McpArguments } from "./helpers/mcp-response";
import { isZodRejection, rejectionStatus } from "./helpers/rejection";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { tokenResult } from "./helpers/token-result";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-protected-pages-"));
process.env.APP_URL = "https://flowplan.example.test";
const { all, id, one, run } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const api = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { rowDocumentData } = await import("../modules/document-model/row-document");
const { processSearchIndex, searchWorkspace } = await import("../modules/search/search-index");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { readableFile } = await import("../modules/files/file-access");
const { textBacklinks } = await import("../modules/document-model/text-backlinks");
const { publicTree } = await import("../modules/publishing/publication");
const { pagePreview } = await import("../modules/documents/page-preview");
const { handleMcpMessage } = await import("../modules/mcp/mcp");
const { aiMayRead } = await import("../modules/ai/access");
const { readableOfflinePages } = await import("../modules/offline/offline-changes");
const { inPinJournal, lockedPageIds, lockedNotification } = await import("../modules/page-locks/page-locks");
const protection = await import("../modules/page-locks/protected-pages");
const { sessionUnlockKey } = await import("../modules/auth/auth");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

async function account(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
function assertReply<S extends z.ZodObject>(result: Awaited<ReturnType<typeof api.command>>, schema: S): asserts result is z.input<S> {
  schema.parse(result);
}
const protectionChange = z.object({ set: z.boolean(), unprotected: z.number() });
const owner = await account("Olga"),
  member = await account("Max"),
  reader = await account("Rita");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, reader.id, "viewer");
// Each person in a browser session of their own.
const session = (user: Identity, key = "a"): Identity => ({ ...user, unlockKey: sessionUnlockKey(`${user.id}-${key}`) });
const olga = session(owner),
  max = session(member),
  maxPhone = session(member, "phone"),
  rita = session(reader);
const token = (user: Identity, scope: "read" | "write" = "read"): Identity => ({ ...user, apiScope: scope });
const act = <Input extends { action: string }>(input: Input, as: Identity = olga) => api.command(as, input);
const status = async <T>(fn: () => Promise<T>) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    // Invalid input (zod) answers 400 over HTTP (lib/http-error.ts).
    return rejectionStatus(e) ?? (isZodRejection(e) ? 400 : "Missing rejection status");
  }
};
const team = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Team" })).id;
const other = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Andere" })).id;
type PageInput = { title: string; parentId?: string; spaceId?: string; kind?: "database"; databaseKind?: "empty" };
const create = async (input: PageInput, as: Identity = olga) =>
  createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: team, ...input }, as)).id;
const setHtml = async (pageId: string, html: string) => await run("UPDATE documents SET state=?,html=? WHERE page_id=?", htmlState(html), html, pageId);
const locked = (data: Awaited<ReturnType<typeof api.pageData>>) => "locked" in data ? data.locked : undefined;
const clearAttempts = async () => await run("DELETE FROM login_failures WHERE key LIKE 'pin:%'");

// A secret document with a sub-page, a database with a record document, a
// comment, a version and a file; an open page that links to the secret one.
const secret = await create({ title: "Gehaltsliste" });
await setHtml(secret, "<p>SECRET-BODY</p>");
const child = await create({ title: "Unterseite", parentId: secret });
const db = await create({ title: "Gehälter", kind: "database", parentId: secret, databaseKind: "empty" });
const titleField = (await api.database(db)).fields[0].id;
const rid = createdResult(await act({ action: "row.create", pageId: db, cells: { [titleField]: "Zeile Eins" } })).id;
await run(
  "INSERT INTO row_documents(row_id,state,html,generation) VALUES(?,?,?,?) ON CONFLICT(row_id) DO UPDATE SET state=excluded.state,html=excluded.html,generation=excluded.generation",
  rid,
  htmlState("<p>SECRET-RECORD-DOC</p>"),
  "<p>SECRET-RECORD-DOC</p>",
  "1",
);
await act({ action: "comment.create", pageId: secret, body: "SECRET-COMMENT" });
await act({ action: "page.snapshot", pageId: secret });
const fileId = id();
await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fileId, secret, "lohn.pdf", "application/pdf", 3, owner.id);
{
  const { uploadPath } = await import("../modules/platform/storage");
  const { mkdirSync, writeFileSync } = await import("node:fs");
  const { dirname } = await import("node:path");
  mkdirSync(dirname(uploadPath(fileId)), { recursive: true });
  writeFileSync(uploadPath(fileId), "pdf");
}
const open = await create({ title: "Offen" });
await setHtml(open, `<p>Siehe <a href="#page=${secret}">Gehaltsliste</a> SECRET-NOT</p>`);
// The protected sub-page links to the open page (a backlink there).
await setHtml(child, `<p>SECRET-CHILD <a href="#page=${open}">Offen</a></p>`);
const link = tokenResult(await act({ action: "share.create", pageId: secret, name: "Extern", role: "viewer" }));
// A parent shared and published with its sub-pages, the secret page below it.
const parent = await create({ title: "Handbuch" });
await act({ action: "page.move", pageId: secret, targetId: parent, placement: "inside" });
const parentLink = tokenResult(await act({ action: "share.create", pageId: parent, name: "Alle", role: "viewer", includeChildren: true }));
await act({ action: "page.publish", pageId: child, enabled: true });

test("the password: set by who manages the space, at least 8 characters; marking needs it", async () => {
  assert.equal(await status(() => act({ action: "protection.page", pageId: secret, protected: true })), 409);
  // An editor who does not manage the space may not set it.
  assert.equal(await status(() => act({ action: "protection.set", spaceId: team, password: "geheim-123" }, max)), 403);
  assert.equal(await status(() => act({ action: "protection.set", spaceId: team, password: "kurz" })), 400);
  assert.equal(await status(() => act({ action: "protection.set", spaceId: team, password: "x".repeat(201) })), 400);
  const set = await act({ action: "protection.set", spaceId: team, password: "geheim-123" });
  assertReply(set, protectionChange);
  assert.equal(set.set, true);
  const stored = await one<{ hash: string; set_by: string }>("SELECT hash,set_by FROM space_protection WHERE space_id=?", team);
  assert.ok(stored && !stored.hash.includes("geheim") && stored.set_by === owner.id);
  // API tokens never touch protection.
  assert.equal(await status(() => act({ action: "protection.set", spaceId: team, password: "anders-123", current: "geheim-123" }, token(owner, "write"))), 403);
  assert.ok(await one("SELECT 1 FROM audit WHERE action='protection.set' AND resource_id=?", team));
  // Who set it has the space open in their session; "Sperren" closes it.
  assert.ok(await protection.spaceUnlocked(olga, team));
  await act({ action: "protection.lock", spaceId: null });
  assert.equal(await protection.spaceUnlocked(olga, team), false);
});

test("marking a page revokes its share links and publications and blocks new ones", async () => {
  // A reader may not mark it.
  assert.equal(await status(() => act({ action: "protection.page", pageId: secret, protected: true }, rita)), 403);
  const marked = await act({ action: "protection.page", pageId: secret, protected: true }, max);
  assertReply(marked, z.object({ protected: z.boolean(), revoked: z.number() }));
  assert.equal(marked.protected, true);
  assert.ok(Number(marked.revoked) >= 2);
  assert.equal(await one("SELECT 1 FROM share_links WHERE token=?", link.token), undefined);
  assert.equal((await one<{ public_token: string | null }>("SELECT public_token FROM pages WHERE id=?", child))!.public_token, null);
  assert.equal(await inPinJournal({ id: child }), true);
  // Even unlocked, nothing is shared or published.
  await act({ action: "protection.unlock", spaceId: team, password: "geheim-123" }, max);
  assert.equal(await status(() => act({ action: "share.create", pageId: child, name: "Neu", role: "viewer" }, max)), 423);
  assert.equal(await status(() => act({ action: "page.publish", pageId: secret, enabled: true }, max)), 423);
  await act({ action: "protection.lock", spaceId: team }, max);
  assert.ok((await all<{ detail: string }>("SELECT detail FROM security_events WHERE kind='share.revoked'")).some((e) => e.detail.includes(secret)));
});

test("locked: no content of the page, its sub-pages, records and record documents", async () => {
  for (const page of [secret, child, db]) {
    const data = await api.pageData(max, page);
    const lock = locked(data);
    assert.equal(lock && "protected" in lock ? lock.protected.spaceId : undefined, team, page);
    const text = JSON.stringify(data);
    assert.doesNotMatch(text, /SECRET-(BODY|CHILD|COMMENT|RECORD)|Zeile Eins|lohn\.pdf/);
  }
  assert.equal(await status(() => rowDocumentData(max, db, rid)), 423);
  assert.equal(await status(() => protection.requireOpenProtected(max, db)), 423);
  // Writing, commenting, versions, duplicating: refused.
  assert.equal(await status(() => act({ action: "comment.create", pageId: secret, body: "x" }, max)), 423);
  assert.equal(await status(() => act({ action: "page.snapshot", pageId: secret }, max)), 423);
  assert.equal(await status(() => act({ action: "page.duplicate", pageId: secret }, max)), 423);
  assert.equal(await status(() => act({ action: "row.create", pageId: db, cells: {} }, max)), 423);
  // Files of the page, previews, backlinks, exports.
  assert.equal(await status(() => readableFile(max, fileId)), 423);
  assert.doesNotMatch(JSON.stringify(await pagePreview(max, secret, { full: true })), /SECRET-BODY/);
  // The open page's backlinks do not show the protected page linking to it.
  assert.doesNotMatch(JSON.stringify(await textBacklinks(max, { id: open, workspace_id: wid })), /SECRET|Unterseite/);
  // The parent's share link and its sub-pages leave the protected tree out.
  const shared = (await publicTree(parentLink.token)).pages.map((p) => p.id);
  assert.ok(shared.includes(parent) && !shared.includes(secret) && !shared.includes(child) && !shared.includes(db));
  assert.notEqual(await status(() => exportMarkdown(max, { pageId: secret, format: "markdown", includeSubpages: false })), 200);
  // An export of the open parent space leaves them out.
  const lockedIds = await lockedPageIds(max, wid);
  for (const page of [secret, child, db]) assert.ok(lockedIds.has(page));
  assert.ok(!lockedIds.has(open));
});

test("search: the title only – content, records' text, comments and files never", async () => {
  while (await processSearchIndex()) {}
  for (const as of [max, session(member, "other")]) {
    const byTitle = await searchWorkspace(as, wid, "Gehaltsliste");
    const hit = byTitle.find((r) => r.id === secret && !r.rowId);
    assert.ok(hit, "found by its title");
    assert.equal(hit!.snippet, "");
    for (const word of ["SECRET-BODY", "SECRET-CHILD", "SECRET-COMMENT", "SECRET-RECORD-DOC", "lohn"])
      assert.ok(!(await searchWorkspace(as, wid, word)).some((r) => [secret, child, db].includes(r.id)), word);
  }
  // Nothing of it is in the index at all.
  const stored = await all<{ body: string }>("SELECT body FROM search_index WHERE page_id IN (?,?,?)", secret, child, db).catch(() => []);
  for (const row of stored) assert.doesNotMatch(row.body || "", /SECRET/);
  // Unlocked, still title only.
  await act({ action: "protection.unlock", spaceId: team, password: "geheim-123" }, max);
  assert.ok(!(await searchWorkspace(max, wid, "SECRET-BODY")).some((r) => r.id === secret));
  await act({ action: "protection.lock", spaceId: team }, max);
});

test("MCP and API tokens are refused with a clear error, never unlocked", async () => {
  const mcp = token(member);
  // Even while the browser session of the same person is unlocked.
  await act({ action: "protection.unlock", spaceId: team, password: "geheim-123" }, max);
  const call = async (name: string, args: McpArguments) =>
    JSON.stringify(await handleMcpMessage(mcp, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }));
  for (const [name, args] of [
    ["read_page", { pageId: secret }],
    ["read_page", { pageId: child }],
    ["get_record", { databaseId: db, recordId: rid }],
  ] as const) {
    const answer = await call(name, args);
    assert.doesNotMatch(answer, /SECRET/);
    assert.match(answer, /geschützt|protected/i);
  }
  assert.doesNotMatch(await call("search", { workspaceId: wid, query: "Gehaltsliste" }), new RegExp(secret));
  assert.equal(await status(() => api.pageData(mcp, secret)).then(async (s) => (s === 200 ? locked(await api.pageData(mcp, secret)) ? 423 : 200 : s)), 423);
  assert.equal(await status(() => protection.requireOpenProtected(mcp, secret)), 423);
  assert.equal(await status(() => act({ action: "protection.unlock", spaceId: team, password: "geheim-123" }, token(member, "write"))), 403);
  assert.equal(await status(() => protection.unlockSpaceWithPasskey(mcp, team)), 403);
  await act({ action: "protection.lock", spaceId: team }, max);
});

test("the AI, workflows, notifications and the offline copy never get them", async () => {
  await act({ action: "protection.unlock", spaceId: team, password: "geheim-123" }, max);
  for (const page of [secret, child, db]) assert.equal(await aiMayRead(max, page), false);
  assert.equal(await aiMayRead(max, open), true);
  const offline = (await readableOfflinePages(max, wid)).map((p) => p.id);
  assert.ok(offline.includes(open) && !offline.includes(secret) && !offline.includes(child) && !offline.includes(db));
  assert.equal(await protection.noOfflineCopy(child), true);
  assert.equal(await protection.noOfflineCopy(open), false);
  const hidden = await lockedNotification();
  assert.equal(await hidden({ user_id: member.id, page_id: secret, kind: "mention" }), true);
  assert.equal(await hidden({ user_id: member.id, page_id: open, kind: "mention" }), false);
  const { behindJournalPin } = await import("../modules/page-locks/lock-ancestors");
  assert.equal(await behindJournalPin({ id: child, parent_id: secret }), true);
  await act({ action: "protection.lock", spaceId: team }, max);
});

test("unlocking: per session, 15 minutes after the last opening, and the lock button", async () => {
  assert.equal(await status(() => act({ action: "protection.unlock", spaceId: team, password: "falsch-123" }, max)), 403);
  const unlocked = await act({ action: "protection.unlock", spaceId: team, password: "geheim-123" }, max);
  assertReply(unlocked, z.object({ until: z.number() }));
  const { until } = unlocked;
  assert.ok(until > Date.now() + 14 * 60_000 && until <= Date.now() + 15 * 60_000 + 1000);
  const data = await api.pageData(max, secret);
  assert.ok("html" in data && "protection" in data);
  assert.match(data.html || "", /SECRET-BODY/);
  assert.equal(data.protection?.spaceId, team);
  assert.match(JSON.stringify(await rowDocumentData(max, db, rid)), /SECRET-RECORD-DOC/);
  assert.equal(await status(() => readableFile(max, fileId)), 200);
  // Another session of the same person, and another person, stay locked.
  assert.ok(locked(await api.pageData(maxPhone, secret)));
  assert.ok(locked(await api.pageData(olga, secret)));
  // Without a session (a background job as the person) it is locked.
  assert.ok(locked(await api.pageData(member, secret)));
  // Opening renews the 15 minutes; past them it is locked again.
  const key = max.unlockKey!;
  const stored = async () => Number((await one<{ until: number }>("SELECT until FROM space_unlocks WHERE session_key=?", key))!.until);
  await run("UPDATE space_unlocks SET until=? WHERE session_key=?", Date.now() + 5 * 60_000, key);
  // A timed refresh does not count; opening it again does.
  await api.pageData(max, secret, { presence: false });
  assert.ok((await stored()) < Date.now() + 6 * 60_000);
  await api.pageData(max, secret, { renew: true });
  assert.ok((await stored()) > Date.now() + 14 * 60_000);
  // So does a change on the page.
  await run("UPDATE space_unlocks SET until=? WHERE session_key=?", Date.now() + 5 * 60_000, key);
  await act({ action: "page.update", pageId: child, patch: { title: "Unterseite" } }, max);
  assert.ok((await stored()) > Date.now() + 14 * 60_000);
  await run("UPDATE space_unlocks SET until=? WHERE session_key=?", Date.now() - 1, key);
  assert.ok(locked(await api.pageData(max, secret)));
  // "Sperren" ends it at once.
  await act({ action: "protection.unlock", spaceId: team, password: "geheim-123" }, max);
  assert.ok(!locked(await api.pageData(max, secret)));
  await act({ action: "protection.lock", spaceId: team }, max);
  assert.ok(locked(await api.pageData(max, secret)));
});

test("wrong passwords: 5 then a pause, 20 a day, managers hear of it", async () => {
  await clearAttempts();
  const now = Date.now();
  for (let i = 0; i < 5; i++) assert.equal(await status(() => protection.unlockSpace(max, team, "falsch-123", now + i)), 403);
  // The sixth waits – even with the right password.
  assert.equal(await status(() => protection.unlockSpace(max, team, "geheim-123", now + 10)), 429);
  assert.ok(await one("SELECT 1 FROM notifications WHERE user_id=? AND kind='security' AND body LIKE ?", owner.id, "%Max%"));
  // Later in the day: up to 20 in all.
  let at = now + 6 * 60_000;
  for (let i = 0; i < 15; i++) {
    if (i % 5 === 0) at += 6 * 60_000;
    assert.equal(await status(() => protection.unlockSpace(max, team, "falsch-123", at + i)), 403);
  }
  assert.equal(await status(() => protection.unlockSpace(max, team, "geheim-123", at + 20 * 60_000)), 429);
  await clearAttempts();
  // A right one clears the count.
  await protection.unlockSpace(max, team, "geheim-123");
  await act({ action: "protection.lock", spaceId: null }, max);
});

test("changing the password needs the current one and locks every other session", async () => {
  await clearAttempts();
  await act({ action: "protection.unlock", spaceId: team, password: "geheim-123" }, max);
  assert.equal(await status(() => act({ action: "protection.set", spaceId: team, password: "neu-geheim-1" })), 403);
  assert.equal(await status(() => act({ action: "protection.set", spaceId: team, password: "neu-geheim-1", current: "falsch-123" })), 403);
  await act({ action: "protection.set", spaceId: team, password: "neu-geheim-1", current: "geheim-123" });
  assert.ok(locked(await api.pageData(max, secret)));
  // Who changed it stays unlocked in their session.
  assert.ok(!locked(await api.pageData(olga, secret)));
  assert.equal(await status(() => protection.unlockSpace(max, team, "geheim-123")), 403);
  await clearAttempts();
  await protection.unlockSpace(max, team, "neu-geheim-1");
  await act({ action: "protection.lock", spaceId: null }, max);
  await act({ action: "protection.lock", spaceId: null }, olga);
  assert.ok(await one("SELECT 1 FROM audit WHERE action='protection.change'"));
});

test("unmarking needs the space unlocked; a sub-page of a protected page cannot be unmarked alone", async () => {
  assert.equal(await status(() => act({ action: "protection.page", pageId: secret, protected: false }, max)), 423);
  await act({ action: "protection.unlock", spaceId: team, password: "neu-geheim-1" }, max);
  assert.equal(await status(() => act({ action: "protection.page", pageId: child, protected: false }, max)), 409);
  await act({ action: "protection.page", pageId: secret, protected: false }, max);
  assert.ok(!locked(await api.pageData(rita, secret)));
  while (await processSearchIndex()) {}
  assert.ok((await searchWorkspace(rita, wid, "SECRET-BODY")).some((r) => r.id === secret));
  // Marked again: out of the index again.
  await act({ action: "protection.page", pageId: secret, protected: true }, max);
  while (await processSearchIndex()) {}
  assert.ok(!(await searchWorkspace(rita, wid, "SECRET-BODY")).some((r) => r.id === secret));
  await act({ action: "protection.lock", spaceId: team }, max);
});

test("duplicating and moving: only unlocked, the copy stays protected, moving needs a password there", async () => {
  await act({ action: "protection.unlock", spaceId: team, password: "neu-geheim-1" }, max);
  const copy = createdResult(await act({ action: "page.duplicate", pageId: secret }, max));
  assert.ok((await one<{ protected_at: string | null }>("SELECT protected_at FROM pages WHERE id=?", copy.id))!.protected_at);
  assert.ok(locked(await api.pageData(rita, copy.id)));
  // Into a space without a password: refused.
  assert.equal(await status(() => act({ action: "page.move", pageId: copy.id, spaceId: other, placement: "inside" }, max)), 409);
  // A page moved below a protected one is protected with it, search included.
  const loose = await create({ title: "Lose" });
  await setHtml(loose, "<p>SECRET-LOOSE</p>");
  while (await processSearchIndex()) {}
  assert.ok((await searchWorkspace(rita, wid, "SECRET-LOOSE")).some((r) => r.id === loose));
  await act({ action: "page.move", pageId: loose, targetId: secret, placement: "inside" }, max);
  while (await processSearchIndex()) {}
  assert.ok(locked(await api.pageData(rita, loose)));
  assert.ok(!(await searchWorkspace(max, wid, "SECRET-LOOSE")).some((r) => r.id === loose));
  await act({ action: "protection.lock", spaceId: team }, max);
});

test("the owner's reset needs a confirmation, notifies, unprotects and is logged", async () => {
  const third = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Dritter" }, max)).id;
  await act({ action: "protection.set", spaceId: third, password: "max-geheim-1" }, max);
  const page = await create({ title: "Max geheim", spaceId: third }, max);
  await act({ action: "protection.page", pageId: page, protected: true }, max);
  assert.ok(locked(await api.pageData(olga, page)));
  // Without the step-up the owner is asked to confirm.
  assert.equal(await status(() => act({ action: "protection.set", spaceId: third, password: null }, olga)), 403);
  // A non-owner cannot reset without the password.
  assert.equal(await status(() => act({ action: "protection.set", spaceId: third, password: null }, rita)), 403);
  const result = await act({ action: "protection.set", spaceId: third, password: null }, { ...olga, stepUp: true });
  assertReply(result, protectionChange);
  assert.equal(result.unprotected, 1);
  assert.ok(!locked(await api.pageData(olga, page)));
  assert.ok(await one("SELECT 1 FROM notifications WHERE user_id=? AND kind='security' AND body LIKE ?", member.id, "%zurückgesetzt%"));
  assert.ok(await one("SELECT 1 FROM audit WHERE action='protection.reset' AND resource_id=?", third));
  assert.ok(await one("SELECT 1 FROM security_events WHERE kind='protection.reset'"));
  // The auth route confirms before the reset (modules/auth/step-up.ts).
  const { readFileSync } = await import("node:fs");
  const route = readFileSync("app/api/auth/[action]/handler.ts", "utf8");
  const start = route.indexOf('if (action === "protection-reset") {');
  assert.ok(start > 0);
  const block = route.slice(start, route.indexOf("}", route.indexOf("return Response.json", start)));
  assert.ok(block.indexOf("await confirm();") < block.indexOf("stepUp: true"));
});

test("removing the password with the current one opens the pages again", async () => {
  await clearAttempts();
  const fourth = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Vierter" })).id;
  await act({ action: "protection.set", spaceId: fourth, password: "vier-geheim" });
  const page = await create({ title: "Vier", spaceId: fourth });
  await act({ action: "protection.page", pageId: page, protected: true });
  assert.equal(await status(() => act({ action: "protection.set", spaceId: fourth, password: null, current: "falsch-123" })), 403);
  await clearAttempts();
  const removed = await act({ action: "protection.set", spaceId: fourth, password: null, current: "vier-geheim" });
  assertReply(removed, protectionChange);
  assert.equal(removed.unprotected, 1);
  assert.equal(await one("SELECT 1 FROM space_protection WHERE space_id=?", fourth), undefined);
  assert.ok(!locked(await api.pageData(rita, page)));
});

test("passkey unlock: only with user verification, then for this session", async () => {
  const { createSign, generateKeyPairSync, createHash, randomBytes } = await import("node:crypto");
  const { isoCBOR } = await import("@simplewebauthn/server/helpers");
  const auth = await import("../modules/auth/local-auth");
  // A software authenticator: a P-256 key stored as the person's passkey.
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = publicKey.export({ format: "jwk" });
  assert.ok(jwk.x && jwk.y);
  const cose = isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]));
  const credential = randomBytes(16).toString("base64url");
  await run("INSERT INTO passkeys(id,user_id,public_key,counter,transports,name,created_at) VALUES(?,?,?,?,?,?,?)", credential, member.id, Buffer.from(cose), 0, "[]", "Touch ID", Date.now());
  let counter = 1;
  const assertion = (challenge: string, verified: boolean) => {
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: "https://flowplan.example.test", crossOrigin: false }));
    const flags = verified ? 0x05 : 0x01;
    const authenticatorData = Buffer.concat([createHash("sha256").update("flowplan.example.test").digest(), Buffer.from([flags]), Buffer.from([0, 0, 0, counter++])]);
    const signer = createSign("SHA256");
    signer.update(Buffer.concat([authenticatorData, createHash("sha256").update(clientDataJSON).digest()]));
    return {
      id: credential,
      rawId: credential,
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: clientDataJSON.toString("base64url"),
        authenticatorData: authenticatorData.toString("base64url"),
        signature: signer.sign(privateKey).toString("base64url"),
        userHandle: null,
      },
    };
  };
  const first = await auth.passkeyUnlockOptions(member.id, "de");
  assert.equal(first.options.userVerification, "required");
  // Only presence (a security key's touch) does not unlock.
  assert.equal(await auth.passkeyUnlock(member.id, first.token, assertion(first.options.challenge, false)), false);
  // Someone else's challenge or a used one neither.
  const second = await auth.passkeyUnlockOptions(member.id, "de");
  assert.equal(await auth.passkeyUnlock(owner.id, second.token, assertion(second.options.challenge, true)), false);
  const third = await auth.passkeyUnlockOptions(member.id, "de");
  assert.equal(await auth.passkeyUnlock(member.id, third.token, assertion(third.options.challenge, true)), true);
  assert.equal(await auth.passkeyUnlock(member.id, third.token, assertion(third.options.challenge, true)), false);
  // Verified: the route unlocks the space for this session.
  await protection.unlockSpaceWithPasskey(max, team);
  assert.ok(!locked(await api.pageData(max, secret)));
  assert.ok(locked(await api.pageData(maxPhone, secret)));
  await act({ action: "protection.lock", spaceId: team }, max);
  // The lock screen offers it only to someone with a passkey.
  assert.equal((await protection.protectedLockInfo(max, team)).passkey, true);
  assert.equal((await protection.protectedLockInfo(rita, team)).passkey, false);
});

test("input is checked: ids, password types and sizes", async () => {
  for (const input of [
    { action: "protection.unlock", spaceId: "nope", password: "x" },
    { action: "protection.unlock", spaceId: team, password: 12345678 },
    { action: "protection.unlock", spaceId: team, password: "x".repeat(201) },
    { action: "protection.set", spaceId: team, password: ["a"] },
    { action: "protection.page", pageId: secret, protected: "ja" },
    { action: "protection.lock", spaceId: "../../" },
    { action: "protection.status", spaceId: 1 },
  ])
    assert.equal(await status(() => act(input, max)), 400, JSON.stringify(input));
  const info = await act({ action: "protection.status", spaceId: team }, max);
  assertReply(info, z.object({ set: z.boolean(), manage: z.boolean(), pages: z.number() }));
  assert.equal(info.set, true);
  assert.equal(info.manage, false);
  assert.ok(info.pages >= 2);
});

test("account merge and deletion know the new columns", async () => {
  const { USER_REFERENCES, mergeAccounts } = await import("../modules/auth/account-merge");
  assert.equal(USER_REFERENCES["space_unlocks.user_id"], "drop");
  assert.equal(USER_REFERENCES["space_protection.set_by"], "move");
  // Merging: who set a password becomes the target; the source's unlocks go.
  const source = await account("Quelle"),
    target = await account("Ziel");
  await run("INSERT INTO members VALUES(?,?,?)", wid, source.id, "owner");
  const own = createdResult(await act({ action: "space.create", workspaceId: wid, name: "Quellraum" }, session(source))).id;
  await act({ action: "protection.set", spaceId: own, password: "quelle-123" }, session(source));
  assert.ok(await one("SELECT 1 FROM space_unlocks WHERE user_id=?", source.id));
  await mergeAccounts({ ...owner, isAdmin: true }, source.id, target.id);
  assert.equal((await one<{ set_by: string }>("SELECT set_by FROM space_protection WHERE space_id=?", own))!.set_by, target.id);
  assert.equal(await one("SELECT 1 FROM space_unlocks WHERE user_id IN (?,?)", source.id, target.id), undefined);
});
