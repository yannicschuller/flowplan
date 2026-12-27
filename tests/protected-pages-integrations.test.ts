// Protected pages (#950) and journal PINs: the Git integration of a
// database behind one – webhook address and secret (git-config), the issue
// sync's mapping, "Sync now" and unmapping – needs the unlock, not only
// edit rights (423, also for API tokens). The background issue sync runs
// without a session: a protected database is always locked there and is
// skipped with an error in its sync state, as before. Also: the page data
// says until when a journal's PIN unlock lasts (the client's lock screen).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../lib/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-protected-git-"));
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.ISSUE_SYNC_ALLOWED_HOSTS;
const { id, one, run } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const api = await import("../lib/api");
const { sessionUnlockKey } = await import("../lib/auth");
const { gitConfig, gitLinks } = await import("../lib/git-integration");
const { issueSyncDatabase, issueSyncOverview, runIssueSync, syncIssues } = await import("../lib/issue-sync");

async function account(name: string) {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: false, disabled: 0, created_at: "" } as Identity;
}
const owner = await account("Olga"),
  member = await account("Max");
const wid = await createWorkspace(owner.id, "Firma");
await run("INSERT INTO members VALUES(?,?,?)", wid, member.id, "editor");
const session = (user: Identity, key = "browser") => ({ ...user, unlockKey: sessionUnlockKey(`${user.id}-${key}`) }) as Identity;
const olga = session(owner),
  max = session(member);
// An API token of Olga's that may write.
const token = { ...owner, apiScope: "write" } as Identity;
type Result = { id: string } & Record<string, unknown>;
const act = async (input: Record<string, unknown>, as: Identity = olga) => (await api.command(as, input)) as Result;
const status = async (fn: () => unknown) => {
  try {
    await fn();
    return 200;
  } catch (e) {
    return (e as { status?: number }).status ?? String(e);
  }
};
const team = (await act({ action: "space.create", workspaceId: wid, name: "Team" })).id;
const tickets = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Tickets", kind: "database", databaseKind: "empty" })).id;
// The webhook address and secret, set up before the page was protected.
const setup = (await act({ action: "git.setup", pageId: tickets })) as unknown as { token: string; secret: string };
const connectionId = (await act({ action: "issueSync.connect", workspaceId: wid, provider: "github", repo: "acme/web", token: "ghp_secret" })).id;
const mapIssues = async (pageId: string, repo: string) =>
  await run(
    "INSERT INTO issue_sync_maps(page_id,connection_id,repo,config,state,created_by,created_at) VALUES(?,?,?,?,?,?,?)",
    pageId,
    connectionId,
    repo,
    JSON.stringify({ title: "" }),
    JSON.stringify({ lastPull: 1 }),
    owner.id,
    Date.now(),
  );
await mapIssues(tickets, "acme/secret-repo");
await act({ action: "protection.set", spaceId: team, password: "geheim-123" });
await act({ action: "protection.page", pageId: tickets, protected: true });
await act({ action: "protection.lock", spaceId: null });
const unlock = async (as: Identity) => await act({ action: "protection.unlock", spaceId: team, password: "geheim-123" }, as);

