import { test, after } from "node:test";
import { onPostgres } from "./helpers/backend";
import assert from "node:assert/strict";
import { createdResult } from "./helpers/created-result";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { hasGitHttpBackend } from "./helpers/git-http-backend";
import { randomBytes } from "node:crypto";
import type { Identity } from "../modules/shared/types";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-space-git-"));
process.env.APP_URL = "https://flowplan.example.test";
delete process.env.SPACE_GIT_EXPORT;
delete process.env.SPACE_GIT_ALLOWED_HOSTS;
delete process.env.FLOWPLAN_GIT_ALLOW_HTTP;
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, pageData } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { openSecret } = await import("../modules/platform/secret-box");
const { exportArchive, readZip } = await import("../modules/import-export/archive");
await import("../modules/auth/account-deletion");
const { spaceGitStatus, runSpaceGitExport, runDueSpaceGitExports, spaceGitOverview, safeGitHttp } = await import("../modules/import-export/space-git-export");

async function person(name: string, admin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: admin, disabled: 0, created_at: "" };
}
// Ada owns the workspace (and administers the instance), Ben is an editor
// who owns the space "Projekte".
const ada = await person("Ada", true),
  ben = await person("Ben");
const wid = await createWorkspace(ada.id, "Familie");
await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
const as = (user: Identity) => async <Input extends { action: string }>(b: Input) => await command(user, { workspaceId: wid, ...b });
const projects = createdResult(await as(ben)({ action: "space.create", name: "Projekte" })).id;
const adaPrivate = createdResult(await as(ada)({ action: "space.create", name: "Ada privat", private: true })).id;
const write = async (pageId: string, html: string) => await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
const garden = createdResult(await as(ben)({ action: "page.create", spaceId: projects, title: "Garten", kind: "document" })).id;
await write(garden, "<p>Tomaten pflanzen.</p>");
const shed = createdResult(await as(ben)({ action: "page.create", spaceId: projects, title: "Schuppen", kind: "document" })).id;
await write(shed, "<p>Dach reparieren.</p>");
const diary = createdResult(await as(ada)({ action: "page.create", spaceId: adaPrivate, title: "Tagebuch", kind: "document" })).id;
await write(diary, "<p>NUR-FUER-ADA</p>");
// A database in Ben's space with a private record of Ada: Ben may not read it.
const budget = createdResult(await as(ben)({ action: "page.create", spaceId: projects, title: "Budget", kind: "database" })).id;
const secretRow = createdResult(await as(ada)({ action: "row.create", pageId: budget, cells: { title: "GEHALT-ADA" } })).id;
await as(ada)({ action: "row.access", pageId: budget, rowId: secretRow, access: "private", grants: [] });
await as(ben)({ action: "row.create", pageId: budget, cells: { title: "Saatgut" } });

const copyOf = (spaceId: string) => join(process.env.FLOWPLAN_DATA_DIR!, "git-export", "spaces", spaceId);
const save = async (user: Identity, spaceId: string, b: { url: string; username: string; token?: string; branch?: string; frequency?: string; history?: boolean; subspaces?: boolean }) => await as(user)({ action: "space.gitExport", spaceId, enabled: true, ...b });

test("the Git export of spaces is off unless the administrator turns it on", async () => {
  assert.deepEqual(await spaceGitStatus(ben, projects), { available: false });
  await assert.rejects(
    async () => await save(ben, projects, { url: "https://git.example.org/ben/notes.git", username: "ben", token: "t0ken-value" }),
    /nicht eingeschaltet/,
  );
  assert.equal((await spaceGitOverview()).enabled, false);
  process.env.SPACE_GIT_EXPORT = "true";
  assert.equal((await spaceGitStatus(ben, projects)).available, true);
});

