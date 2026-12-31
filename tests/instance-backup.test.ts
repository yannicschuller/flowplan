import { test } from "node:test";
import { onPostgres } from "./helpers/backend";
import assert from "node:assert/strict";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { open as openZip, type Entry } from "yauzl";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { DatabaseSync } from "node:sqlite";
import type { Identity } from "../lib/types";
const dir = mkdtempSync(join(tmpdir(), "flowplan-instance-backup-"));
process.env.FLOWPLAN_DATA_DIR = dir;
const { run, id } = await import("../lib/db");
const { createWorkspace } = await import("../lib/seed");
const { command, bootstrap } = await import("../lib/api");
const { writeZip } = await import("../lib/archive");
const {
  instanceBackupStream,
  sealedBackupStream,
  stageInstanceRestore,
  pendingRestore,
  cancelRestore,
} = await import("../lib/instance-backup");
const { applyPendingRestore } = await import("../lib/instance-restore-apply");

const uploads = join(dir, "uploads");
const copies = () => readdirSync(join(dir, "tmp")).filter((n) => n.startsWith("instance-"));
async function methods(path: string) {
  const zip = await new Promise<import("yauzl").ZipFile>((resolve, reject) => openZip(path, (e, z) => (e ? reject(e) : resolve(z))));
  const found: Record<string, number> = {};
  zip.on("entry", (entry: Entry) => (found[entry.fileName] = entry.compressionMethod));
  await once(zip, "end");
  return found;
}

test("a file deleted while the backup is downloaded is left out; one that is only missing ends the download", async () => {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "f", `${uid}@example.test`);
  mkdirSync(uploads, { recursive: true });
  const kept = id(),
    gone = id();
  for (const name of [kept, gone]) writeFileSync(join(uploads, name), "Anhang");
  const file = join(dir, "download.zip");
  // Nothing is read yet: the files' turn has not come.
  let stream = await instanceBackupStream();
  rmSync(join(uploads, gone));
  await pipeline(stream, createWriteStream(file));
  assert.deepEqual(Object.keys(await methods(file)).sort(), ["flowplan.sqlite", "manifest.json", `uploads/${kept}`]);
  assert.equal((await stageInstanceRestore(file)).files, 1, "it can be restored");
  cancelRestore();
  assert.deepEqual(copies(), []);
  // In use, but its folder went away: the download fails instead of
  // looking complete.
  const { createPage } = await import("../lib/seed");
  const wid = await createWorkspace(uid, "W");
  const { one } = await import("../lib/db");
  const page = await createPage(wid, (await one<{ id: string }>("SELECT id FROM spaces WHERE workspace_id=?", wid))!.id, uid, "P");
  await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", kept, page, "a.txt", "text/plain", 6, uid);
  stream = await instanceBackupStream();
  rmSync(join(uploads, kept));
  await assert.rejects(pipeline(stream, createWriteStream(file)), /weder lokal noch im Bucket/);
  assert.deepEqual(copies(), []);
  await run("DELETE FROM files WHERE id=?", kept);
});

test("a cancelled download removes its copy of the database, encrypted as well", async (t) => {
  t.after(() => void delete process.env.FLOWPLAN_ENCRYPTION_KEY);
  process.env.FLOWPLAN_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  for (const start of [instanceBackupStream, sealedBackupStream]) {
    const stream = await start();
    assert.equal(copies().length, 1);
    await once(stream, "readable");
    stream.destroy();
    for (let i = 0; i < 200 && copies().length; i++) await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(copies(), []);
  }
});

test("photos and films go into the backup as they are, what gets smaller is compressed", async () => {
  mkdirSync(uploads, { recursive: true });
  const photo = id(),
    text = id(),
    film = id();
  const bytes = {
    [photo]: randomBytes(300_000),
    [text]: Buffer.alloc(300_000, "Zeile einer Tabelle;"),
    // Tables that would compress at its beginning, pictures from there on.
    [film]: Buffer.concat([Buffer.alloc(100_000), randomBytes(400_000)]),
  };
  for (const [name, data] of Object.entries(bytes)) writeFileSync(join(uploads, name), data);
  const file = join(dir, "photos.zip");
  await pipeline(await instanceBackupStream(), createWriteStream(file));
  assert.deepEqual(await methods(file), { "manifest.json": 8, "flowplan.sqlite": 8, [`uploads/${photo}`]: 0, [`uploads/${text}`]: 8, [`uploads/${film}`]: 0 });
  await stageInstanceRestore(file);
  for (const [name, data] of Object.entries(bytes)) assert.ok(readFileSync(join(dir, "restore-pending", "uploads", name)).equals(data));
  cancelRestore();
  for (const name of Object.keys(bytes)) rmSync(join(uploads, name));
});

