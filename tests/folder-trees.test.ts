// Whole folders on their way in (#1660, modules/folders/folder-tree.ts): paths cleaned
// and refused, subfolders used again instead of doubled, rights and locks,
// limits, what is there already when the same tree comes again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TreeCheck, CreatedFolder } from "../modules/folders/folder-tree";
import type { Identity } from "../modules/shared/types";

const dir = mkdtempSync(join(tmpdir(), "flowplan-folder-trees-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.APP_URL = "https://flowplan.example.test";
const { all, one, run, id, migrateSourceHash } = await import("../modules/platform/db");
const { command, bootstrap } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { acceptUpload } = await import("../modules/databases/upload-request");
const { setWorkspaceModules } = await import("../modules/feature-modules/workspace-modules");
const { sessionUnlockKey } = await import("../modules/auth/auth");
const { cleanFolderName, isSystemFile, isSystemFolder, treePath, TREE_LIMITS } = await import("../modules/folders/folder-paths");

async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}-${uid}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin: false, unlockKey: sessionUnlockKey(uid) } as Identity;
}
const owner = await user("Owner"),
  editor = await user("Editor"),
  viewer = await user("Viewer"),
  stranger = await user("Stranger");
const wid = await createWorkspace(owner.id, "Trees");
await run("INSERT INTO members VALUES(?,?,?)", wid, editor.id, "editor");
await run("INSERT INTO members VALUES(?,?,?)", wid, viewer.id, "viewer");
const team = (await bootstrap(owner, wid)).spaces[0].id;
const page = async (title: string, parentId?: string, kind = "folder", as = owner) =>
  ((await command(as, { action: "page.create", workspaceId: wid, spaceId: team, title, kind, parentId })) as { id: string }).id;
const create = async (paths: string[], parentId: string | null, as: Identity = owner, spaceId = team) =>
  ((await command(as, { action: "folder.createTree", spaceId, parentId, paths })) as { folders: CreatedFolder[] }).folders;
const check = async (input: { paths?: string[]; files?: { path: string; name: string }[] }, parentId: string | null, as: Identity = owner, spaceId = team) =>
  (await command(as, { action: "folder.checkTree", spaceId, parentId, ...input })) as TreeCheck;
const below = async (parentId: string | null) =>
  (await all<{ title: string }>(`SELECT title FROM pages WHERE ${parentId ? "parent_id=?" : "parent_id IS NULL AND space_id=? AND kind='folder'"} AND deleted_at IS NULL ORDER BY position`, parentId ?? team)).map((p) => p.title);

const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
const uploadFields = (map: Record<string, string>) => ({ get: (k: string) => map[k], has: (k: string) => k in map });
const upload = async (pageId: string, name: string, content: Buffer | string, type = "text/plain", extra: Record<string, string> = {}, as = owner) => {
  const path = join(uploads, `incoming-${randomUUID()}`);
  const bytes = Buffer.from(content);
  writeFileSync(path, bytes);
  return (await acceptUpload(as, uploadFields({ pageId, ...extra }), { name, type, path, size: bytes.length, head: bytes.subarray(0, 64) })) as { id: string; name: string };
};
const sha = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

test("schema 220: existing files have no source hash, running it twice changes nothing", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE files(id TEXT PRIMARY KEY,sha256 TEXT); INSERT INTO files(id) VALUES('a')");
  migrateSourceHash(db);
  migrateSourceHash(db);
  assert.equal((db.prepare("SELECT source_sha256 FROM files").get() as { source_sha256: null }).source_sha256, null);
});

