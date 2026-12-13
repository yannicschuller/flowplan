import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { hasGitHttpBackend } from "./helpers/git-http-backend";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-git-export-"));
process.env.APP_URL = "https://flowplan.example.test";
const { run, one, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command, bootstrap } = await import("../modules/api/api");
const { htmlState } = await import("../modules/document-model/document-server");
const { exportMarkdown } = await import("../modules/import-export/markdown-export");
const { setMarkdownExport, markdownExportStatus } = await import("../modules/admin/scheduled-markdown-export");
const { runMarkdownExports, exportablePages } = await import("../modules/import-export/scheduled-markdown-export-run");
const { readExportZip } = await import("./helpers/read-export-zip");
const { enterContentLocale } = await import("../modules/platform/content-locale");
// German texts expected: content outside of a request in German, not in the default language.
enterContentLocale("de");

async function person(name: string, admin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, groups: [], isAdmin: admin, disabled: 0, created_at: "" };
}
const admin = await person("Ada", true);
const wid = await createWorkspace(admin.id, "Familie");
const space = (await bootstrap(admin, wid)).spaces[0].id;
const act = async <Input extends { action: string }>(b: Input) => command(admin, { workspaceId: wid, ...b });
const house = createdResult(await act({ action: "page.create", spaceId: space, title: "Haus", kind: "document" })).id;
const write = async (pageId: string, html: string) => await run("UPDATE documents SET html=?,state=? WHERE page_id=?", html, htmlState(html), pageId);
await write(house, "<p>Heizung im Keller.</p>");
await act({ action: "page.snapshot", pageId: house });
await write(house, "<p>Heizung im Keller, Wartung im Herbst.</p>");
await act({ action: "comment.create", pageId: house, body: "Termin vereinbaren" });
const notes = createdResult(await act({ action: "page.create", spaceId: space, title: "Notizen", kind: "database", databaseKind: "documents", parentId: house })).id;
const record = createdResult(await act({ action: "row.create", pageId: notes, cells: { title: "Versicherung" } })).id;

