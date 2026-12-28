// One database with the issues of several repositories (#1839): the list,
// the "Repository" property, per-repository cursors and errors, and that a
// database with a single one (also an older stored state and an API client
// that knows only `repo`) keeps working.
import { setInterval } from "node:timers/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createdResult } from "./helpers/created-result";
import type { Identity, Row } from "../modules/shared/types";
import type { JsonMembers } from "../modules/shared/json-value";
import type { IssueHttpRequest, IssueHttpResponse } from "../modules/issues/provider-api";
import { repositoryOption, reposOf, withRepositoryOptions } from "../modules/issues/issue-sync-repos";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-issue-repos-"));
delete process.env.ISSUE_SYNC_ALLOWED_HOSTS;
const { id, run, one, all } = await import("../modules/platform/db");
const { command, database, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { syncIssues, receiveIssueWebhook } = await import("../modules/issues/issue-sync");
const { createIssueSyncFields, issueSyncLabels, issueSyncDatabase, issueSyncOverview, RepositoryTaken } = await import("../modules/issues/issue-connections");
const { setIssueSyncTransport } = await import("../modules/issues/provider-api");

/* ---------- A GitHub with several repositories ---------- */

type Issue = { id: number; number: number; title: string; state: string; labels: string[]; milestone: number | null; updated: number };
class Repo {
  issues: Issue[] = [];
  labels: string[] = [];
  comments: string[] = [];
  milestones: { number: number; due: string }[] = [];
  fail: IssueHttpResponse | null = null;
  constructor(public name: string) {}
  add(title: string, extra: Partial<Issue> = {}) {
    const issue = { id: ++ids, number: this.issues.length + 1, title, state: "open", labels: [], milestone: null, updated: tick(), ...extra };
    this.issues.push(issue);
    return issue;
  }
}
let ids = 1000;
let clock = Date.parse("2026-01-01T00:00:00Z");
const tick = () => (clock += 1000);
const repos = new Map<string, Repo>();
const repo = (name: string) => {
  const made = new Repo(name);
  repos.set(name.toLowerCase(), made);
  return made;
};
let requests: IssueHttpRequest[] = [];
// Runs once, while the next answer of this kind is on its way.
let meanwhile: (() => Promise<void>) | null = null,
  during = "GET /issues";
const answer = <T>(data: T, status = 200, headers = {}): IssueHttpResponse => ({ status, headers, body: JSON.stringify(data) });
setIssueSyncTransport(async (request) => {
  requests.push(request);
  const url = new URL(request.url);
  if (meanwhile && during === `${request.method} /${url.pathname.split("/").pop()}`) {
    const work = meanwhile;
    meanwhile = null;
    await work();
  }
  const [, , owner, name, part, number] = url.pathname.split("/");
  const target = repos.get(`${owner}/${name}`.toLowerCase());
  if (!target) return answer({}, 404);
  if (target.fail) return target.fail;
  const body = request.body ? JSON.parse(request.body) : {};
  const json = (i: Issue) => ({
    id: i.id,
    number: i.number,
    html_url: `https://github.com/${target.name}/issues/${i.number}`,
    title: i.title,
    body: "",
    state: i.state,
    labels: i.labels,
    assignees: [],
    milestone: i.milestone ? { number: i.milestone, due_on: `${target.milestones.find((m) => m.number === i.milestone)!.due}T07:00:00Z` } : null,
    updated_at: new Date(i.updated).toISOString(),
    comments: 0,
  });
  if (part === "issues" && url.pathname.endsWith("/comments")) {
    if (request.method === "GET") return answer([]);
    target.comments.push(body.body);
    return answer({ id: ++ids, body: body.body, created_at: new Date(tick()).toISOString(), user: { login: "x" } }, 201);
  }
  if (part === "labels") return answer(target.labels.map((l) => ({ name: l })));
  if (part === "milestones") return answer(target.milestones.map((m) => ({ number: m.number, due_on: `${m.due}T07:00:00Z` })));
  if (part !== "issues") return answer({ full_name: target.name });
  if (!number && request.method === "POST") return answer(json(target.add(body.title, { labels: body.labels || [], milestone: body.milestone ?? null })), 201);
  if (!number) {
    const since = Date.parse(url.searchParams.get("since") || "") || 0;
    return answer(target.issues.filter((i) => i.updated >= since).map(json));
  }
  const issue = target.issues.find((i) => i.number === Number(number));
  if (!issue) return answer({}, 404);
  if (request.method === "PATCH") Object.assign(issue, { title: body.title ?? issue.title, state: body.state ?? issue.state, labels: body.labels ?? issue.labels, updated: Date.now() });
  return answer(json(issue));
});
const pulls = (name: string) => requests.filter((r) => r.method === "GET" && r.url.includes(`/repos/${name}/issues?`));

/* ---------- Workspace and databases ---------- */

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "ada", "ada@test.invalid");
const owner: Identity = { id: uid, name: "ada", email: "ada@test.invalid", groups: [], isAdmin: false, disabled: 0, created_at: "" };
const wid = await createWorkspace(owner.id, "Dev"),
  boot = await bootstrap(owner, wid);
