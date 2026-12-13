import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createWriteStream, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { DatabaseSync } from "node:sqlite";
import type { Identity } from "../modules/shared/types";
import { tcpAddress } from "./helpers/tcp-address";

// A minimal S3 stand-in: path-style objects in memory, with listing.
const objects = new Map<string, Buffer>();
const server = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const url = new URL(req.url || "", "http://x");
    const path = decodeURIComponent(url.pathname);
    if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
      const prefix = `/bucket/${url.searchParams.get("prefix") || ""}`;
      const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).map((k) => `<Contents><Key>${k.slice("/bucket/".length)}</Key></Contents>`);
      res.writeHead(200).end(`<ListBucketResult>${keys.join("")}</ListBucketResult>`);
      return;
    }
    if (req.method === "PUT") objects.set(path, Buffer.concat(chunks));
    if (req.method === "DELETE") objects.delete(path);
    if (req.method === "GET") {
      const body = objects.get(path);
      if (body) res.writeHead(200).end(body);
      else res.writeHead(404).end();
      return;
    }
    res.writeHead(200).end();
  });
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
// Not closed in an after() hook: node:test may run a top-level hook while
// the file still awaits between tests, and later tests would find the
// server gone. unref() lets the process end without it.
server.unref();

const dir = mkdtempSync(join(tmpdir(), "flowplan-encryption-"));
process.env.FLOWPLAN_DATA_DIR = dir;
// The scheduled backups here are the portable SQLite copy on PostgreSQL too
// (the pg_dump archives: tests/pg-backup.test.ts).
process.env.FLOWPLAN_BACKUP_FORMAT = "sqlite";
process.env.S3_ENDPOINT = `http://127.0.0.1:${tcpAddress(server.address()).port}`;
process.env.S3_BUCKET = "bucket";
process.env.S3_ACCESS_KEY_ID = "key";
process.env.S3_SECRET_ACCESS_KEY = "secret";
delete process.env.FLOWPLAN_ENCRYPTION_KEY;
const { run, id, one } = await import("../modules/platform/db");
const { seal, unseal, isEncrypted, sealStream, unsealFile, encryptionKeyStatus } = await import("../modules/platform/encryption");
const { ensureLocal, storageEncryption, encryptExistingObjects } = await import("../modules/platform/storage");
const { createWorkspace, createPage } = await import("../modules/workspaces/seed");
const { runScheduledBackup } = await import("../modules/admin/scheduled-backup");
const { instanceBackupStream, stageInstanceRestore } = await import("../modules/admin/instance-backup");
const { setMarkdownExport } = await import("../modules/admin/scheduled-markdown-export");
const { runMarkdownExports } = await import("../modules/import-export/scheduled-markdown-export-run");
const { encryptionOverview } = await import("../modules/admin/encryption-status");