test("only the space owner sets it up – not workspace owners, demo accounts or API tokens", async () => {
  const input = { url: "https://git.example.org/ben/notes.git", username: "ben", token: "t0ken-value" };
  await assert.rejects(async () => await save(ada, projects, input), (e: { status?: number }) => e.status === 403);
  assert.deepEqual(await spaceGitStatus(ada, projects), { available: false });
  await assert.rejects(() => runSpaceGitExport(ada, projects), (e: { status?: number }) => e.status === 403);
  await assert.rejects(async () => await save({ ...ben, demo: true }, projects, input), /Demo/);
  await assert.rejects(() => runSpaceGitExport({ ...ben, demo: true }, projects), /Demo/);
  await assert.rejects(async () => await save({ ...ben, apiScope: "write" }, projects, input), /API-Token/);
  assert.equal(await one("SELECT 1 FROM space_git_exports WHERE space_id=?", projects), undefined);
});

test("only https addresses on allowed servers, never internal ones", async () => {
  const base = { username: "ben", token: "t0ken-value" };
  process.env.SPACE_GIT_ALLOWED_HOSTS = "git.example.org, 127.0.0.1";
  await assert.rejects(async () => await save(ben, projects, { ...base, url: "https://evil.example.com/ben/notes.git" }), /nicht freigegeben/);
  await assert.rejects(async () => await save(ben, projects, { ...base, url: "http://git.example.org/ben/notes.git" }), /https/);
  await assert.rejects(async () => await save(ben, projects, { ...base, url: "https://ben:secret@git.example.org/ben/notes.git" }), /Zugangsdaten/);
  // Allowed by name, refused as an internal address.
  await assert.rejects(async () => await save(ben, projects, { ...base, url: "https://127.0.0.1/ben/notes.git" }), /Interne Adressen/);
  await assert.rejects(async () => await save(ben, projects, { ...base, url: "https://git.example.org/ben/notes.git", branch: "../main" }), /Branch/);
  await save(ben, projects, { ...base, url: "https://git.example.org/ben/notes.git" });
  assert.equal((await spaceGitStatus(ben, projects)).configured, true);
  await as(ben)({ action: "space.gitExport", spaceId: projects, enabled: false });
});

test("a host name that resolves to an internal address is refused when the export runs", async () => {
  process.env.SPACE_GIT_ALLOWED_HOSTS = "localhost";
  await save(ben, projects, { url: "https://localhost:9/ben/notes.git", username: "ben", token: "t0ken-value" });
  const status = await runSpaceGitExport(ben, projects);
  assert.match(String(status.available && status.last?.error), /Interne Adressen/);
  // The transport asks no other server than the configured one.
  const client = safeGitHttp("https://git.example.org/ben/notes.git", false);
  await assert.rejects(() => client.request({ url: "https://other.example.org/x.git/info/refs" }), /eingetragene Git-Server/);
  await assert.rejects(() => safeGitHttp("https://10.0.0.1/x.git", false).request({ url: "https://10.0.0.1/x.git/info/refs" }), /Interne Adressen/);
  await as(ben)({ action: "space.gitExport", spaceId: projects, enabled: false });
  delete process.env.SPACE_GIT_ALLOWED_HOSTS;
});