const act = async <Input extends { action: string }>(body: Input) => await command(owner, body);
async function makeDatabase(title: string) {
  const pageId = createdResult(await act({ action: "page.create", workspaceId: wid, spaceId: boot.spaces[0].id, kind: "database", title })).id;
  const db = await database(pageId);
  await act({
    action: "database.update",
    pageId,
    version: db.version,
    fields: [
      { id: "title", name: "Title", type: "text" },
      { id: "status", name: "Status", type: "select", options: ["Todo", "Done"] },
      { id: "due", name: "Due", type: "date" },
      { id: "repo", name: "Repository", type: "select", options: [] },
    ],
    views: db.views,
  });
  return pageId;
}
const connectionId = createdResult(await act({ action: "issueSync.connect", workspaceId: wid, provider: "github", token: "ghp_test" })).id;
const config = (extra: JsonMembers = {}) => ({ title: "title", status: { field: "status", map: [] }, milestone: "due", repository: "repo", importExisting: true, ...extra });
const map = async (pageId: string, list: string[], extra: JsonMembers = {}) => await act({ action: "issueSync.map", pageId, connectionId, repos: list, config: config(extra) });
const cellsOf = (cells: string): Row["cells"] => JSON.parse(cells);
const rowsOf = async (pageId: string) =>
  (await all<{ id: string; cells: string; version: number }>("SELECT id,cells,version FROM rows WHERE page_id=? ORDER BY position", pageId)).map((r) => ({ id: r.id, version: r.version, ...cellsOf(r.cells) }));
const row = async (pageId: string, title: string): Promise<any> => (await rowsOf(pageId)).find((r: any) => r.title === title)!;
const create = async (pageId: string, cells: JsonMembers) => createdResult(await act({ action: "row.create", pageId, cells })).id;
const update = async (pageId: string, title: string, cells: JsonMembers) => {
  const r = await row(pageId, title);
  await act({ action: "row.update", pageId, rowId: r.id, version: r.version, cells });
};
const stored = async (pageId: string) => {
  const m = (await one<{ repo: string; state: string; created_at: number }>("SELECT repo,state,created_at FROM issue_sync_maps WHERE page_id=?", pageId))!;
  return { ...m, repos: reposOf(m) };
};
const links = async (pageId: string) => (await all<{ repo: string }>("SELECT repo FROM issue_links WHERE page_id=? ORDER BY repo", pageId)).map((l) => l.repo);
const queued = async (rowId: string) => !!(await one("SELECT 1 FROM issue_sync_queue WHERE row_id=?", rowId));
const options = async (pageId: string) => (await database(pageId)).fields.find((f) => f.id === "repo")!.options;

test("options: one per repository, no second for another case, long names shortened", () => {
  assert.deepEqual(withRepositoryOptions(["Acme/Web", "x"], ["acme/web", "acme/api"]), ["Acme/Web", "x", "acme/api"]);
  const long = `group/${"sub/".repeat(40)}project`;
  assert.equal(repositoryOption(long).length, 100);
  assert.equal(withRepositoryOptions([], [long, long]).length, 1);
});

