// A workspace archive import counts against the importer's limits like an
// upload: no file above their largest upload, and their storage.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Identity } from "../modules/shared/types";
import { createdResult } from "./helpers/created-result";
import { rejectionMessage, rejectionStatus } from "./helpers/rejection";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-archive-limits-"));
const { one, run, id } = await import("../modules/platform/db");
const { createWorkspace } = await import("../modules/workspaces/seed");
const { command } = await import("../modules/api/api");
const { exportArchive, importArchive } = await import("../modules/import-export/archive");
const { setUserLimits } = await import("../modules/admin/user-limits");

async function person(name: string, isAdmin = false): Promise<Identity> {
  const uid = id();
  await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, name, `${name}@example.test`);
  return { id: uid, name, email: `${name}@example.test`, disabled: 0, created_at: "", groups: [], isAdmin };
}
const MB = 1024 * 1024;
const author = await person("Autorin");
const source = await createWorkspace(author.id, "Quelle");
const space = createdResult(await command(author, { action: "space.create", workspaceId: source, name: "Bereich" })).id;
const page = createdResult(await command(author, { action: "page.create", workspaceId: source, spaceId: space, title: "Anhang", kind: "document" })).id;
const fid = id(),
  bytes = Buffer.alloc(3 * MB, 7);
mkdirSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads"), { recursive: true });
writeFileSync(join(process.env.FLOWPLAN_DATA_DIR!, "uploads", fid), bytes);
await run("INSERT INTO files(id,page_id,name,mime,size,created_by) VALUES(?,?,?,?,?,?)", fid, page, "gross.bin", "application/octet-stream", bytes.length, author.id);
const archive = await exportArchive(author, source);
const storedBy = async (user: Identity) => Number((await one<{ n: number }>("SELECT count(*) n FROM files WHERE created_by=?", user.id))!.n);
const refusal = async (work: ReturnType<typeof importArchive>) => {
  try {
    await work;
    return null;
  } catch (cause) {
    return { status: rejectionStatus(cause), message: rejectionMessage(cause) };
  }
};

test("a file above the importer's largest upload is refused", async () => {
  const member = await person("Mitglied");
  const target = await createWorkspace(member.id, "Ziel");
  await setUserLimits(member.id, { uploadMb: 1 });
  const refused = await refusal(importArchive(member, target, archive));
  assert.equal(refused?.status, 413);
  assert.match(refused?.message || "", /^Die Datei ist zu groß: Du kannst Dateien bis 1 MB hochladen/);
  assert.equal(await storedBy(member), 0);
  await setUserLimits(member.id, {});
  assert.equal((await importArchive(member, target, archive)).files, 1);
});

test("the files count against the importer's storage, also when already over it", async () => {
  const member = await person("Sparsam");
  const target = await createWorkspace(member.id, "Ziel");
  await setUserLimits(member.id, { storageMb: 5 });
  assert.equal((await importArchive(member, target, archive)).files, 1);
  const second = await refusal(importArchive(member, target, archive));
  assert.equal(second?.status, 413);
  assert.match(second?.message || "", /^Dein Speicher ist voll/);
  assert.equal(await storedBy(member), 1, "nothing of the refused import stays");
  await setUserLimits(member.id, { storageMb: 1 });
  assert.equal((await refusal(importArchive(member, target, archive)))?.status, 413);
  // Administrators restore under the instance's limits.
  const admin = await person("Admin", true);
  const restored = await createWorkspace(admin.id, "Wiederhergestellt");
  assert.equal((await importArchive(admin, restored, archive)).files, 1);
});