test("names and paths: cleaned like titles, nothing leads out of the target", () => {
  assert.equal(cleanFolderName("  Fotos \n 2026\u202e\u0000 "), "Fotos 2026");
  assert.equal(cleanFolderName("a\\b"), "ab");
  for (const none of ["", "  ", ".", "..", "\u0000", " .. "]) assert.equal(cleanFolderName(none), null, JSON.stringify(none));
  assert.equal(cleanFolderName("x".repeat(500))!.length, 200);
  assert.equal(cleanFolderName(`${"x".repeat(199)}😀`), "x".repeat(199));
  // Decomposed (macOS) and composed are the same name.
  assert.deepEqual(treePath("Bu\u0308ro/2026"), { names: ["Büro", "2026"] });
  const refused: [string, string][] = [["/etc", "absolute"], ["C:\\x", "absolute"], ["c:/x", "absolute"], ["\\\\server\\x", "absolute"], ["a/../b", "traversal"], ["..", "traversal"], ["a/./b", "traversal"], ["a//b", "empty"], ["a/", "empty"], ["a/ /b", "empty"], [Array(21).fill("a").join("/"), "deep"]];
  for (const [path, problem] of refused) assert.deepEqual(treePath(path), { problem }, path);
  assert.ok("names" in treePath(Array(20).fill("a").join("/")));
  for (const name of [".DS_Store", "Thumbs.db", "desktop.ini", "._photo.jpg", "Icon\r"]) assert.ok(isSystemFile(name), name);
  for (const name of [".gitignore", "~$brief.docx", "Thumbs.dbx", "Icon"]) assert.ok(!isSystemFile(name), name);
  assert.ok(isSystemFolder("__MACOSX") && isSystemFolder("$RECYCLE.BIN") && !isSystemFolder(".git"));
});

test("the structure is made once: subfolders are used again, in any case and spelling", async () => {
  const target = await page("Ablage");
  const existing = await page("Fotos", target);
  const first = await create(["fotos/2026/Juli", "fotos/2025", "Briefe"], target);
  assert.deepEqual(first.map((f) => [f.path, f.created]).sort(), [["Briefe", true], ["fotos/2025", true], ["fotos/2026/Juli", true]]);
  assert.deepEqual((await below(target)).sort(), ["Briefe", "Fotos"]);
  assert.deepEqual(await below(existing), ["2025", "2026"]);
  const again = await create(["Fotos/2026/Juli", "FOTOS/2025", "Briefe", "Briefe/Neu"], target);
  assert.deepEqual(again.map((f) => f.created).sort(), [false, false, false, true]);
  assert.equal(again.find((f) => f.path.endsWith("Juli"))!.id, first.find((f) => f.path.endsWith("Juli"))!.id);
  // Two at once make it once.
  const both = await Promise.all([create(["Neu/A"], target), create(["neu/a"], target, editor)]);
  assert.equal(both[0][0].id, both[1][0].id);
  // A normal folder page: kind, space, creator, followed by them.
  const row = await one<{ kind: string; space_id: string; created_by: string }>("SELECT kind,space_id,created_by FROM pages WHERE id=?", again.find((f) => f.created)!.id);
  assert.deepEqual({ ...row }, { kind: "folder", space_id: team, created_by: owner.id });
  // Onto a space, and below a document.
  const top = await create(["Projekt/Pläne"], null);
  assert.ok((await below(null)).includes("Projekt"));
  assert.equal((await create(["projekt/pläne"], null))[0].id, top[0].id);
  const doc = await page("Text", undefined, "document");
  await create(["Anlagen"], doc);
  assert.deepEqual(await below(doc), ["Anlagen"]);
});

test("a folder in the trash is not used; a page of another kind is no folder", async () => {
  const target = await page("Sorten");
  const gone = await page("Alt", target);
  await command(owner, { action: "page.delete", pageId: gone });
  const doc = await page("Text", target, "document");
  const made = await create(["Alt", "Text"], target);
  assert.ok(made.every((f) => f.created && f.id !== gone && f.id !== doc));
});