test("two repositories in one database: records say where they belong, options are added", async () => {
  repo("acme/web").add("Web bug");
  repo("acme/api").add("Api bug");
  const pageId = await makeDatabase("Two");
  await assert.rejects(map(pageId, ["acme/web", "acme/api"], { repository: "" }), /„Repository“ zuordnen/);
  await assert.rejects(map(pageId, ["acme/web", "acme/api"], { repository: "due" }), /passt nicht/);
  await map(pageId, ["acme/web", "ACME/web", "acme/api"]);
  assert.deepEqual(await options(pageId), ["acme/web", "acme/api"]);
  const result = await syncIssues(pageId, { scan: true });
  assert.equal(result.ok, true);
  assert.equal(result.pulled, 2);
  assert.equal((await row(pageId, "Web bug")).repo, "acme/web");
  assert.equal((await row(pageId, "Api bug")).repo, "acme/api");
  assert.deepEqual(await links(pageId), ["acme/api", "acme/web"]);
  // Nothing to do in a second run, and nothing comes twice.
  requests = [];
  const again = await syncIssues(pageId, { scan: true });
  assert.equal(again.pulled, 0);
  assert.ok(requests.every((r) => r.method === "GET"));
  assert.equal((await rowsOf(pageId)).length, 2);
  // The API answers with the list and, as before, the first one.
  const status = (await issueSyncDatabase(owner, pageId)).map!;
  assert.equal(status.repo, "acme/web");
  assert.deepEqual(status.repos, ["acme/web", "acme/api"]);
  assert.deepEqual(status.state.repos.map((r) => [r.repo, r.error]), [["acme/web", null], ["acme/api", null]]);
  assert.ok(!("gone" in status.state));
  const overview = await issueSyncOverview(owner, wid);
  const listed = overview.available ? overview.connections[0].databases.find((d) => d.pageId === pageId) : undefined;
  assert.deepEqual(listed!.repos, ["acme/web", "acme/api"]);

  // A new record waits for its repository; no error.
  const fresh = await create(pageId, { title: "Where to", status: "Todo" });
  let run1 = await syncIssues(pageId, { pushOnly: true });
  assert.deepEqual([run1.ok, run1.pushed], [true, 0]);
  await update(pageId, "Where to", { repo: "acme/api" });
  run1 = await syncIssues(pageId, { pushOnly: true });
  assert.equal(run1.pushed, 1);
  assert.equal(repos.get("acme/api")!.issues.at(-1)!.title, "Where to");
  assert.equal(repos.get("acme/web")!.issues.length, 1);
  // A linked record keeps its repository: put back, no second issue.
  await update(pageId, "Where to", { repo: "acme/web" });
  requests = [];
  await syncIssues(pageId, { pushOnly: true });
  assert.equal((await row(pageId, "Where to")).repo, "acme/api");
  assert.equal(requests.length, 0);
  await update(pageId, "Where to", { repo: "" });
  await syncIssues(pageId, { scan: true });
  assert.equal((await row(pageId, "Where to")).repo, "acme/api");
  assert.equal(repos.get("acme/web")!.issues.length, 1);
  assert.equal(repos.get("acme/api")!.issues.length, 2);
  assert.equal(await queued(fresh), false);
  // An edit goes to the right one.
  await update(pageId, "Where to", { status: "Done" });
  await syncIssues(pageId, { pushOnly: true });
  assert.equal(repos.get("acme/api")!.issues.at(-1)!.state, "closed");
  await act({ action: "issueSync.unmap", pageId });
});

test("an unknown repository is not pushed; once added to the list, its waiting record is", async () => {
  repo("wait/a");
  repo("wait/b");
  const later = repo("wait/later");
  const pageId = await makeDatabase("Waiting");
  await map(pageId, ["wait/a", "wait/b"]);
  const db = await database(pageId);
  await act({ action: "database.update", pageId, version: db.version, views: db.views, fields: db.fields.map((f) => (f.id === "repo" ? { ...f, options: [...f.options!, "wait/later"] } : f)) });
  const rid = await create(pageId, { title: "Early", repo: "wait/later" });
  const first = await syncIssues(pageId, { scan: true });
  assert.deepEqual([first.ok, first.pushed], [true, 0]);
  assert.equal(await queued(rid), false);
  await map(pageId, ["wait/a", "wait/b", "wait/later"]);
  assert.equal(await queued(rid), true);
  assert.equal((await syncIssues(pageId, { pushOnly: true })).pushed, 1);
  assert.equal(later.issues[0].title, "Early");
});