test("internal addresses only for servers the administrator listed, with SPACE_GIT_ALLOW_PRIVATE", async () => {
  const base = { username: "ben", token: "t0ken-value" };
  // Same host behind a gateway: listed by name and opted in.
  process.env.SPACE_GIT_ALLOWED_HOSTS = "localhost";
  process.env.SPACE_GIT_ALLOW_PRIVATE = "true";
  await save(ben, projects, { ...base, url: "https://localhost:9/ben/notes.git" });
  const status = await runSpaceGitExport(ben, projects);
  // Port 9 has no server: the run gets as far as connecting, the address is not refused.
  assert.doesNotMatch(String(status.available && status.last?.error), /Interne Adressen/);
  await as(ben)({ action: "space.gitExport", spaceId: projects, enabled: false });
  // Not listed: still refused, also with the opt-in.
  process.env.SPACE_GIT_ALLOWED_HOSTS = "git.example.org";
  await assert.rejects(() => safeGitHttp("https://10.0.0.1/x.git").request({ url: "https://10.0.0.1/x.git/info/refs" }), /Interne Adressen/);
  // Without a list the opt-in does nothing.
  delete process.env.SPACE_GIT_ALLOWED_HOSTS;
  await assert.rejects(() => safeGitHttp("https://127.0.0.1/x.git").request({ url: "https://127.0.0.1/x.git/info/refs" }), /Interne Adressen/);
  assert.equal((await spaceGitOverview()).allowPrivate, false);
  // Listed but without the opt-in: refused as before.
  process.env.SPACE_GIT_ALLOWED_HOSTS = "127.0.0.1";
  delete process.env.SPACE_GIT_ALLOW_PRIVATE;
  await assert.rejects(async () => await save(ben, projects, { ...base, url: "https://127.0.0.1/ben/notes.git" }), /Interne Adressen/);
  process.env.SPACE_GIT_ALLOW_PRIVATE = "true";
  await save(ben, projects, { ...base, url: "https://127.0.0.1/ben/notes.git" });
  assert.equal((await spaceGitOverview()).allowPrivate, true);
  await as(ben)({ action: "space.gitExport", spaceId: projects, enabled: false });
  delete process.env.SPACE_GIT_ALLOW_PRIVATE;
  delete process.env.SPACE_GIT_ALLOWED_HOSTS;
});

test("the token is stored sealed for this space and never shown again", async () => {
  await save(ben, projects, { url: "https://git.example.org/ben/notes.git", username: "ben", token: "PLAIN-TOKEN-123" });
  const status = await spaceGitStatus(ben, projects);
  assert.ok(status.available && status.tokenSet);
  assert.doesNotMatch(JSON.stringify(status), /PLAIN-TOKEN-123/);
  const stored = (await one<{ token: string }>("SELECT token FROM space_git_exports WHERE space_id=?", projects))!.token;
  assert.match(stored, /^fps1:/);
  assert.equal(openSecret(stored, `space-git:${projects}`), "PLAIN-TOKEN-123");
  assert.throws(() => openSecret(stored, `space-git:${adaPrivate}`));
  // Saving without a token keeps it; a new address needs it again.
  await save(ben, projects, { url: "https://git.example.org/ben/notes.git", username: "ben", frequency: "weekly" });
  assert.equal((await one<{ token: string }>("SELECT token FROM space_git_exports WHERE space_id=?", projects))!.token, stored);
  await assert.rejects(async () => await save(ben, projects, { url: "https://git.example.org/ben/other.git", username: "ben" }), /Zugangstoken neu/);
  // Not in the workspace archive.
  const archive = await readZip(await exportArchive(ada, wid));
  for (const [name, data] of archive) assert.doesNotMatch(data.toString("utf8"), /PLAIN-TOKEN-123|fps1:/, name);
  await as(ben)({ action: "space.gitExport", spaceId: projects, enabled: false });
});

// A Git server for the test, in a process of its own (needs git's
// http-backend).
const repos = mkdtempSync(join(tmpdir(), "flowplan-space-git-remote-"));
let port = 0;
if (hasGitHttpBackend) {
  execFileSync("git", ["init", "--bare", "-q", "-b", "main", join(repos, "space.git")]);
  execFileSync("git", ["config", "--file", join(repos, "space.git", "config"), "http.receivepack", "true"]);
  const gitServer = spawn(process.execPath, [join(import.meta.dirname, "helpers", "git-http-server.mjs"), repos, "secret-token"]);
  port = await new Promise<number>((done) => gitServer.stdout.once("data", (d: Buffer) => done(Number(String(d).trim()))));
  after(() => gitServer.kill());
}
const clone = () => {
  const dir = mkdtempSync(join(tmpdir(), "flowplan-space-git-clone-"));
  execFileSync("git", ["clone", "-q", `http://flowplan:secret-token@127.0.0.1:${port}/space.git`, dir]);
  return dir;
};
const local = () => {
  // https only in production; the test server speaks http on localhost.
  process.env.FLOWPLAN_GIT_ALLOW_HTTP = "1";
  process.env.SPACE_GIT_ALLOWED_HOSTS = "127.0.0.1";
};