test("refused paths create nothing", async () => {
  const target = await page("Sauber");
  for (const path of ["../x", "/x", "a/../../x", "a//b", "a/..", Array(TREE_LIMITS.depth + 1).fill("t").join("/")])
    await assert.rejects(create(["gut", path], target), /innerhalb des Ziels|keinen Namen|ineinander/, path);
  await assert.rejects(create(Array.from({ length: TREE_LIMITS.foldersPerCall + 1 }, (_, i) => `f${i}`), target));
  // Few paths, many folders.
  await assert.rejects(create(Array.from({ length: 101 }, (_, i) => [`w${i}`, ...Array(19).fill("t")].join("/")), target), /Höchstens 2\.000 Ordner/);
  assert.deepEqual(await below(target), []);
});

test("rights: readers and strangers make nothing, locked folders take nothing", async () => {
  const target = await page("Rechte");
  await assert.rejects(create(["x"], target, viewer), /Berechtigung/);
  await assert.rejects(check({ paths: ["x"] }, target, viewer), /Berechtigung/);
  await assert.rejects(create(["x"], target, stranger));
  await assert.rejects(create(["x"], null, stranger));
  const locked = await page("Zu", target);
  await run("UPDATE pages SET locked=1 WHERE id=?", locked);
  await assert.rejects(create(["Neu"], locked), /schreibgeschützt/);
  assert.deepEqual((await check({ paths: ["zu", "zu/unten", "offen"] }, target)).folders, [{ path: "zu", id: locked, blocked: true }]);
  await assert.rejects(create(["Zu/Unten"], target), /„Zu“ kannst du nicht ändern/);
  assert.deepEqual(await below(target), ["Zu"]);
  // The module switched off, an encrypted space.
  await setWorkspaceModules(owner, { workspaceId: wid, turnOff: ["folders"] });
  await assert.rejects(create(["x"], target), /ausgeschaltet/);
  await setWorkspaceModules(owner, { workspaceId: wid, turnOn: ["folders"] });
  const secret = ((await command(owner, { action: "space.create", workspaceId: wid, name: "E2EE" })) as { id: string }).id;
  await run("UPDATE spaces SET encrypted=1 WHERE id=?", secret);
  await assert.rejects(create(["x"], null, owner, secret), /verschlüsselte Seiten nicht verfügbar/);
  await assert.rejects(check({ paths: ["x"] }, null, owner, secret), /verschlüsselte Seiten nicht verfügbar/);
  // A place of another space than the one named.
  const space = ((await command(owner, { action: "space.create", workspaceId: wid, name: "Zwei" })) as { id: string }).id;
  await assert.rejects(create(["x"], target, owner, space));
});

test("a folder behind a protection that is not open is neither used nor told", async () => {
  await command(owner, { action: "protection.set", spaceId: team, password: "lang genug 123" });
  const target = await page("Schutz");
  const secret = await page("Geheim", target);
  await command(owner, { action: "protection.page", pageId: secret, protected: true });
  await command(owner, { action: "protection.lock" });
  assert.deepEqual((await check({ paths: ["Geheim"], files: [{ path: "Geheim", name: "a.txt" }] }, target)).folders, []);
  await assert.rejects(create(["x"], secret));
  const [made] = await create(["Geheim"], target);
  assert.notEqual(made.id, secret);
});

test("the same tree again: files that arrived are recognised by their content", async () => {
  const target = await page("Weiter");
  const [sub] = await create(["Unter"], target);
  await upload(target, "Bericht.txt", "eins");
  await upload(sub.id, "Bericht.txt", "zwei");
  // Kept beside it by the first run.
  await upload(sub.id, "bericht.txt", "drei");
  const answer = await check({ paths: ["Unter", "Fehlt"], files: [{ path: "", name: "Bericht.txt" }, { path: "unter", name: "BERICHT.txt" }, { path: "Unter", name: "neu.txt" }, { path: "Fehlt", name: "Bericht.txt" }] }, target);
  assert.deepEqual(answer.folders.map((f) => f.path), ["Unter"]);
  assert.deepEqual(answer.files.map((f) => [f.path, f.file.name, f.file.size, f.hashes, f.copies, f.file.annotated]), [
    ["", "Bericht.txt", 4, [sha("eins")], [], false],
    ["unter", "Bericht.txt", 4, [sha("zwei")], [sha("drei")], false],
  ]);
  assert.equal(answer.limits.freeBytes, null);
  assert.ok(answer.limits.maxFileBytes > 0 && answer.limits.folders === TREE_LIMITS.folders);
});

