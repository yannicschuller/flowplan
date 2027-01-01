// "Back up now" (storage page, monitoring): the request starts the run, its
// result is asked for. A run that failed has one as well, with the reason in
// it. Neither button may confirm it as done.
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
const { runScheduledBackup, scheduledBackupRun, scheduledBackupStatus } = await import("../lib/scheduled-backup");
const { backupNow } = await import("../components/settings/admin/backup-now");

const t = ((de: string) => de) as unknown as Parameters<typeof backupNow>[0];
// The start, a look while it runs, then its result.
const answering = async <T>(result: unknown, work: () => Promise<T>) => {
  const before = globalThis.fetch;
  const answers = [{ job: "0b8f2f0e-6a55-4d3c-9d0a-3f2f5a3f1f00" }, { status: "running", progress: null }, { status: "done", result }];
  const asked: string[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? "GET"} ${url} ${init?.body ?? ""}`.trim());
    return Response.json(answers.shift());
  }) as typeof fetch;
  try {
    return await work();
  } finally {
    globalThis.fetch = before;
    assert.equal(answers.length, 0, "asked until the result was there");
    assert.match(asked[0], /^POST \/api\/admin\/backup-run .*"background":true/);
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

test("a run going on is part of the status, with its step, for whoever opens the page", async () => {
  assert.equal(await scheduledBackupRun(), null);
  const seen: (string | undefined)[] = [];
  const running = runScheduledBackup(Date.UTC(2026, 10, 6, 5, 0));
  for (let done = false; !done; ) {
    seen.push((await scheduledBackupStatus()).run?.step);
    done = await Promise.race([running.then(() => true), new Promise<false>((r) => setTimeout(() => r(false), 1))]);
  }
  assert.ok(seen.includes("prepare"), JSON.stringify(seen));
  assert.equal((await scheduledBackupStatus()).run, null);
});