test("instance backups restore database and uploads on the next start", async () => {
  const uid = id();
  await run(
    "INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)",
    uid,
    uid,
    "backup",
    "backup@example.test",
  );
  const owner = {
    id: uid,
    name: "backup",
    email: "backup@example.test",
    groups: [],
    isAdmin: true,
    disabled: 0,
    created_at: "",
  } as Identity;
  const wid = await createWorkspace(owner.id, "Gesichert");
  const page = (
    (await command(owner, {
      action: "page.create",
      workspaceId: wid,
      spaceId: (await bootstrap(owner, wid)).spaces[0].id,
      title: "Vor der Sicherung",
    })) as { id: string }
  ).id;
  mkdirSync(join(dir, "uploads"), { recursive: true });
  const fid = id();
  writeFileSync(join(dir, "uploads", fid), "Anhang");
  const backup = join(tmpdir(), `backup-${id()}.zip`);
  await pipeline(await instanceBackupStream(), createWriteStream(backup));
  // Changes after the backup are gone after the restore.
  await command(owner, {
    action: "page.update",
    pageId: page,
    patch: { title: "Nach der Sicherung" },
  });
  const summary = await stageInstanceRestore(backup);
  assert.deepEqual(
    [summary.workspaces >= 1, summary.pages >= 1, summary.files],
    [true, true, 1],
  );
  assert.deepEqual(pendingRestore(), summary);
  const previous = applyPendingRestore(dir)!;
  // (On Postgres there is no database file to put aside here; lib/db-restore.ts
  // writes the state before as one when it loads the backup.)
  if (!onPostgres) assert.ok(existsSync(join(previous, "flowplan.sqlite")));
  const restored = new DatabaseSync(join(dir, "flowplan.sqlite"), {
    readOnly: true,
  });
  try {
    assert.deepEqual(
      {
        ...(restored
          .prepare("SELECT title FROM pages WHERE id=?")
          .get(page) as object),
      },
      { title: "Vor der Sicherung" },
    );
  } finally {
    restored.close();
  }
  assert.equal(readFileSync(join(dir, "uploads", fid), "utf8"), "Anhang");
  assert.equal(pendingRestore(), null);
  assert.equal(applyPendingRestore(dir), null);
});

test("only intact Flowplan instance backups are accepted", async () => {
  const write = async (files: Record<string, string>) => {
    const path = join(tmpdir(), `bad-${id()}.zip`);
    writeFileSync(
      path,
      await writeZip(
        new Map(Object.entries(files).map(([k, v]) => [k, Buffer.from(v)])),
      ),
    );
    return path;
  };
  await assert.rejects(
    stageInstanceRestore(await write({ "flowplan.json": "{}" })),
    /unbekannte/,
  );
  await assert.rejects(
    stageInstanceRestore(
      await write({
        "manifest.json": JSON.stringify({ format: "flowplan-instance-1" }),
        "flowplan.sqlite": "kein sqlite",
      }),
    ),
    /beschädigt|keine gültige/,
  );
  await assert.rejects(
    stageInstanceRestore(
      await write({
        "manifest.json": JSON.stringify({ format: "anders" }),
        "flowplan.sqlite": "x",
      }),
    ),
    /Keine Flowplan-Instanzsicherung/,
  );
  await assert.rejects(
    stageInstanceRestore(
      await write({ "manifest.json": "{}", "uploads/ordner/x": "x" }),
    ),
    /unbekannte|Ungültige/,
  );
  assert.equal(pendingRestore(), null);
  cancelRestore();
  assert.ok(!readdirSync(dir).some((n) => n.startsWith("restore-staging")));
});