test("one commit per run, only when something changed, with what the owner may read", { skip: !hasGitHttpBackend && "git http-backend missing" }, async () => {
  local();
  await save(ben, projects, { url: `http://127.0.0.1:${port}/space.git`, username: "flowplan", token: "secret-token", history: true });
  const first = await runSpaceGitExport(ben, projects);
  assert.ok(first.available);
  assert.equal(first.last?.error, null, String(first.last?.error));
  assert.equal(first.last?.pushed, true);
  assert.ok(first.last!.files > 0);
  // Ben cannot read Ada's private record, so it is not exported either.
  const budgetData = await pageData(ben, budget);
  if (!("rows" in budgetData)) throw new Error("Expected budget rows");
  assert.ok(!budgetData.rows.some((r) => r.id === secretRow));
  let dir = clone();
  const gardenDir = `Garten-${garden.slice(0, 8)}`,
    shedDir = `Schuppen-${shed.slice(0, 8)}`;
  assert.match(readFileSync(join(dir, gardenDir, "index.md"), "utf8"), /Tomaten pflanzen/);
  assert.ok(existsSync(join(dir, "index.md")));
  // git grep exits with 1 when nothing matches.
  assert.throws(() => execFileSync("git", ["-C", dir, "grep", "-q", "-e", "GEHALT-ADA", "-e", "NUR-FUER-ADA"]));
  assert.match(execFileSync("git", ["-C", dir, "grep", "-l", "Saatgut"], { encoding: "utf8" }), /Budget/);

  // Nothing changed: no commit.
  const second = await runSpaceGitExport(ben, projects);
  assert.ok(second.available);
  assert.equal(second.last?.error, null, String(second.last?.error));
  assert.equal(second.last?.pushed, false);
  assert.equal(second.last?.files, 0);
  assert.equal(second.last?.commit, first.last?.commit);

  // A change and a page in the trash: one commit, the deletion included.
  await write(garden, "<p>Tomaten und Bohnen pflanzen.</p>");
  await as(ben)({ action: "page.delete", pageId: shed });
  const third = await runSpaceGitExport(ben, projects);
  assert.ok(third.available);
  assert.equal(third.last?.error, null, String(third.last?.error));
  assert.equal(third.last?.pushed, true);
  dir = clone();
  assert.match(readFileSync(join(dir, gardenDir, "index.md"), "utf8"), /Bohnen/);
  assert.ok(!existsSync(join(dir, shedDir)));
  const log = execFileSync("git", ["-C", dir, "log", "--format=%s"], { encoding: "utf8" }).trim().split("\n");
  assert.equal(log.length, 2);
  assert.match(log[0], /^K-Note export/);
  // The remote URL in the working copy carries no token.
  assert.doesNotMatch(readFileSync(join(copyOf(projects), ".git", "config"), "utf8"), /secret-token/);
});

test("files of the repository that are not part of the export stay", { skip: !hasGitHttpBackend && "git http-backend missing" }, async () => {
  local();
  const dir = clone();
  writeFileSync(join(dir, "LICENSE"), "CC0\n");
  execFileSync("git", ["-C", dir, "add", "LICENSE"]);
  execFileSync("git", ["-C", dir, "-c", "user.name=Ben", "-c", "user.email=ben@example.test", "commit", "-qm", "License"]);
  execFileSync("git", ["-C", dir, "push", "-q", "origin", "HEAD:main"]);
  const status = await runSpaceGitExport(ben, projects);
  assert.ok(status.available);
  assert.equal(status.last?.error, null, String(status.last?.error));
  assert.equal(status.last?.pushed, false);
  assert.ok(existsSync(join(clone(), "LICENSE")));
});