test("adding a repository later fetches only its issues; removing one leaves the others alone", async () => {
  const web = repo("grow/web");
  web.add("One");
  web.add("Two");
  const pageId = await makeDatabase("Grow");
  await map(pageId, ["grow/web"]);
  await syncIssues(pageId, { scan: true });
  const before = (await stored(pageId)).repos[0];
  assert.ok(before.cursor);

  repo("grow/docs").add("Old docs issue");
  await map(pageId, ["grow/web", "grow/docs"]);
  assert.deepEqual((await stored(pageId)).repos[0], before);
  requests = [];
  assert.equal((await syncIssues(pageId, { scan: true })).pulled, 1);
  assert.match(pulls("grow/web")[0].url, /since=/);
  assert.doesNotMatch(pulls("grow/docs")[0].url, /since=/);
  assert.equal((await row(pageId, "Old docs issue")).repo, "grow/docs");

  // Without "existing issues", a repository starts when it is added.
  repo("grow/new").add("Before it was added");
  await map(pageId, ["grow/web", "grow/docs", "grow/new"], { importExisting: false });
  requests = [];
  assert.equal((await syncIssues(pageId)).pulled, 0);
  assert.match(pulls("grow/new")[0].url, /since=/);

  // Removing one: its links and queue entries go, records stay.
  await update(pageId, "Old docs issue", { status: "Done" });
  await update(pageId, "One", { status: "Done" });
  const docsRow = await row(pageId, "Old docs issue");
  await run("INSERT INTO comments(id,page_id,row_id,author_id,body) VALUES(?,?,?,?,?)", "c-docs", pageId, docsRow.id, owner.id, "x");
  await run("INSERT INTO issue_comment_links(comment_id,page_id,provider,repo,remote_id) VALUES('c-docs',?,'github','grow/docs','1')", pageId);
  await run("INSERT INTO issue_comment_links(comment_id,page_id,provider,repo,remote_id) VALUES('c-web',?,'github','grow/web','2')", pageId);
  const kept = (await stored(pageId)).repos[0];
  await map(pageId, ["grow/web"]);
  assert.deepEqual(await links(pageId), ["grow/web", "grow/web"]);
  assert.deepEqual((await all<{ comment_id: string }>("SELECT comment_id FROM issue_comment_links WHERE page_id=?", pageId)).map((c) => c.comment_id), ["c-web"]);
  assert.equal(await queued(docsRow.id), false);
  assert.equal(await queued((await row(pageId, "One")).id), true);
  assert.equal((await rowsOf(pageId)).length, 3);
  assert.deepEqual((await stored(pageId)).repos, [kept]);

  // The one left does not take the removed one's records, edited or not,
  // with or without the property.
  await update(pageId, "Old docs issue", { status: "Todo" });
  await syncIssues(pageId, { scan: true });
  await map(pageId, ["grow/web"], { repository: "" });
  await update(pageId, "Old docs issue", { status: "Done" });
  await syncIssues(pageId, { scan: true });
  assert.deepEqual(web.issues.map((i) => i.title), ["One", "Two"]);
  // A new record does become an issue, as with one repository before.
  // (Record times are whole seconds.)
  const second = () => Math.floor(Date.now() / 1000);
  const edited = second();
  for await (const _ of setInterval(20)) if (second() > edited) break;
  await create(pageId, { title: "Brand new" });
  await syncIssues(pageId, { pushOnly: true });
  assert.equal(web.issues.at(-1)!.title, "Brand new");
  // Added again: its earlier records do not become issues a second time.
  await map(pageId, ["grow/web", "grow/docs"], { importExisting: false });
  await update(pageId, "Old docs issue", { status: "Todo" });
  await syncIssues(pageId, { scan: true });
  assert.equal(repos.get("grow/docs")!.issues.length, 1);
});