const first = randomBytes(32).toString("base64");
const second = randomBytes(32).toString("base64");
const useKey = (current?: string, previous?: string) => {
  if (current) process.env.FLOWPLAN_ENCRYPTION_KEY = current;
  else delete process.env.FLOWPLAN_ENCRYPTION_KEY;
  if (previous) process.env.FLOWPLAN_ENCRYPTION_KEY_PREVIOUS = previous;
  else delete process.env.FLOWPLAN_ENCRYPTION_KEY_PREVIOUS;
};

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ada", "ada@example.test");
const admin: Identity = { id: uid, name: "Ada", email: "ada@example.test", groups: [], isAdmin: true, disabled: 0, created_at: "" };
const workspace = await createWorkspace(uid, "Tresor");
const space = String((await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", workspace))!.id);
const page = await createPage(workspace, space, uid, "Unterlagen");
const uploads = join(dir, "uploads");
mkdirSync(uploads, { recursive: true });
const object = (key: string) => `/bucket/flowplan/uploads/${key}`;
const until = (check: () => boolean | Promise<boolean>, label: string) =>
  new Promise<void>((resolve, reject) => {
    let attempts = 0;
    const poll = async () => {
      if (attempts++ === 250) assert.fail(`timed out: ${label}`);
      if (await check()) resolve();
      else setTimeout(runCheck, 20);
    };
    const runCheck = () => {
      poll().catch(reject);
    };
    runCheck();
  });
async function addFile(content: string) {
  const fid = id();
  writeFileSync(join(uploads, fid), content);
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, page, "a.txt", "text/plain", content.length, uid);
  return fid;
}

test("encrypt and decrypt: round trip, plain data passes, wrong or earlier keys", () => {
  useKey(first);
  const sealed = seal(Buffer.from("Kontoauszug"));
  assert.ok(isEncrypted(sealed));
  assert.ok(!sealed.includes(Buffer.from("Kontoauszug")));
  assert.equal(unseal(sealed).toString(), "Kontoauszug");
  // Plain data (from before encryption) comes back as it is.
  assert.equal(unseal(Buffer.from("alt")).toString(), "alt");
  // Another key: a clear message naming the key the data needs.
  useKey(second);
  assert.throws(() => unseal(sealed), /Verschlüsselt mit dem Schlüssel [0-9a-f]{16}, der hier nicht eingerichtet ist/);
  // After a rotation the earlier key still reads.
  useKey(second, first);
  assert.equal(unseal(sealed).toString(), "Kontoauszug");
  // A changed byte is noticed.
  const tampered = Buffer.from(sealed);
  tampered[tampered.length - 20] ^= 1;
  assert.throws(() => unseal(tampered), /Entschlüsseln fehlgeschlagen/);
  // Without a key nothing changes.
  useKey();
  assert.equal(seal(Buffer.from("klar")).toString(), "klar");
  process.env.FLOWPLAN_ENCRYPTION_KEY = "zu-kurz";
  assert.match(String(encryptionKeyStatus().problem), /32 Bytes/);
  useKey();
});

test("objects in the bucket: plain ones stay readable, new ones are encrypted, existing ones catch up", async () => {
  useKey();
  const old = await addFile("vorher");
  await until(() => objects.has(object(old)), "plain upload");
  assert.equal(objects.get(object(old))!.toString(), "vorher");

  useKey(first);
  const fresh = await addFile("nachher");
  await until(() => objects.has(object(fresh)), "encrypted upload");
  assert.ok(isEncrypted(objects.get(object(fresh))!));
  // The upload is recorded once the bucket has answered, a moment after the
  // object arrived there.
  await until(async () => (await storageEncryption())?.behind === 1, "upload recorded");
  assert.deepEqual(await storageEncryption(), { files: 2, behind: 1 });
  // A new host without local files reads both kinds.
  rmSync(join(uploads, old));
  rmSync(join(uploads, fresh));
  assert.equal(await ensureLocal(old), true);
  assert.equal(await ensureLocal(fresh), true);
  assert.equal(readFileSync(join(uploads, fresh), "utf8"), "nachher");

  assert.equal(await encryptExistingObjects(), 1);
  await until(() => isEncrypted(objects.get(object(old)) || Buffer.alloc(0)), "existing object encrypted");
  await until(async () => (await storageEncryption())?.behind === 0, "nothing behind");

  // Rotation: everything is behind the new key, the earlier one still reads.
  useKey(second, first);
  assert.equal((await storageEncryption())?.behind, 2);
  rmSync(join(uploads, old));
  assert.equal(await ensureLocal(old), true);
  assert.equal(await encryptExistingObjects(), 2);
  await until(async () => (await storageEncryption())?.behind === 0, "re-encrypted with the new key");
  // Without the right key the file is not written (and no garbage is).
  useKey(randomBytes(32).toString("base64"));
  rmSync(join(uploads, fresh));
  assert.equal(await ensureLocal(fresh), false);
  assert.throws(() => readFileSync(join(uploads, fresh)));
  const overview = await encryptionOverview();
  assert.equal(overview.enabled, true);
  assert.equal(overview.git, false);
});

test("scheduled backups and Markdown exports are encrypted; the emergency script reads them", async () => {
  useKey(first);
  const result = await runScheduledBackup(Date.UTC(2026, 9, 1, 3));
  assert.equal(result.error, null);
  assert.match(result.name, /^flowplan-2026-10-01-03-00\.sqlite\.enc$/);
  const stored = objects.get(`/bucket/flowplan/backups/${result.name}`)!;
  assert.ok(isEncrypted(stored));
  // Old plain and new encrypted copies count together when cleaning up.
  await run("INSERT INTO instance_settings(key,value) VALUES('backupKeep','2') ON CONFLICT(key) DO UPDATE SET value=excluded.value");
  objects.set("/bucket/flowplan/backups/flowplan-2026-09-01-03-00.sqlite", Buffer.from("alt"));
  await runScheduledBackup(Date.UTC(2026, 9, 2, 3));
  assert.deepEqual(
    [...objects.keys()].filter((k) => k.includes("/backups/")).sort(),
    ["/bucket/flowplan/backups/flowplan-2026-10-01-03-00.sqlite.enc", "/bucket/flowplan/backups/flowplan-2026-10-02-03-00.sqlite.enc"],
  );

  // Without a running instance: node scripts/decrypt.mjs.
  const file = join(dir, result.name);
  writeFileSync(file, stored);
  const script = join(import.meta.dirname, "..", "scripts", "decrypt.mjs");
  const out = execFileSync(process.execPath, [script, file], { env: { ...process.env, FLOWPLAN_ENCRYPTION_KEY: "", FLOWPLAN_ENCRYPTION_KEY_PREVIOUS: `${second},${first}` } });
  assert.equal(String(out).trim(), file.slice(0, -4));
  const db = new DatabaseSync(file.slice(0, -4), { readOnly: true });
  assert.equal(db.prepare("SELECT name FROM users WHERE id=?").get(uid)!.name, "Ada");
  db.close();
  const wrong = spawnSync(process.execPath, [script, file, join(dir, "wrong.sqlite")], { env: { ...process.env, FLOWPLAN_ENCRYPTION_KEY: second } });
  assert.equal(wrong.status, 1);
  assert.match(String(wrong.stderr), /mit dem Schlüssel [0-9a-f]{16}/);

  await setMarkdownExport(admin, [page]);
  const [exported] = await runMarkdownExports(Date.UTC(2026, 9, 2, 3));
  assert.equal(exported.error, null);
  assert.match(exported.name, /\.zip\.enc$/);
  const zip = objects.get(`/bucket/flowplan/exports/${exported.name}`)!;
  assert.equal(unseal(zip).subarray(0, 2).toString(), "PK");
});

test("an encrypted instance backup restores with the key", async () => {
  useKey(first);
  const file = join(dir, "tmp", "instance.zip.enc");
  mkdirSync(join(dir, "tmp"), { recursive: true });
  await pipeline((await instanceBackupStream()).pipe(sealStream()), createWriteStream(file));
  assert.ok(isEncrypted(readFileSync(file).subarray(0, 40)));
  // The ZIP itself is not recognised without decrypting.
  await assert.rejects(stageInstanceRestore(file), /ZIP/);
  useKey(second);
  await assert.rejects(unsealFile(file, join(dir, "tmp", "nope.zip")), /nicht eingerichtet/);
  useKey(second, first);
  const plain = join(dir, "tmp", "instance.zip");
  await unsealFile(file, plain);
  const summary = await stageInstanceRestore(plain);
  assert.equal(summary.workspaces, 1);
  useKey();
});
