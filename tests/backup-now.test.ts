// "Back up now" (storage page, monitoring): the request answers 200 for a
// run that failed as well, with the reason in the answer. Neither button may
// confirm it as done.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "flowplan-backup-now-"));
process.env.FLOWPLAN_DATA_DIR = dir;
process.env.FLOWPLAN_BACKUP_FORMAT = "sqlite";
delete process.env.S3_BUCKET;
delete process.env.FLOWPLAN_ENCRYPTION_KEY;
const { runScheduledBackup } = await import("../lib/scheduled-backup");
const { backupNow } = await import("../components/settings/admin/backup-now");

const t = ((de: string) => de) as unknown as Parameters<typeof backupNow>[0];
const answering = async <T>(answer: unknown, work: () => Promise<T>) => {
  const before = globalThis.fetch;
  globalThis.fetch = (async () => Response.json(answer)) as typeof fetch;
  try {
    return await work();
  } finally {
    globalThis.fetch = before;
  }
};

test("a run that failed is no success for the button that started it", async () => {
  // A file where the folder of the backups belongs: the run cannot store its copy.
  writeFileSync(join(dir, "backups"), "");
  const failed = await runScheduledBackup(Date.UTC(2026, 10, 6, 3, 0));
  assert.ok(failed.error);
  await assert.rejects(answering(failed, () => backupNow(t)), (e: Error) => e.message === failed.error);
  rmSync(join(dir, "backups"));
  const made = await runScheduledBackup(Date.UTC(2026, 10, 6, 4, 0));
  assert.equal(made.error, null);
  assert.equal(made.sftp, null);
  await answering(made, () => backupNow(t));
});

test("the SFTP copy of the same run that failed is named", async () => {
  await assert.rejects(answering({ error: null, sftp: { error: "SFTP: Verbindung getrennt" } }, () => backupNow(t)), /^Error: Sicherung erstellt\. SFTP-Sicherung fehlgeschlagen: SFTP: Verbindung getrennt$/);
  await answering({ error: null, sftp: { error: null } }, () => backupNow(t));
});