test("an attachment above 10 MB is synced, not refused like a foreign import", { skip: !hasGitHttpBackend && "git http-backend missing" }, async () => {
  process.env.SPACE_GIT_EXPORT = "true";
  local();
  execFileSync("git", ["init", "--bare", "-q", "-b", "main", join(repos, "big.git")]);
  execFileSync("git", ["config", "--file", join(repos, "big.git", "config"), "http.receivepack", "true"]);
  const archive = createdResult(await as(ben)({ action: "space.create", name: "Scans" })).id;
  const page = createdResult(await as(ben)({ action: "page.create", spaceId: archive, title: "Handbuch", kind: "document" })).id;
  const fid = id(),
    size = 11 * 1024 * 1024;
  mkdirSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads"), { recursive: true });
  writeFileSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads", fid), randomBytes(size));
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, page, "scan.pdf", "application/pdf", size, ben.id);
  await write(page, `<p>Siehe <a href="/api/files/${fid}">scan.pdf</a></p>`);
  await save(ben, archive, { url: `http://127.0.0.1:${port}/big.git`, username: "flowplan", token: "secret-token" });
  try {
    const status = await runSpaceGitExport(ben, archive);
    assert.equal(status.last?.error, null, String(status.last?.error));
    assert.equal(status.last?.pushed, true);
    // "<mode> blob <hash> <size>\t<path>" of every file pushed.
    const tree = execFileSync("git", ["-C", join(repos, "big.git"), "ls-tree", "-r", "-l", "main"], { encoding: "utf8" });
    assert.match(tree, new RegExp(`\\s${size}\\t[^\\n]*scan\\.pdf$`, "m"));
  } finally {
    await as(ben)({ action: "space.gitExport", spaceId: archive, enabled: false });
    rmSync(join(repos, "big.git"), { recursive: true, force: true });
    rmSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads", fid), { force: true });
  }
});

test("a repository saved while a run was in progress starts from a fresh copy", { skip: !hasGitHttpBackend && "git http-backend missing" }, async () => {
  local();
  execFileSync("git", ["init", "--bare", "-q", "-b", "main", join(repos, "other.git")]);
  execFileSync("git", ["config", "--file", join(repos, "other.git", "config"), "http.receivepack", "true"]);
  // As left behind by a run: the copy of space.git with a file that is no
  // part of the export, kept while the settings already name other.git.
  const stale = mkdtempSync(join(tmpdir(), "flowplan-space-git-stale-"));
  cpSync(copyOf(projects), stale, { recursive: true });
  await save(ben, projects, { url: `http://127.0.0.1:${port}/other.git`, username: "flowplan", token: "secret-token" });
  assert.ok(!existsSync(copyOf(projects)), "a new address removes the copy when nothing runs");
  cpSync(stale, copyOf(projects), { recursive: true });
  writeFileSync(join(copyOf(projects), "leftover.txt"), "from the old repository\n");
  const status = await runSpaceGitExport(ben, projects);
  assert.ok(status.available);
  assert.equal(status.last?.error, null, String(status.last?.error));
  assert.equal(status.last?.pushed, true);
  const dir = mkdtempSync(join(tmpdir(), "flowplan-space-git-clone-"));
  execFileSync("git", ["clone", "-q", `http://flowplan:secret-token@127.0.0.1:${port}/other.git`, dir]);
  assert.ok(!existsSync(join(dir, "leftover.txt")), "leftovers of the old copy are not pushed");
  assert.ok(!existsSync(join(dir, "LICENSE")), "nor files of the old repository");
  assert.ok(existsSync(join(dir, `Garten-${garden.slice(0, 8)}`, "index.md")));
  assert.match(readFileSync(join(copyOf(projects), ".git", "config"), "utf8"), /other\.git/);
  // Back to the first repository for the tests that follow.
  await save(ben, projects, { url: `http://127.0.0.1:${port}/space.git`, username: "flowplan", token: "secret-token" });
  const back = await runSpaceGitExport(ben, projects);
  assert.ok(back.available && back.last?.error === null, String(back.available && back.last?.error));
});