// A minimal JPEG with a position (tests/upload-safety.test.ts).
function jpegWithGps() {
  const tiff = Buffer.alloc(80);
  tiff.write("II", 0, "latin1");
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x8825, 10);
  tiff.writeUInt16LE(4, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt32LE(26, 18);
  tiff.writeUInt16LE(1, 26);
  tiff.writeUInt16LE(2, 28);
  tiff.writeUInt16LE(5, 30);
  tiff.writeUInt32LE(3, 32);
  tiff.writeUInt32LE(44, 36);
  for (let i = 0; i < 6; i++) tiff.writeUInt32LE([52, 1, 31, 1, 12, 1][i], 44 + i * 4);
  const exif = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, exif.length + 2]), exif, Buffer.from([0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9])]);
}
test("a photo that lost its location is recognised by what was sent", async () => {
  const target = await page("Fotos");
  const photo = jpegWithGps();
  const { id: fid } = await upload(target, "strand.jpg", photo, "image/jpeg");
  const hashes = async () => (await check({ files: [{ path: "", name: "strand.jpg" }] }, target)).files[0].hashes;
  const first = await hashes();
  assert.equal(first.length, 2);
  assert.equal(first[1], sha(photo));
  assert.notEqual(first[0], first[1]);
  // A copy keeps it; a new version has its own.
  const other = await page("Kopie");
  await command(owner, { action: "file.copy", fileIds: [fid], targetId: other });
  assert.equal((await check({ files: [{ path: "", name: "strand.jpg" }] }, other)).files[0].hashes[1], sha(photo));
  const next = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xda, 0, 2, 9, 9, 0xff, 0xd9])]);
  await upload(target, "strand.jpg", next, "image/jpeg", { purpose: "version", fileId: fid });
  assert.deepEqual(await hashes(), [sha(next)]);
});

test("the storage that is left", async () => {
  await run("UPDATE workspaces SET quota_mb=1 WHERE id=?", wid);
  const target = await page("Voll");
  const { freeBytes } = (await check({}, target)).limits;
  assert.ok(freeBytes !== null && freeBytes < 1024 * 1024 && freeBytes > 0);
  await run("UPDATE workspaces SET quota_mb=NULL WHERE id=?", wid);
});

test("hundreds of folders are one step and quick", async () => {
  const target = await page("Viele");
  const paths = Array.from({ length: 500 }, (_, i) => `Jahr ${i % 10}/Nr ${i}`);
  const versions = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM audit WHERE action='folder.createTree'"))?.n ?? 0);
  const before = await versions();
  const started = Date.now();
  await create(paths, target);
  assert.ok(Date.now() - started < 20_000);
  assert.equal((await versions()) - before, 1);
  assert.deepEqual(await below(target), Array.from({ length: 10 }, (_, i) => `Jahr ${i}`));
});

test("MCP: create_folders makes a tree for writers only", async () => {
  const { fileTools } = await import("../modules/mcp/mcp-files");
  const tool = fileTools.find((t) => t.name === "create_folders")!;
  assert.equal(tool.write, true);
  const root = await page("From the assistant");
  const answer = (await tool.run(editor, { spaceId: team, parentId: root, paths: ["Photos/2026", "Photos"] } as never)) as { folders: CreatedFolder[] };
  assert.deepEqual(await below(root), ["Photos"]);
  assert.equal(answer.folders.length, 2);
  await assert.rejects((async () => await tool.run(viewer, { spaceId: team, parentId: root, paths: ["Nope"] } as never))());
});