test("one failing repository does not stop the others; its changes wait", async () => {
  const good = repo("fail/good"),
    bad = repo("fail/bad");
  const pageId = await makeDatabase("Failing");
  await map(pageId, ["fail/bad", "fail/good"]);
  bad.add("Bad one");
  assert.equal((await syncIssues(pageId, { scan: true })).ok, true);
  bad.fail = answer({}, 404);
  good.add("Good one");
  // More waiting for the failing one than a run pushes.
  for (let i = 0; i < 26; i++) await create(pageId, { title: `B${i}`, repo: "fail/bad" });
  await create(pageId, { title: "To good", repo: "fail/good" });
  const cursor = (await stored(pageId)).repos[0].cursor;
  const result = await syncIssues(pageId, { scan: true });
  assert.equal(result.ok, false);
  assert.match(String(result.error), /nicht gefunden/);
  assert.equal(result.pulled, 1);
  assert.equal(result.pushed, 1);
  assert.ok(good.issues.some((i) => i.title === "To good"));
  const state = (await issueSyncDatabase(owner, pageId)).map!.state;
  assert.match(String(state.repos[0].error), /nicht gefunden/);
  assert.equal(state.repos[1].error, null);
  assert.equal((await stored(pageId)).repos[0].cursor, cursor);
  // A push elsewhere does not hide the error.
  await update(pageId, "To good", { status: "Done" });
  const pushOnly = await syncIssues(pageId, { repos: ["fail/good"] });
  assert.equal(pushOnly.pushed, 1);
  assert.match(String((await issueSyncDatabase(owner, pageId)).map!.state.repos[0].error), /nicht gefunden/);
  bad.fail = null;
  const healed = await syncIssues(pageId, { scan: true });
  assert.equal(healed.ok, true);
  assert.equal(healed.error, null);
  await syncIssues(pageId, { scan: true });
  assert.equal(bad.issues.length, 27);
  // No access to one: its labels are missing, the others' are there.
  bad.fail = answer({}, 403);
  good.labels = ["bug"];
  assert.deepEqual((await issueSyncLabels(owner, { pageId, connectionId, repos: ["fail/bad", "fail/good"] })).labels, ["bug"]);
});

test("a rate limit pauses the whole connection", async () => {
  const pageId = await makeDatabase("Limited");
  repo("limit/a").fail = answer({}, 429, { "retry-after": "120" });
  repo("limit/b").add("Later");
  await map(pageId, ["limit/a", "limit/b"]);
  requests = [];
  const result = await syncIssues(pageId, { scan: true });
  assert.match(String(result.error), /begrenzt/);
  assert.equal(pulls("limit/b").length, 0);
  assert.ok((await syncIssues(pageId)).backoffUntil);
  await run("UPDATE issue_connections SET state='{}' WHERE id=?", connectionId);
  repos.get("limit/a")!.fail = null;
  assert.equal((await syncIssues(pageId)).pulled, 1);
});

test("each repository feeds one database; at most 20", async () => {
  const first = await makeDatabase("First"),
    second = await makeDatabase("Second");
  await map(first, ["own/a", "own/b"]);
  const taken = await map(second, ["own/c", "Own/B"]).catch((e) => e);
  assert.ok(taken instanceof RepositoryTaken);
  assert.deepEqual(taken.extra, { database: { id: first, title: "First" }, repo: "Own/B" });
  assert.equal(await one("SELECT 1 FROM issue_sync_maps WHERE page_id=?", second), undefined);
  await assert.rejects(map(second, Array.from({ length: 21 }, (_, i) => `many/r${i}`)), /Höchstens 20/);
  await map(second, Array.from({ length: 20 }, (_, i) => `many/r${i}`));
  assert.equal((await stored(second)).repos.length, 20);
  // Free again once removed.
  await map(first, ["own/a"]);
  await map(second, ["own/b"]);
  assert.equal((await stored(second)).repo, "own/b");
});