test("sub-spaces: on for a new export, off for one from before until its owner turns it on (#1708)", async () => {
  const input = { url: "https://git.example.org/x/notes.git", username: "ben" };
  process.env.SPACE_GIT_ALLOWED_HOSTS = "git.example.org";
  const space = createdResult(await as(ben)({ action: "space.create", name: "Betrieb" })).id;
  const switched = async () => {
    const status = await spaceGitStatus(ben, space);
    return status.available && status.subspaces;
  };
  assert.equal(await switched(), true, "offered as on before it is set up");
  await save(ben, space, { ...input, token: "t0ken-value" });
  assert.equal(await switched(), true);
  await save(ben, space, { ...input, subspaces: false });
  assert.equal(await switched(), false);
  await as(ben)({ action: "space.gitExport", spaceId: space, enabled: false });
  // A row as an older version wrote it: the column's default.
  await run("INSERT INTO space_git_exports(space_id,user_id,url,branch,username,token,frequency,history,created_at,updated_at) VALUES(?,?,?,'main','ben','sealed','daily',0,1,1)", space, ben.id, input.url);
  assert.equal(await switched(), false);
  // Saving from a page that does not know the switch leaves it off.
  await save(ben, space, { ...input, frequency: "weekly" });
  assert.equal(await switched(), false);
  await save(ben, space, { ...input, subspaces: true });
  assert.equal(await switched(), true);
  await as(ben)({ action: "space.gitExport", spaceId: space, enabled: false });
  await as(ben)({ action: "space.delete", spaceId: space, version: (await one<{ version: number }>("SELECT version FROM spaces WHERE id=?", space))!.version, confirmName: "Betrieb" });
});

test("the migration leaves exports that are already set up without sub-spaces (#1708)", async () => {
  const { DatabaseSync } = await import("node:sqlite");
  const { migrateSpaceGitSubspaces } = await import("../modules/platform/db");
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE space_git_exports(space_id TEXT PRIMARY KEY); INSERT INTO space_git_exports VALUES('old')");
  migrateSpaceGitSubspaces(db);
  migrateSpaceGitSubspaces(db);
  const old: { subspaces?: number } | undefined = db.prepare("SELECT subspaces FROM space_git_exports WHERE space_id='old'").get();
  assert.equal(old?.subspaces, 0);
  db.close();
});

test("sub-spaces reach the repository only with the switch, and leave it with it (#1708)", { skip: !hasGitHttpBackend && "git http-backend missing" }, async () => {
  local();
  execFileSync("git", ["init", "--bare", "-q", "-b", "main", join(repos, "subs.git")]);
  execFileSync("git", ["config", "--file", join(repos, "subs.git", "config"), "http.receivepack", "true"]);
  const space = createdResult(await as(ben)({ action: "space.create", name: "Technik" })).id;
  const child = createdResult(await as(ben)({ action: "space.create", name: "Netz", parentId: space })).id;
  // One of Ada's inside it: Ben, who owns the export, may not read it.
  const hidden = createdResult(await as(ada)({ action: "space.create", name: "ADA-INTERN", parentId: space, private: true })).id;
  await as(ada)({ action: "page.create", spaceId: hidden, title: "ADA-SEITE", kind: "document" });
  await as(ben)({ action: "page.create", spaceId: space, title: "Start", kind: "document" });
  await as(ben)({ action: "page.create", spaceId: child, title: "Router", kind: "document" });
  const pushed = async (subspaces: boolean) => {
    await save(ben, space, { url: `http://127.0.0.1:${port}/subs.git`, username: "flowplan", token: "secret-token", subspaces });
    const status = await runSpaceGitExport(ben, space);
    assert.equal(status.available && status.last?.error, null);
    return execFileSync("git", ["-C", join(repos, "subs.git"), "ls-tree", "-r", "--name-only", "main"], { encoding: "utf8" });
  };
  try {
    assert.doesNotMatch(await pushed(false), /Netz|Router|ADA/);
    const all = await pushed(true);
    assert.match(all, new RegExp(`^Netz-${child.slice(0, 8)}/Router-[0-9a-f]{8}/index\\.md$`, "m"));
    assert.doesNotMatch(all, /ADA/);
    assert.doesNotMatch(await pushed(false), /Netz|Router/);
  } finally {
    await as(ben)({ action: "space.gitExport", spaceId: space, enabled: false });
    rmSync(join(repos, "subs.git"), { recursive: true, force: true });
  }
});

