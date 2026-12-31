// The issue sync's settings (#1184): the suggested status mapping, missing
// properties created from the mapping, and the database a repository is
// already synced with – named only for whoever may open it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Field, Identity } from "../lib/types";
import type { IssueHttpRequest, IssueHttpResponse } from "../lib/issue-sync";
import { completeStatusMap, currentMapping, labelFor, newStatusOptions, suggestedMapping, suggestStatusMap } from "../lib/issue-sync-mapping";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-issue-fields-"));
delete process.env.ISSUE_SYNC_ALLOWED_HOSTS;
const { id, run, one } = await import("../lib/db");
const { command, database, bootstrap } = await import("../lib/api");
const { createWorkspace } = await import("../lib/seed");
const { setIssueSyncTransport, createIssueSyncFields, issueSyncLabels, RepositoryTaken } = await import("../lib/issue-sync");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@test.invalid`);
  return { id: uid, name, email: `${name}@test.invalid`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}

/* ---------- The suggested status mapping ---------- */

const repoLabels = ["bug", "In Progress", "needs review", "wontfix", "duplicate", "enhancement"];

test("statuses named done, closed or cancelled close the issue; the others stay open", () => {
  const field = { id: "s", options: ["Offen", "In Arbeit", "In Review", "Erledigt", "Geschlossen", "Abgebrochen"] };
  const map = suggestStatusMap(field, repoLabels);
  assert.deepEqual(
    map.map((m) => m.state),
    ["open", "open", "open", "closed", "closed", "closed"],
  );
  // The first open and the first closed need no label; the ones in between
  // get the repository's label (its spelling), matched case-insensitively.
  assert.deepEqual(
    map.map((m) => m.label),
    ["", "In Progress", "needs review", "", "", "wontfix"],
  );
  // English names, no labels in the repository: states only.
  assert.deepEqual(
    suggestStatusMap({ id: "s", options: ["To do", "Doing", "Done", "Cancelled"] }).map((m) => [m.state, m.label]),
    [
      ["open", ""],
      ["open", ""],
      ["closed", ""],
      ["closed", ""],
    ],
  );
  assert.equal(labelFor("Bug", repoLabels), "bug");
  assert.equal(labelFor("Später", repoLabels), "");
});

test("the database's own done values decide when it has them", () => {
  const field = { id: "s", options: ["Neu", "Fertig", "Erledigt"] };
  const map = suggestStatusMap(field, [], { field: "s", values: ["Fertig"] });
  assert.deepEqual(
    map.map((m) => m.state),
    ["open", "closed", "open"],
  );
  // The done rule of another property does not count.
  assert.equal(suggestStatusMap(field, [], { field: "other", values: ["Neu"] })[0].state, "open");
});

test("stored entries stay; only statuses without one are suggested", () => {
  const field = { id: "s", options: ["Todo", "Erledigt", "Archiv"] };
  const saved = [{ value: "Erledigt", state: "open" as const, label: "keep" }];
  assert.deepEqual(completeStatusMap(field, saved), [
    { value: "Todo", state: "open", label: "" },
    { value: "Erledigt", state: "open", label: "keep" },
    { value: "Archiv", state: "open", label: "" },
  ]);
});

test("a new status property: open, closed and the repository's status labels", () => {
  const { options, map } = newStatusOptions(repoLabels, { open: "Offen", closed: "Geschlossen" });
  assert.deepEqual(options, ["Offen", "In Progress", "needs review", "Geschlossen", "wontfix", "duplicate"]);
  assert.deepEqual(
    map.map((m) => [m.value, m.state, m.label]),
    [
      ["Offen", "open", ""],
      ["In Progress", "open", "In Progress"],
      ["needs review", "open", "needs review"],
      ["Geschlossen", "closed", ""],
      ["wontfix", "closed", "wontfix"],
      ["duplicate", "closed", "duplicate"],
    ],
  );
  assert.deepEqual(newStatusOptions([], { open: "Open", closed: "Closed" }).options, ["Open", "Closed"]);
});

/* ---------- A mapping not saved yet, after the properties changed ---------- */

const field = (id: string, type: Field["type"]) => ({ id, name: id, type }) as Field;

test("properties added since the page was opened are suggested", () => {
  const before = suggestedMapping([field("title", "text")]);
  assert.deepEqual([before.status, before.labels, before.assignee], [null, "", ""]);
  const now = [field("title", "text"), field("state", "select"), field("tags", "multiselect"), field("who", "person")];
  assert.deepEqual(currentMapping(before, now), suggestedMapping(now));
});

test("a choice made by hand stays, a deleted property or one of another type now does not", () => {
  const fields = [field("title", "text"), field("notes", "text"), field("state", "select"), field("phase", "select"), field("tags", "multiselect"), field("topics", "multiselect"), field("due", "date")];
  const chosen = {
    ...suggestedMapping(fields),
    direction: "pull" as const,
    body: "notes",
    status: { field: "phase", map: [{ value: "Neu", state: "closed" as const, label: "x" }] },
    labels: "topics",
    milestone: "due",
  };
  assert.deepEqual(currentMapping(chosen, fields), chosen);
  // "topics" is deleted, "due" became a text: the other multi-select is
  // suggested, the milestone (never suggested) is not mapped any more.
  const now = fields.filter((f) => f.id !== "topics").map((f) => (f.id === "due" ? field("due", "text") : f));
  assert.deepEqual(currentMapping(chosen, now), { ...chosen, labels: "tags", milestone: "" });
  // The status property deleted as well: the other select.
  assert.deepEqual(currentMapping(chosen, now.filter((f) => f.id !== "phase")).status, { field: "state", map: [] });
});

test("a property used already is not suggested for a second issue field", () => {
  const fields = [field("title", "text"), field("repos", "select")];
  const chosen = { ...suggestedMapping([field("title", "text")]), repository: "repos" };
  const now = currentMapping(chosen, fields);
  assert.equal(now.repository, "repos");
  assert.equal(now.status, null);
});

/* ---------- On the server ---------- */

const requests: IssueHttpRequest[] = [];
const ok = (data: unknown): IssueHttpResponse => ({ status: 200, headers: {}, body: JSON.stringify(data) });
setIssueSyncTransport(async (request) => {
  requests.push(request);
  const path = new URL(request.url).pathname;
  if (path.endsWith("/labels")) return ok(repoLabels.map((name) => ({ name })));
  return { status: 404, headers: {}, body: JSON.stringify({ message: "Not Found" }) };
});

const owner = await user("ada"),
  editor = await user("bo"),
  stranger = await user("cy");
const wid = await createWorkspace(owner.id, "Dev"),
  boot = await bootstrap(owner, wid);
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
const act = async (body: Record<string, unknown>, who: Identity = owner): Promise<any> => await command(who, body);
async function bareDatabase(title: string, workspaceId = wid, spaceId = boot.spaces[0].id, who = owner) {
  const pageId = (await act({ action: "page.create", workspaceId, spaceId, kind: "database", title }, who)).id as string;
  const db = await database(pageId);
  await act({ action: "database.update", pageId, version: db.version, fields: [{ id: "title", name: "Title", type: "text" }], views: db.views }, who);
  return pageId;
}
const connectionId = (await act({ action: "issueSync.connect", workspaceId: wid, provider: "github", repo: "acme/tracker", token: "ghp_test" })).id as string;

test("labels of the repository for the managing person only", async () => {
  const pageId = await bareDatabase("Labels");
  assert.deepEqual((await issueSyncLabels(owner, { pageId, connectionId })).labels, repoLabels);
  assert.ok(requests.some((r) => r.url === "https://api.github.com/repos/acme/tracker/labels?per_page=100"));
  await assert.rejects(issueSyncLabels(editor, { pageId, connectionId }), /Eigentümer/);
});

test("create all missing properties: fitting types, options and the mapping", async () => {
  const pageId = await bareDatabase("Tracker");
  await assert.rejects(createIssueSyncFields(editor, { pageId, connectionId, fields: ["status"] }), /Eigentümer/);
  // Mapped already with the title only: the new properties are mapped at once.
  await act({ action: "issueSync.map", pageId, connectionId, config: { title: "title" } });
  const result = await createIssueSyncFields(owner, {
    pageId,
    connectionId,
    fields: ["body", "status", "labels", "assignee", "milestone", "number", "url"],
    names: { status: "Status", labels: "Labels", assignee: "Zuständig" },
    states: { open: "Offen", closed: "Geschlossen" },
  });
  const fields = (await database(pageId)).fields;
  const byKey = (key: keyof typeof result.fields) => fields.find((f) => f.id === result.fields[key])!;
  assert.equal(byKey("body").type, "text");
  assert.equal(byKey("status").type, "select");
  assert.deepEqual(byKey("status").options, ["Offen", "In Progress", "needs review", "Geschlossen", "wontfix", "duplicate"]);
  assert.equal(byKey("labels").type, "multiselect");
  // The labels that stand for a status are not offered twice.
  assert.deepEqual(byKey("labels").options, ["bug", "enhancement"]);
  assert.equal(byKey("assignee").type, "person");
  assert.equal(byKey("assignee").multiPerson, true);
  assert.equal(byKey("milestone").type, "date");
  assert.equal(byKey("number").type, "number");
  assert.equal(byKey("url").type, "url");
  assert.equal(result.properties.length, 7);
  const config = JSON.parse((await one<{ config: string }>("SELECT config FROM issue_sync_maps WHERE page_id=?", pageId))!.config);
  assert.equal(config.title, "title");
  assert.equal(config.body, result.fields.body);
  assert.equal(config.labels, result.fields.labels);
  assert.equal(config.number, result.fields.number);
  assert.equal(config.status.field, result.fields.status);
  assert.deepEqual(
    config.status.map.map((m: { value: string; state: string }) => `${m.value}:${m.state}`),
    ["Offen:open", "In Progress:open", "needs review:open", "Geschlossen:closed", "wontfix:closed", "duplicate:closed"],
  );
  // A name already taken gets a number.
  const again = await createIssueSyncFields(owner, { pageId, fields: ["number"], names: { number: "Issue-Nummer" } });
  assert.equal(again.properties[0].type, "number");
  assert.equal(byKey("number").name, "Issue-Nummer");
  assert.equal(again.properties[0].name, "Issue-Nummer 2");
});

test("a mapping saved without status entries gets the suggestion", async () => {
  const pageId = await bareDatabase("Suggested");
  const db = await database(pageId);
  await act({
    action: "database.update",
    pageId,
    version: db.version,
    fields: [...db.fields, { id: "st", name: "Status", type: "select", options: ["Offen", "In Arbeit", "Erledigt", "Geschlossen"] }],
    views: db.views,
  });
  const repo = await act({ action: "issueSync.connect", workspaceId: wid, provider: "github", repo: "acme/suggested", token: "ghp_test" });
  await act({ action: "issueSync.map", pageId, connectionId: repo.id, config: { title: "title", status: { field: "st", map: [{ value: "In Arbeit", state: "closed", label: "" }] } } });
  const config = JSON.parse((await one<{ config: string }>("SELECT config FROM issue_sync_maps WHERE page_id=?", pageId))!.config);
  assert.deepEqual(
    config.status.map.map((m: { value: string; state: string }) => `${m.value}:${m.state}`),
    ["Offen:open", "In Arbeit:closed", "Erledigt:closed", "Geschlossen:closed"],
  );
});

test("an already synced repository names its database only to whoever may open it", async () => {
  const first = await bareDatabase("Roadmap");
  const second = await bareDatabase("Second");
  const repo = await act({ action: "issueSync.connect", workspaceId: wid, provider: "github", repo: "acme/roadmap", token: "ghp_test" });
  await act({ action: "issueSync.map", pageId: first, connectionId: repo.id, config: { title: "title" } });
  const visible = await act({ action: "issueSync.map", pageId: second, connectionId: repo.id, config: { title: "title" } }).catch((e) => e);
  assert.ok(visible instanceof RepositoryTaken);
  assert.equal(visible.status, 409);
  assert.deepEqual(visible.extra, { database: { id: first, title: "Roadmap" } });

  // Another workspace's owner, the same repository: the neutral message, nothing else.
  const theirs = await createWorkspace(stranger.id, "Elsewhere");
  const theirBoot = await bootstrap(stranger, theirs);
  const theirDb = await bareDatabase("Mine", theirs, theirBoot.spaces[0].id, stranger);
  const theirRepo = await act({ action: "issueSync.connect", workspaceId: theirs, provider: "github", repo: "acme/roadmap", token: "ghp_other" }, stranger);
  const hidden = await act({ action: "issueSync.map", pageId: theirDb, connectionId: theirRepo.id, config: { title: "title" } }, stranger).catch((e) => e);
  assert.ok(hidden instanceof RepositoryTaken);
  assert.equal(hidden.message, "Dieses Repository ist schon mit einer anderen Datenbank verbunden.");
  assert.deepEqual(hidden.extra, {});
  assert.ok(!JSON.stringify(hidden.extra).includes("Roadmap"));
});