test("the ZIP export can carry comments and earlier versions", async () => {
  const { bytes } = await exportMarkdown(admin, { pageId: house, format: "zip", includeSubpages: true, history: true });
  const files = await readExportZip(bytes);
  const comments = files.get("index.comments.md")?.toString("utf8") || "";
  assert.match(comments, /# Kommentare – Haus/);
  assert.match(comments, /## Ada · .*\n\nTermin vereinbaren/);
  const versions = [...files.keys()].filter((name) => name.startsWith("index.versions/"));
  assert.equal(versions.length, 1);
  assert.match(files.get(versions[0])!.toString("utf8"), /Heizung im Keller\./);
  // Without the option, neither is there.
  const plain = await readExportZip((await exportMarkdown(admin, { pageId: house, format: "zip", includeSubpages: true })).bytes);
  assert.ok(![...plain.keys()].some((name) => /\.comments\.md$|\.versions\//.test(name)));
});

test("the scheduled export writes ZIPs next to the backups and keeps as many", async () => {
  const member = await person("Ben");
  await assert.rejects(async () => await setMarkdownExport(member, [house]), /Administrator/);
  assert.ok((await exportablePages(admin)).some((p) => p.id === house));
  await setMarkdownExport(admin, [house]);
  assert.equal((await markdownExportStatus()).owner, "Ada");
  await run("INSERT INTO instance_settings(key,value) VALUES('backupKeep','2') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  for (const day of [1, 2, 3]) {
    const [result] = await runMarkdownExports(Date.UTC(2026, 9, day, 3));
    assert.equal(result.error, null);
  }
  const folder = join(process.env.FLOWPLAN_DATA_DIR!, "exports");
  const zips = readdirSync(folder).sort();
  assert.equal(zips.length, 2);
  assert.match(zips[1], /^Haus-[0-9a-f]{8}-2026-10-03-03-00\.zip$/);
  assert.equal((await markdownExportStatus()).runs[0].error, null);
});

test("a chosen page that went to the trash drops out of the choice instead of blocking it (#38)", async () => {
  const second = createdResult(await act({ action: "page.create", spaceId: space, title: "Garten" })).id;
  await setMarkdownExport(admin, [house, second]);
  await act({ action: "page.delete", pageId: second });
  // The status still lists it, without a title.
  assert.deepEqual(
    (await markdownExportStatus()).pages.map((p) => [p.id, p.title]),
    [[house, "Haus"], [second, null]],
  );
  // Saving the old choice again works and keeps only the page that exists.
  await setMarkdownExport(admin, [house, second]);
  assert.deepEqual((await markdownExportStatus()).pages.map((p) => p.id), [house]);
  // An empty choice is possible too.
  await setMarkdownExport(admin, [second]);
  assert.deepEqual((await markdownExportStatus()).pages, []);
  await setMarkdownExport(admin, [house]);
});

// A Git server for the test, in a process of its own (needs git's
// http-backend).
const repos = mkdtempSync(join(tmpdir(), "flowplan-git-remote-"));
let port = 0;
if (hasGitHttpBackend) {
  execFileSync("git", ["init", "--bare", "-q", "-b", "main", join(repos, "notes.git")]);
  execFileSync("git", ["config", "--file", join(repos, "notes.git", "config"), "http.receivepack", "true"]);
  const gitServer = spawn(process.execPath, [join(import.meta.dirname, "helpers", "git-http-server.mjs"), repos, "secret-token"]);
  port = await new Promise<number>((done) => gitServer.stdout.once("data", (d: Buffer) => done(Number(String(d).trim()))));
  after(() => gitServer.kill());
}

test("exports are pushed to Git, and changes made there come back", { skip: !hasGitHttpBackend && "git http-backend missing" }, async () => {
  // https only in production; the test server speaks http on localhost.
  process.env.EXPORT_GIT_URL = `http://127.0.0.1:${port}/notes.git`;
  process.env.EXPORT_GIT_TOKEN = "secret-token";
  process.env.EXPORT_GIT_IMPORT = "true";
  process.env.FLOWPLAN_GIT_ALLOW_HTTP = "1";
  await runMarkdownExports(Date.UTC(2026, 9, 4, 3));
  const status = (await markdownExportStatus()).git;
  assert.equal(status.last?.error, null, String(status.last?.error));
  assert.equal(status.last?.pushed, true);
  // A person edits the copy in Git: the record and the page.
  const clone = mkdtempSync(join(tmpdir(), "flowplan-git-clone-"));
  const auth = `http://flowplan:secret-token@127.0.0.1:${port}/notes.git`;
  execFileSync("git", ["clone", "-q", auth, clone]);
  const folder = readdirSync(clone).find((f) => f.startsWith("Haus-"))!;
  assert.ok(existsSync(join(clone, folder, "index.md")));
  const recordDir = join(clone, folder, "records", notes);
  const recordFile = join(recordDir, readdirSync(recordDir).find((f) => f.endsWith(".md") && !f.includes(".versions"))!);
  writeFileSync(recordFile, readFileSync(recordFile, "utf8").replace("# Versicherung", "# Versicherung\n\nPolice Nr. 42"));
  writeFileSync(join(clone, folder, "index.md"), readFileSync(join(clone, folder, "index.md"), "utf8").replace("Wartung im Herbst", "Wartung im Frühjahr"));
  execFileSync("git", ["-C", clone, "-c", "user.name=Ben", "-c", "user.email=ben@example.test", "commit", "-qam", "Notes"]);
  execFileSync("git", ["-C", clone, "push", "-q", "origin", "HEAD:main"]);

  await runMarkdownExports(Date.UTC(2026, 9, 5, 3));
  const second = (await markdownExportStatus()).git.last!;
  assert.equal(second.error, null, String(second.error));
  assert.equal(second.imported, 2);
  assert.match((await one<{ content: string }>("SELECT content FROM rows WHERE id=?", record))!.content, /Police Nr\. 42/);
  assert.match((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", house))!.html, /Wartung im Frühjahr/);
  // The previous text stays as a version.
  assert.ok(await one("SELECT 1 FROM snapshots WHERE page_id=? AND html LIKE '%Wartung im Herbst%'", house));
  // The remote history has both: Flowplan's export and the person's edit.
  execFileSync("git", ["-C", clone, "pull", "-q", "origin", "main"]);
  const log = execFileSync("git", ["-C", clone, "log", "--format=%s"]).toString();
  assert.match(log, /Notes/);
  assert.match(log, /Flowplan export/);
});

test("a repository cannot read server files or reach pages it was not given", { skip: !hasGitHttpBackend && "git http-backend missing" }, async () => {
  const other = createdResult(await act({ action: "page.create", spaceId: space, title: "Nicht exportiert", kind: "document" })).id;
  await write(other, "<p>Bleibt so.</p>");
  const otherDb = createdResult(await act({ action: "page.create", spaceId: space, title: "Andere Datenbank", kind: "database" })).id;
  const before = (await one<{ n: number }>("SELECT count(*) n FROM rows WHERE page_id=?", otherDb))!.n;
  const clone = mkdtempSync(join(tmpdir(), "flowplan-git-attack-"));
  execFileSync("git", ["clone", "-q", `http://flowplan:secret-token@127.0.0.1:${port}/notes.git`, clone]);
  const folder = readdirSync(clone).find((f) => f.startsWith("Haus-"))!;
  // A symlink to a file outside the working copy …
  const secretFile = join(mkdtempSync(join(tmpdir(), "flowplan-secret-")), "secret.txt");
  writeFileSync(secretFile, "TOP-SECRET-ENV");
  execFileSync("rm", [join(clone, folder, "index.md")]);
  execFileSync("ln", ["-s", secretFile, join(clone, folder, "index.md")]);
  // … a page and a database that were never exported, named by id.
  mkdirSync(join(clone, folder, "pages"), { recursive: true });
  writeFileSync(join(clone, folder, "pages", `x-${other}.md`), "# Nicht exportiert\n\nÜBERSCHRIEBEN\n");
  mkdirSync(join(clone, folder, "records", otherDb), { recursive: true });
  writeFileSync(join(clone, folder, "records", otherDb, "neu.md"), "---\ntitle: Eingeschleust\n---\n# Eingeschleust\n");
  execFileSync("git", ["-C", clone, "add", "-A"]);
  execFileSync("git", ["-C", clone, "-c", "user.name=Eve", "-c", "user.email=eve@example.test", "commit", "-qm", "Attack"]);
  execFileSync("git", ["-C", clone, "push", "-q", "origin", "HEAD:main"]);
  await runMarkdownExports(Date.UTC(2026, 9, 6, 3));
  assert.doesNotMatch((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", house))!.html, /TOP-SECRET-ENV/);
  assert.match((await one<{ html: string }>("SELECT html FROM documents WHERE page_id=?", other))!.html, /Bleibt so/);
  assert.equal((await one<{ n: number }>("SELECT count(*) n FROM rows WHERE page_id=?", otherDb))!.n, before);
});