test("the scheduler runs spaces whose interval has passed", { skip: !hasGitHttpBackend && "git http-backend missing" }, async () => {
  local();
  const last = (await one<{ last_run: string }>("SELECT last_run FROM space_git_exports WHERE space_id=?", projects))!;
  const { at }: { at: number } = JSON.parse(last.last_run);
  assert.deepEqual(await runDueSpaceGitExports(at + 3600_000), []);
  const [result] = await runDueSpaceGitExports(at + 86400_000);
  assert.equal(result.error, null);
  // Weekly: a day later is too early.
  await save(ben, projects, { url: `http://127.0.0.1:${port}/space.git`, username: "flowplan", frequency: "weekly" });
  assert.deepEqual(await runDueSpaceGitExports(at + 2 * 86400_000), []);
  const overview = await spaceGitOverview();
  assert.equal(overview.spaces, 1);
  assert.doesNotMatch(JSON.stringify(overview), /127\.0\.0\.1:\d+|space\.git|Garten/);
});

// A configured export with a working copy, as after a run.
async function configured(owner: Identity, spaceId: string) {
  process.env.SPACE_GIT_ALLOWED_HOSTS = "git.example.org";
  await save(owner, spaceId, { url: "https://git.example.org/x/notes.git", username: "flowplan", token: "t0ken-value" });
  mkdirSync(join(copyOf(spaceId), ".git"), { recursive: true });
  writeFileSync(join(copyOf(spaceId), "index.md"), "# Copy\n");
}
const gone = async (spaceId: string) => {
  assert.equal(await one("SELECT 1 FROM space_git_exports WHERE space_id=?", spaceId), undefined);
  assert.ok(!existsSync(copyOf(spaceId)), "working copy removed");
};

test("turning it off removes the token and the working copy", async () => {
  if (!hasGitHttpBackend) await configured(ben, projects);
  assert.ok(existsSync(copyOf(projects)));
  await as(ben)({ action: "space.gitExport", spaceId: projects, enabled: false });
  await gone(projects);
  assert.equal(readdirSync(join(process.env.FLOWPLAN_DATA_DIR!, "git-export", "spaces")).length, 0);
});