test("a locked protected database: Git settings and issue sync need the unlock", async () => {
  // Edit rights alone no longer open the settings: 423 like the page.
  assert.equal(await status(() => gitConfig(olga, tickets)), 423);
  assert.equal(await status(() => gitConfig(max, tickets)), 423);
  // An API token never unlocks.
  assert.equal(await status(() => gitConfig(token, tickets)), 423);
  assert.equal(await status(() => issueSyncDatabase(olga, tickets)), 423);
  assert.equal(await status(() => issueSyncDatabase(token, tickets)), 423);
  assert.equal(await status(() => runIssueSync(olga, tickets)), 423);
  // Writes: a new address, turning it off, the back-link token, unmapping.
  for (const action of ["git.setup", "git.disable"]) assert.equal(await status(() => act({ action, pageId: tickets })), 423, action);
  assert.equal(await status(() => act({ action: "git.token", pageId: tickets, token: "ghp_x", provider: "github" })), 423);
  assert.equal(await status(() => act({ action: "issueSync.unmap", pageId: tickets })), 423);
  assert.ok(await one("SELECT 1 FROM issue_sync_maps WHERE page_id=?", tickets), "the mapping stays");
  // The record's commits as before (requireRow).
  assert.equal(await status(() => gitLinks(olga, tickets, id())), 423);
  // The workspace's connection list names the database, not its repository or state.
  const overview = await issueSyncOverview(olga, wid);
  assert.ok(overview.available);
  const listed = overview.connections[0].databases.find((d) => d.pageId === tickets)!;
  assert.deepEqual(listed, { pageId: tickets, title: "Tickets", repo: "", repos: [], state: {}, locked: true });
  assert.ok(!JSON.stringify(overview).includes("acme/secret-repo"));

  // Unlocked in this session: as before.
  await unlock(olga);
  const config = await gitConfig(olga, tickets);
  assert.equal(config?.token, setup.token);
  assert.equal(config?.secret, setup.secret);
  assert.equal((await issueSyncDatabase(olga, tickets)).map?.repo, "acme/secret-repo");
  const open = (await issueSyncOverview(olga, wid)) as { available: true; connections: { databases: { pageId: string; repo: string; locked?: boolean }[] }[] };
  assert.deepEqual(
    open.connections[0].databases.filter((d) => d.pageId === tickets).map((d) => [d.repo, !!d.locked]),
    [["acme/secret-repo", false]],
  );
  // Another session of the same person stays locked, and so does the token.
  assert.equal(await status(() => gitConfig(session(owner, "phone"), tickets)), 423);
  assert.equal(await status(() => gitConfig(token, tickets)), 423);
  await act({ action: "protection.lock", spaceId: team });
  assert.equal(await status(() => gitConfig(olga, tickets)), 423);
});

test("the background issue sync of a protected database stays skipped, as before", async () => {
  // It runs as the person who connected, without a session: protected
  // pages are always locked there – nothing goes out, the state says why.
  const result = await syncIssues(tickets);
  assert.equal(result.ok, false);
  assert.ok("error" in result && typeof result.error === "string" && result.error.length > 0);
  const state = JSON.parse((await one<{ state: string }>("SELECT state FROM issue_sync_maps WHERE page_id=?", tickets))!.state);
  assert.equal(state.error, result.error);
  // Even while the person has it unlocked in a browser.
  await unlock(olga);
  assert.equal((await syncIssues(tickets)).ok, false);
  await act({ action: "protection.lock", spaceId: null });
});

test("a database in a journal with a PIN: Git settings only after the PIN", async () => {
  const journal = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Tagebuch", kind: "journal" })).id;
  const db = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Journal-DB", kind: "database", parentId: journal, databaseKind: "empty" })).id;
  await act({ action: "git.setup", pageId: db });
  await act({ action: "journal.lock", pageId: journal, pin: "471108" });
  // Setting the PIN unlocked it for Olga; Max has not entered it.
  assert.ok(await gitConfig(olga, db));
  assert.equal(await status(() => gitConfig(max, db)), 423);
  assert.equal(await status(() => issueSyncDatabase(max, db)), 423);
  await act({ action: "journal.relock", pageId: journal });
  assert.equal(await status(() => gitConfig(olga, db)), 423);
  assert.equal(await status(() => act({ action: "git.disable", pageId: db })), 423);
  await act({ action: "journal.unlock", pageId: journal, pin: "471108" }, max);
  assert.ok(await gitConfig(max, db));
});

test("the page data names until when the unlock lasts", async () => {
  const journal = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Notizen", kind: "journal" })).id;
  const below = (await act({ action: "page.create", workspaceId: wid, spaceId: team, title: "Darunter", parentId: journal })).id;
  const open = (await api.pageData(olga, below)) as { journalUnlock?: unknown };
  assert.equal(open.journalUnlock, undefined, "no PIN: nothing to watch");
  await act({ action: "journal.lock", pageId: journal, pin: "123456" });
  const before = Date.now();
  const data = (await api.pageData(olga, below)) as { journalUnlock?: { journalId: string; until: number } };
  assert.equal(data.journalUnlock?.journalId, journal);
  assert.ok(data.journalUnlock!.until > before && data.journalUnlock!.until <= before + 15 * 60_000 + 1000);
  await act({ action: "journal.relock", pageId: journal });
  const locked = (await api.pageData(olga, below)) as { locked?: unknown; journalUnlock?: unknown };
  assert.ok(locked.locked);
  assert.equal(locked.journalUnlock, undefined);
  // A protected page: `protection.until`.
  await unlock(olga);
  const page = (await api.pageData(olga, tickets)) as { protection?: { until: number | null } };
  assert.ok(typeof page.protection?.until === "number" && page.protection.until > Date.now());
  await act({ action: "protection.lock", spaceId: null });
});
