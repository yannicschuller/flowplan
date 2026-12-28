// Folders in end-to-end encrypted spaces (#1662, modules/encrypted-folders/e2ee-folders.ts): the
// server holds ciphertext only, moves and versions files without reading
// them, and every way that needs their content refuses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { hasStatus, rejectionMessage } from "./helpers/rejection";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-e2ee-folders-"));
const { id, run, one, all } = await import("../modules/platform/db");
const { command, pageData } = await import("../modules/api/api");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { acceptUpload } = await import("../modules/databases/upload-request");
const { encryptedArchive, spaceKeys } = await import("../modules/auth/e2ee-server");
const { encryptedThumbs, listEncryptedFolder } = await import("../modules/encrypted-folders/e2ee-folders");
const versions = await import("../modules/file-versions/file-versions");
const { listFolder, folderRevision } = await import("../modules/folders/folders");
const { uploadPath } = await import("../modules/platform/storage");
const e2ee = await import("../modules/auth/e2ee");
const incoming = join(process.env.FLOWPLAN_DATA_DIR!, "incoming-test");
mkdirSync(incoming, { recursive: true });

const NAME = "Kontoauszug-geheim-81f2.pdf",
  CONTENT = "Geheimer-Inhalt-81f2";
async function user(name: string): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.com`);
  return { id: uid, name, email: `${name}@example.com`, groups: [], isAdmin: false, disabled: 0, created_at: "" };
}
const act = async (who: Identity, input: Parameters<typeof command>[1]) => await command(who, input);
const refused = (status: number, pattern: RegExp) => (cause: Error) => hasStatus(cause, status) && pattern.test(rejectionMessage(cause));
const NOT_HERE = /verschlüsselte/i;

type Keys = Map<number, Awaited<ReturnType<typeof e2ee.spaceKeyFromRaw>>>;
const ana = await user("ana"),
  ben = await user("ben");
const workspaceId = await createWorkspace(ana.id, "Team");
await run("INSERT INTO members(workspace_id,user_id,role) VALUES(?,?,'editor')", workspaceId, ben.id);
const setUp = async (who: Identity) => {
  const made = await e2ee.createIdentity("korrekt pferd batterie heftklammer");
  await act(who, { action: "e2ee.identity.setup", ...made.identity });
  return await e2ee.importPrivateKey(await e2ee.unwrapWithPassphrase(made.identity.wrappedPrivate, "korrekt pferd batterie heftklammer"));
};
const anaKey = await setUp(ana);
async function encryptedSpace(encryptTitles = false) {
  const spaceId = id();
  const key = await e2ee.newSpaceKey(1);
  const { publicKey } = (await one<{ publicKey: string }>('SELECT public_key "publicKey" FROM e2ee_identities WHERE user_id=?', ana.id))!;
  await act(ana, { action: "space.create", workspaceId, id: spaceId, name: "Tresor", private: true, encrypted: { key: await e2ee.sealKey(key.raw, publicKey, e2ee.spaceKeyContext(spaceId, 1, ana.id)), encryptTitles } });
  return spaceId;
}
async function open(spaceId: string): Promise<Keys> {
  const keys: Keys = new Map();
  for (const k of (await spaceKeys(ana, spaceId)).myKeys) keys.set(k.version, await e2ee.spaceKeyFromRaw(k.version, await e2ee.openKey(k.sealed, anaKey, e2ee.spaceKeyContext(spaceId, k.version, ana.id))));
  return keys;
}
const folder = async (spaceId: string, parentId: string | null = null, title = "Belege") => createdResult(await act(ana, { action: "page.create", workspaceId, spaceId, parentId, kind: "folder", title })).id;
const storedUpload = z.looseObject({ id: z.string(), name: z.string(), version: z.number().optional() });
async function send(who: Identity, map: Record<string, string>, bytes: Uint8Array) {
  const path = join(incoming, id());
  writeFileSync(path, bytes);
  const fields = { get: (name: string) => map[name] ?? null, has: (name: string) => name in map };
  return storedUpload.parse(await acceptUpload(who, fields, { name: "encrypted.bin", type: "application/octet-stream", path, size: bytes.length, head: Buffer.from(bytes).subarray(0, 64) }));
}
const utf8 = (text: string) => new TextEncoder().encode(text);
async function put(spaceId: string, pageId: string, name: string, text: string, key: Awaited<ReturnType<typeof e2ee.spaceKeyFromRaw>>) {
  const fileId = id();
  const cipher = await e2ee.encryptFileMeta(key, spaceId, fileId, { name, mime: "application/pdf", size: text.length });
  await send(ana, { pageId, purpose: "e2ee", fileId, cipher }, await e2ee.encryptFolderFile(key, spaceId, fileId, utf8(text)));
  return fileId;
}
const read = async (keys: Keys, spaceId: string, fileId: string, contentKey = fileId) =>
  new TextDecoder().decode(await e2ee.decryptFolderFile((v) => keys.get(v), spaceId, fileId, new Uint8Array(readFileSync(uploadPath(contentKey)))));

test("files, names and pictures of an encrypted folder are ciphertext", async () => {
  const spaceId = await encryptedSpace(),
    keys = await open(spaceId),
    key = keys.get(1)!;
  const pageId = await folder(spaceId);
  const fileId = await put(spaceId, pageId, NAME, CONTENT, key);
  await act(ana, { action: "e2ee.file.meta", pageId, fileId, version: 1, thumb: await e2ee.encryptThumb(key, spaceId, fileId, utf8("Bild-81f2")) });

  const list = await listEncryptedFolder(ana, pageId);
  assert.equal(list.total, 1);
  assert.equal(list.canEdit, true);
  assert.deepEqual([list.files[0].id, list.files[0].thumb, list.files[0].version], [fileId, true, 1]);
  assert.deepEqual(await e2ee.decryptFileMeta((v) => keys.get(v), spaceId, fileId, list.files[0].cipher), { name: NAME, mime: "application/pdf", size: CONTENT.length });
  assert.equal(await read(keys, spaceId, fileId), CONTENT);
  // Sent again under its id, as after a lost answer: still one file.
  await send(ana, { pageId, purpose: "e2ee", fileId, cipher: await e2ee.encryptFileMeta(key, spaceId, fileId, { name: NAME, mime: "application/pdf", size: CONTENT.length }) }, await e2ee.encryptFolderFile(key, spaceId, fileId, utf8(CONTENT)));
  assert.equal((await listEncryptedFolder(ana, pageId)).total, 1);
  const { thumbs } = await encryptedThumbs(ana, pageId, fileId);
  assert.equal(new TextDecoder().decode(await e2ee.decryptThumb((v) => keys.get(v), spaceId, fileId, thumbs[fileId])), "Bild-81f2");

  // Nothing readable: not in the row, the log of actions or on the disk.
  const stored = JSON.stringify([await all("SELECT name,mime,cipher,former_names FROM files WHERE id=?", fileId), await all("SELECT * FROM audit")]);
  for (const secret of [NAME, CONTENT, "Kontoauszug"]) assert.ok(!stored.includes(secret), secret);
  for (const name of readdirSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads"))) assert.ok(!readFileSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads", name)).includes(Buffer.from(CONTENT)), name);
  // Bound to the file: its ciphertext does not open as another file's.
  await assert.rejects(e2ee.decryptFileMeta((v) => keys.get(v), spaceId, id(), list.files[0].cipher), e2ee.DecryptError);
  await assert.rejects(e2ee.decryptFolderFile((v) => keys.get(v), spaceId, id(), new Uint8Array(readFileSync(uploadPath(fileId)))), e2ee.DecryptError);
  await assert.rejects(e2ee.decryptFolderFile((v) => keys.get(v), id(), fileId, new Uint8Array(readFileSync(uploadPath(fileId)))), e2ee.DecryptError);

  // The page's data and the archive.
  assert.ok(z.looseObject({ folder: z.looseObject({ revision: z.string() }) }).parse(await pageData(ana, pageId)).folder.revision);
  const archive = await encryptedArchive(ana, spaceId);
  assert.equal(z.looseObject({ cipher: z.string() }).parse(archive.pages.find((p) => p.id === pageId)?.files[0]).cipher, list.files[0].cipher);
  // Whoever is not a member of the space sees nothing.
  await assert.rejects(listEncryptedFolder(ben, pageId), refused(403, /./));
  await assert.rejects(encryptedThumbs(ben, pageId, fileId), refused(403, /./));
});

test("uploads without encryption, a name or the current key are refused", async () => {
  const spaceId = await encryptedSpace(),
    key = (await open(spaceId)).get(1)!;
  const pageId = await folder(spaceId);
  const fileId = id();
  const cipher = await e2ee.encryptFileMeta(key, spaceId, fileId, { name: NAME, mime: "", size: 1 });
  const sealed = await e2ee.encryptFolderFile(key, spaceId, fileId, utf8(CONTENT));
  await assert.rejects(send(ana, { pageId }, utf8(CONTENT)), refused(409, NOT_HERE));
  await assert.rejects(send(ana, { pageId, purpose: "e2ee", fileId, cipher }, utf8(CONTENT)), refused(400, /./));
  await assert.rejects(send(ana, { pageId, purpose: "e2ee", cipher }, sealed), refused(400, /./));
  await assert.rejects(send(ana, { pageId, purpose: "e2ee", fileId }, sealed));
  const old = JSON.stringify({ ...JSON.parse(cipher), v: 7 });
  await assert.rejects(send(ana, { pageId, purpose: "e2ee", fileId, cipher: old }, sealed), refused(409, /Schlüssel/));
  // The database itself refuses an entry with a readable name.
  await assert.rejects(async () => await run("INSERT INTO files(id,page_id,name,mime,size,created_by,in_folder) VALUES(?,?,?,?,?,?,1)", id(), pageId, NAME, "", 1, ana.id), /plaintext refused/);
  assert.equal((await listEncryptedFolder(ana, pageId)).total, 0);
});

test("renaming, moving within the space and the trash", async () => {
  const spaceId = await encryptedSpace(),
    keys = await open(spaceId),
    key = keys.get(1)!;
  const a = await folder(spaceId),
    b = await folder(spaceId, a, "Unterordner");
  const first = await put(spaceId, a, "eins.pdf", "eins", key),
    second = await put(spaceId, a, "zwei.pdf", "zwei", key);
  const before = await folderRevision((await one("SELECT * FROM pages WHERE id=?", a))!);
  await act(ana, { action: "e2ee.file.meta", pageId: a, fileId: first, cipher: await e2ee.encryptFileMeta(key, spaceId, first, { name: "neuer langer Name.pdf", mime: "application/pdf", size: 4 }) });
  assert.notEqual(await folderRevision((await one("SELECT * FROM pages WHERE id=?", a))!), before);
  await act(ana, { action: "e2ee.file.move", pageId: b, fileIds: [first, second] });
  assert.equal((await listEncryptedFolder(ana, a)).total, 0);
  const moved = (await listEncryptedFolder(ana, b)).files.find((f) => f.id === first)!;
  assert.equal((await e2ee.decryptFileMeta((v) => keys.get(v), spaceId, first, moved.cipher)).name, "neuer langer Name.pdf");
  assert.equal(await read(keys, spaceId, first), "eins");

  await act(ana, { action: "file.delete", fileIds: [first] });
  assert.equal((await listEncryptedFolder(ana, b)).total, 1);
  // In the trash with its encrypted name, for the space's members only.
  const { listFileTrash } = await import("../modules/files/file-trash");
  const [gone] = (await listFileTrash(ana, workspaceId)).filter((f) => f.id === first);
  assert.deepEqual([gone.spaceId, (await e2ee.decryptFileMeta((v) => keys.get(v), spaceId, first, gone.cipher!)).name], [spaceId, "neuer langer Name.pdf"]);
  assert.ok(!(await listFileTrash(ben, workspaceId)).some((f) => f.id === first));
  await act(ana, { action: "file.restore", fileId: first });
  assert.equal((await one<{ name: string }>("SELECT name FROM files WHERE id=?", first))!.name, "encrypted.bin");
  assert.equal((await listEncryptedFolder(ana, b)).total, 2);

  // Not into another space, encrypted or not, and not out of a locked folder.
  const other = await folder(await encryptedSpace());
  await assert.rejects(act(ana, { action: "e2ee.file.move", pageId: other, fileIds: [first] }), refused(409, NOT_HERE));
  await act(ana, { action: "page.update", pageId: b, patch: { locked: true } }).catch(() => run("UPDATE pages SET locked=1 WHERE id=?", b));
  await assert.rejects(act(ana, { action: "e2ee.file.move", pageId: a, fileIds: [first] }), refused(409, /schreibgeschützt/));
  await assert.rejects(act(ana, { action: "e2ee.file.meta", pageId: b, fileId: first, thumb: null }), refused(409, /schreibgeschützt/));
});

test("versions: the content of then under the name of now", async () => {
  const spaceId = await encryptedSpace(),
    keys = await open(spaceId),
    key = keys.get(1)!;
  const pageId = await folder(spaceId);
  const fileId = await put(spaceId, pageId, "bericht.pdf", "alt", key);
  await act(ana, { action: "e2ee.file.meta", pageId, fileId, thumb: await e2ee.encryptThumb(key, spaceId, fileId, utf8("x")) });
  const cipher = await e2ee.encryptFileMeta(key, spaceId, fileId, { name: "bericht.pdf", mime: "application/pdf", size: 3 });
  const made = await send(ana, { purpose: "version", fileId, cipher, expectedVersion: "1" }, await e2ee.encryptFolderFile(key, spaceId, fileId, utf8("neu")));
  assert.equal(made.version, 2);
  await assert.rejects(send(ana, { purpose: "version", fileId, cipher, expectedVersion: "1" }, await e2ee.encryptFolderFile(key, spaceId, fileId, utf8("zu spät"))), refused(409, /geändert/));
  await assert.rejects(send(ana, { purpose: "version", fileId, cipher }, utf8("Klartext")), refused(400, /./));
  const list = await versions.listFileVersions(ana, fileId);
  assert.deepEqual(list.versions.map((v) => [v.version, v.name, !!v.cipher]), [[2, "encrypted.bin", true], [1, "encrypted.bin", true]]);
  // The picture belonged to the content before.
  assert.equal((await listEncryptedFolder(ana, pageId)).files[0].thumb, false);
  const old = await versions.fileVersionContent(ana, fileId, list.versions[1].id!);
  assert.equal(await read(keys, spaceId, fileId, old.content_key!), "alt");
  await assert.rejects(versions.restoreFileVersion(ana, fileId, list.versions[1].id!, 2));
  await versions.restoreFileVersion(ana, fileId, list.versions[1].id!, 2, cipher);
  const now = (await one<{ content_key: string; version: number }>("SELECT content_key,version FROM files WHERE id=?", fileId))!;
  assert.equal(Number(now.version), 3);
  assert.equal(await read(keys, spaceId, fileId, now.content_key), "alt");
});

test("what needs the server to read the files stays out", async () => {
  const spaceId = await encryptedSpace(),
    key = (await open(spaceId)).get(1)!;
  const pageId = await folder(spaceId);
  const fileId = await put(spaceId, pageId, NAME, CONTENT, key);
  const plainSpace = (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=? AND COALESCE(encrypted,0)=0 LIMIT 1", workspaceId))!.id;
  const plain = await folder(plainSpace);
  await assert.rejects(listFolder(ana, pageId), refused(409, NOT_HERE));
  for (const input of [
    { action: "collect.create", pageId, title: "x" },
    { action: "share.create", pageId },
    { action: "file.move", fileIds: [fileId], targetId: plain },
    { action: "file.moveCheck", fileIds: [fileId], targetId: plain },
    { action: "file.copy", fileIds: [fileId], targetId: plain },
    { action: "file.copy", fileIds: [fileId], targetId: pageId },
    { action: "file.rename", fileId, name: "klar.pdf" },
    { action: "folder.createTree", workspaceId, spaceId, parentId: pageId, paths: ["a/b"] },
    { action: "page.duplicate", pageId },
    { action: "page.move", pageId, spaceId: plainSpace },
    { action: "e2ee.file.meta", pageId: plain, fileId, thumb: null },
  ])
    await assert.rejects(act(ana, input), (cause: Error) => hasStatus(cause, 400, 404, 409), JSON.stringify(input));
  const { folderZipPlan } = await import("../modules/folders/folder-zip");
  await assert.rejects(folderZipPlan(ana, pageId, null), refused(409, NOT_HERE));
  const { officeModeOf } = await import("../modules/office/office-sessions");
  assert.equal(await officeModeOf(ana, fileId, "brief.docx"), null);
  // Other kinds of pages still do not exist there.
  await assert.rejects(act(ana, { action: "page.create", workspaceId, spaceId, kind: "database", title: "x" }), refused(409, NOT_HERE));
});