test("a new owner, the trash, leaving, becoming a guest or deleting the account end it", async () => {
  // Leaving the workspace hands the space to another owner.
  await configured(ben, projects);
  await as(ben)({ action: "workspace.leave", confirmName: "Familie", transferTo: ada.id });
  await gone(projects);
  assert.equal((await one<{ owner_id: string }>("SELECT owner_id FROM spaces WHERE id=?", projects))!.owner_id, ada.id);
  await run("INSERT INTO members VALUES(?,?,?)", wid, ben.id, "editor");
  await run("UPDATE spaces SET owner_id=? WHERE id=?", ben.id, projects);
  // The space in the trash.
  await configured(ben, projects);
  await as(ben)({ action: "space.delete", spaceId: projects, version: (await one<{ version: number }>("SELECT version FROM spaces WHERE id=?", projects))!.version, confirmName: "Projekte" });
  await gone(projects);
  await as(ben)({ action: "space.restore", spaceId: projects, version: (await one<{ version: number }>("SELECT version FROM spaces WHERE id=?", projects))!.version });
  // Removed from the workspace (their spaces go to the owner acting).
  await configured(ben, projects);
  await as(ada)({ action: "member.role", userId: ben.id, role: "remove" });
  await gone(projects);
  assert.equal((await one<{ owner_id: string }>("SELECT owner_id FROM spaces WHERE id=?", projects))!.owner_id, ada.id);
  // Made a guest.
  const cleo = await person("Cleo");
  await run("INSERT INTO members VALUES(?,?,?)", wid, cleo.id, "editor");
  const cleoSpace = createdResult(await as(cleo)({ action: "space.create", name: "Cleo" })).id;
  await configured(cleo, cleoSpace);
  await as(ada)({ action: "member.guest", userId: cleo.id, guest: true });
  await gone(cleoSpace);
  // The account deleted.
  const dan = await person("Dan");
  await run("INSERT INTO members VALUES(?,?,?)", wid, dan.id, "editor");
  const danSpace = createdResult(await as(dan)({ action: "space.create", name: "Dan" })).id;
  await configured(dan, danSpace);
  await run("UPDATE users SET disabled=1 WHERE id=?", dan.id);
  await command(ada, { action: "admin.deleteUser", userId: dan.id });
  await gone(danSpace);
});

test("a deactivated owner pauses the export instead of ending it", async () => {
  const fay = await person("Fay");
  await run("INSERT INTO members VALUES(?,?,?)", wid, fay.id, "editor");
  const faySpace = createdResult(await as(fay)({ action: "space.create", name: "Fay" })).id;
  await configured(fay, faySpace);
  await run("UPDATE users SET disabled=1 WHERE id=?", fay.id);
  assert.deepEqual(await runDueSpaceGitExports(), []);
  // Settings, sealed token and working copy stay; the status says why.
  const row = await one<{ token: string; last_run: string }>("SELECT token,last_run FROM space_git_exports WHERE space_id=?", faySpace);
  assert.ok(row?.token);
  assert.ok(existsSync(copyOf(faySpace)), "working copy kept");
  const last: { error: string; pushed: boolean } = JSON.parse(row!.last_run);
  assert.match(last.error, /deaktiviert/);
  assert.equal(last.pushed, false);
  assert.ok((await spaceGitOverview()).failing.some((f) => f.owner === "Fay" && /deaktiviert/.test(f.error)));
  // Enabled again: the export is still set up for the owner.
  await run("UPDATE users SET disabled=0 WHERE id=?", fay.id);
  const status = await spaceGitStatus(fay, faySpace);
  assert.equal(status.available && status.configured, true);
  await as(fay)({ action: "space.gitExport", spaceId: faySpace, enabled: false });
  await gone(faySpace);
});

test("an export whose owner lost the space ends at the next run", async () => {
  const eve = await person("Eve");
  await run("INSERT INTO members VALUES(?,?,?)", wid, eve.id, "editor");
  const eveSpace = createdResult(await as(eve)({ action: "space.create", name: "Eve" })).id;
  await configured(eve, eveSpace);
  // Changed behind Flowplan's back, without the trigger's column.
  if (onPostgres) await run("ALTER TABLE spaces DISABLE TRIGGER space_git_owner");
  else await run("DROP TRIGGER space_git_owner"); // sqlite-only
  try {
    await run("UPDATE spaces SET owner_id=? WHERE id=?", ada.id, eveSpace);
  } finally {
    if (onPostgres) await run("ALTER TABLE spaces ENABLE TRIGGER space_git_owner");
    else
      await run(
        // sqlite-only
        "CREATE TRIGGER space_git_owner AFTER UPDATE OF owner_id ON spaces WHEN OLD.owner_id IS NOT NEW.owner_id BEGIN DELETE FROM space_git_exports WHERE space_id=NEW.id; END",
      );
  }
  assert.ok(await one("SELECT 1 FROM space_git_exports WHERE space_id=?", eveSpace));
  await runDueSpaceGitExports();
  await gone(eveSpace);
});