test("the webhook finds the database by any of its repositories and pulls only that one", async () => {
  const pageId = await makeDatabase("Hooks");
  repo("hook/a").add("A");
  repo("hook/b").add("B");
  await map(pageId, ["hook/a", "hook/b"]);
  const connection = (await one<{ hook_token: string }>("SELECT hook_token FROM issue_connections WHERE id=?", connectionId))!;
  const overview = await issueSyncOverview(owner, wid);
  const secret = overview.available ? overview.connections[0].hookSecret : "";
  const payload = JSON.stringify({ repository: { full_name: "Hook/B" } });
  const headers = new Headers({ "x-github-event": "issues", "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}` });
  const result = await receiveIssueWebhook(connection.hook_token, headers, payload);
  assert.deepEqual(result.pages, [pageId]);
  requests = [];
  await syncIssues(pageId, { repos: result.repos });
  assert.equal(pulls("hook/a").length, 0);
  assert.equal(pulls("hook/b").length, 1);
});

test("milestones are looked up in the record's repository", async () => {
  const pageId = await makeDatabase("Milestones");
  repo("ms/a").milestones = [{ number: 1, due: "2026-12-01" }];
  repo("ms/b").milestones = [{ number: 9, due: "2026-12-01" }];
  await map(pageId, ["ms/a", "ms/b"]);
  await create(pageId, { title: "In a", repo: "ms/a", due: "2026-12-01" });
  await create(pageId, { title: "In b", repo: "ms/b", due: "2026-12-01" });
  await syncIssues(pageId, { pushOnly: true });
  assert.equal(repos.get("ms/a")!.issues[0].milestone, 1);
  assert.equal(repos.get("ms/b")!.issues[0].milestone, 9);
});

test("the property created from the mapping has the repositories as options", async () => {
  const pageId = await makeDatabase("Create");
  await map(pageId, ["made/a"], { repository: "" });
  const made = await createIssueSyncFields(owner, { pageId, connectionId, repos: ["made/a", "made/b"], fields: ["repository"], names: { repository: "Repo" } });
  assert.equal(made.properties[0].type, "select");
  assert.deepEqual(made.properties[0].options, ["made/a", "made/b"]);
  const saved = JSON.parse((await one<{ config: string }>("SELECT config FROM issue_sync_maps WHERE page_id=?", pageId))!.config);
  assert.equal(saved.repository, made.fields.repository);
});

test("one repository: an older stored state and a client with `repo` alone keep working", async () => {
  const only = repo("solo/web");
  only.add("First");
  const pageId = await makeDatabase("Solo");
  await act({ action: "issueSync.map", pageId, connectionId, repo: "solo/web", config: config({ repository: "" }) });
  await syncIssues(pageId, { scan: true });
  // As written before #1839: no list, the cursor at the top.
  const now = await stored(pageId);
  const old = { lastPull: 5, cursor: now.repos[0].cursor, scanAt: Date.now(), error: null };
  await run("UPDATE issue_sync_maps SET state=? WHERE page_id=?", JSON.stringify(old), pageId);
  requests = [];
  only.add("Second");
  assert.equal((await syncIssues(pageId)).pulled, 1);
  assert.match(pulls("solo/web")[0].url, /since=/);
  // A new record needs no property.
  await create(pageId, { title: "Third" });
  assert.equal((await syncIssues(pageId, { pushOnly: true })).pushed, 1);
  // Saving again (the older client) keeps links and cursor.
  const cursor = (await stored(pageId)).repos[0].cursor;
  await act({ action: "issueSync.map", pageId, connectionId, repo: "solo/web", config: config({ repository: "" }) });
  assert.equal((await stored(pageId)).repos[0].cursor, cursor);
  assert.equal((await links(pageId)).length, 3);

  // A second one is added: the property is filled for all linked records.
  repo("solo/api");
  await map(pageId, ["solo/web", "solo/api"]);
  await syncIssues(pageId, { pushOnly: true });
  assert.deepEqual((await rowsOf(pageId)).map((r: any) => r.repo), ["solo/web", "solo/web", "solo/web"]);
  // The older client changes a setting: the other repository stays.
  await act({ action: "issueSync.map", pageId, connectionId, repo: "solo/web", config: config({ direction: "pull" }) });
  assert.deepEqual((await stored(pageId)).repos.map((r) => r.repo), ["solo/web", "solo/api"]);
  // The same repository in another case keeps its links and its option.
  await map(pageId, ["Solo/Web", "solo/api"]);
  assert.deepEqual(await links(pageId), ["Solo/Web", "Solo/Web", "Solo/Web"]);
  assert.deepEqual(await options(pageId), ["solo/web", "solo/api"]);
  assert.equal((await syncIssues(pageId, { scan: true })).pulled, 0);
  assert.equal((await rowsOf(pageId)).length, 3);
  // An option renamed by hand comes back with the values.
  const db = await database(pageId);
  await act({
    action: "database.update",
    pageId,
    version: db.version,
    views: db.views,
    fields: db.fields.map((f) => (f.id === "repo" ? { ...f, options: ["Website", "solo/api"] } : f)),
    optionRenames: [{ field: "repo", from: "solo/web", to: "Website" }],
  });
  await syncIssues(pageId);
  assert.ok((await options(pageId))!.some((o) => o.toLowerCase() === "solo/web"));
  assert.ok((await rowsOf(pageId)).every((r: any) => r.repo.toLowerCase() === "solo/web"));
  // Another repository instead starts over, as before.
  repo("solo/other");
  await act({ action: "issueSync.map", pageId, connectionId, repo: "solo/other", config: config({ repository: "" }) });
  assert.deepEqual(await links(pageId), []);
  assert.deepEqual((await stored(pageId)).repos.map((r) => r.repo), ["solo/other"]);
});

test("a repository removed while a run is on stays removed", async () => {
  const pageId = await makeDatabase("Race");
  repo("race/a").add("A");
  repo("race/b").add("B");
  await map(pageId, ["race/a", "race/b"]);
  const running = syncIssues(pageId);
  await map(pageId, ["race/a"]);
  await running;
  assert.deepEqual((await stored(pageId)).repos.map((r) => r.repo), ["race/a"]);
  assert.ok(!(await links(pageId)).includes("race/b"));
});

test("a repository removed while the others are read gets no issue any more", async () => {
  repo("late/a").add("A");
  const removed = repo("late/b");
  const pageId = await makeDatabase("Late");
  await map(pageId, ["late/a", "late/b"]);
  await syncIssues(pageId);
  const rowId = await create(pageId, { title: "Private plan", repo: "late/b" });
  meanwhile = async () => { await map(pageId, ["late/a"]); };
  await syncIssues(pageId, { scan: true });
  assert.equal(meanwhile, null);
  assert.deepEqual(removed.issues, []);
  assert.equal(await queued(rowId), true);
  await syncIssues(pageId);
  assert.deepEqual([removed.issues.length, await queued(rowId)], [0, false]);
});

test("a repository removed while its milestones are read gets no issue", async () => {
  repo("mile/a").add("A");
  const removed = repo("mile/b");
  const pageId = await makeDatabase("Milestones");
  await map(pageId, ["mile/a", "mile/b"]);
  await syncIssues(pageId);
  const rowId = await create(pageId, { title: "Private plan", repo: "mile/b" });
  during = "GET /milestones";
  meanwhile = async () => { await map(pageId, ["mile/a"]); };
  await syncIssues(pageId, { scan: true });
  during = "GET /issues";
  assert.equal(meanwhile, null);
  assert.deepEqual([removed.issues.length, await queued(rowId)], [0, true]);
});

test("a repository removed between two comments does not get the second", async () => {
  repo("note/a").add("A");
  const removed = repo("note/b");
  removed.add("B");
  const pageId = await makeDatabase("Comments"),
    comments = { pull: false, push: true };
  await map(pageId, ["note/a", "note/b"], { comments });
  await syncIssues(pageId);
  const { id: rowId } = await row(pageId, "B");
  for (const body of ["first", "second"]) await act({ action: "comment.create", pageId, rowId, body });
  during = "POST /comments";
  meanwhile = async () => { await map(pageId, ["note/a"], { comments }); };
  await syncIssues(pageId, { scan: true });
  during = "GET /issues";
  assert.equal(meanwhile, null);
  assert.equal(removed.comments.length, 1);
  assert.match(removed.comments[0], /first/);
});

test("a repository removed after a record was updated keeps the record waiting for its comments", async () => {
  repo("held/a").add("A");
  const removed = repo("held/b");
  removed.add("B");
  const pageId = await makeDatabase("Waiting"),
    comments = { pull: false, push: true };
  await map(pageId, ["held/a", "held/b"], { comments });
  await syncIssues(pageId);
  const { id: rowId } = await row(pageId, "B");
  for (const body of ["first", "second"]) await act({ action: "comment.create", pageId, rowId, body });
  await update(pageId, "B", { title: "B2" });
  assert.equal(await queued(rowId), true);
  during = "POST /comments";
  meanwhile = async () => { await map(pageId, ["held/a"], { comments }); };
  await syncIssues(pageId);
  during = "GET /issues";
  assert.equal(meanwhile, null);
  assert.deepEqual([removed.issues[0].title, removed.comments.length, await queued(rowId)], ["B2", 1, true]);
});

test("two long names with the same end are not one database's", async () => {
  const name = "p".repeat(99),
    pageId = await makeDatabase("Long");
  await assert.rejects(map(pageId, [`alpha/${name}`, `beta/${name}`]), /enden gleich/);
});
