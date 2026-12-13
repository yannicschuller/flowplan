// The stored content of a version of a database (schema 195). A version
// holds the whole database as JSON (properties, views, records, comments …,
// modules/databases/database-operations.ts databaseSnapshot) – about 50 MB at 70,000
// records, and automatic versions are kept daily for 180 days. It is stored
// gzip-compressed in snapshots.html_gzip (html stays NULL), with its size
// before compression in snapshots.html_bytes; versions from before keep
// their plain html. Every reader of a version that may be a database's goes
// through versionHtml(), which reads both.
//
// gzip at level 3, measured on the JSON of 70,000 order records (50.5 MB):
// level 1 10.8 % of the size in ~120 ms, level 3 9.7 % in ~140 ms, level 6
// 8.8 % in ~320 ms; brotli 5 7.7 % in ~620 ms. Reading back takes ~100 ms.
import { errorMessage } from "@/modules/platform/error-message";
import { promisify } from "node:util";
import { gunzipSync, gzip, gzipSync } from "node:zlib";
import { leaderDuty } from "@/modules/platform/cluster/leader";
import { all, inTransaction, one, run } from "@/modules/platform/db";
import { database } from "@/modules/platform/db-driver";
import { workersPaused } from "@/modules/instance/instance-read-only";

const gzipAsync = promisify(gzip);
export const VERSION_GZIP_LEVEL = 3;

export type StoredVersionContent = { html?: string | null; html_gzip?: Uint8Array | null };

// The columns of a compressed version. Inside a transaction on the spot:
// a SQLite transaction holds the one connection, and waiting for the
// thread pool there would only let everybody else wait longer (modules/platform/db-driver
// /sqlite.ts). Outside one (the background compression) in the thread pool.
export async function packVersion(json: string): Promise<{ html_gzip: Buffer; html_bytes: number }> {
  const bytes = Buffer.from(json, "utf8");
  const options = { level: VERSION_GZIP_LEVEL };
  return { html_gzip: inTransaction() && database().backend === "sqlite" ? gzipSync(bytes, options) : await gzipAsync(bytes, options), html_bytes: bytes.length };
}

// The version's html (a database version's JSON), compressed or not.
export function versionHtml(stored: StoredVersionContent): string {
  const packed = stored.html_gzip;
  if (packed && packed.byteLength) return gunzipSync(packed).toString("utf8");
  return stored.html ?? "";
}

// Versions of databases from before schema 195 are compressed in the
// background (startVersionPackWorker, the leader only), one at a time and
// within a time budget per run; what is left goes on at the next run. A
// version is never changed after it was taken, so reading it, compressing
// it and writing it back need no transaction: the write only applies while
// the version is still uncompressed. The space they free in the SQLite
// file is reused by later writes.
const runtime: typeof globalThis & {
  flowplanVersionsPacked?: boolean;
  flowplanVersionPackTimer?: ReturnType<typeof setInterval>;
  flowplanVersionPackBusy?: boolean;
} = globalThis;
// Every ten minutes, starting two minutes after the start, until no
// uncompressed version of a database is left.
export function startVersionPackWorker() {
  if (runtime.flowplanVersionPackTimer) return;
  const round = async () => {
    if (runtime.flowplanVersionPackBusy || (await workersPaused())) return;
    runtime.flowplanVersionPackBusy = true;
    try {
      await packOldDatabaseVersions(20_000);
      if (runtime.flowplanVersionsPacked && runtime.flowplanVersionPackTimer) {
        clearInterval(runtime.flowplanVersionPackTimer);
      }
    } catch (error) {
      console.error("Compressing database versions failed", errorMessage(error));
    } finally {
      runtime.flowplanVersionPackBusy = false;
    }
  };
  runtime.flowplanVersionPackTimer = setInterval(() => leaderDuty("version-pack", round), 600_000);
  runtime.flowplanVersionPackTimer.unref();
  setTimeout(() => leaderDuty("version-pack", round), 120_000).unref();
}
export async function packOldDatabaseVersions(budgetMs = 20_000, now = Date.now) {
  if (runtime.flowplanVersionsPacked) return 0;
  const until = now() + budgetMs;
  let packed = 0,
    after = 0;
  while (now() < until) {
    // `html IS NOT NULL` reads only the record's header, not the value.
    const batch = await all<{ id: string; seq: number }>(
      `SELECT s.id,s.seq FROM snapshots s JOIN pages p ON p.id=s.page_id
        WHERE p.kind='database' AND s.html_gzip IS NULL AND s.html IS NOT NULL AND s.seq>?
        ORDER BY s.seq LIMIT 20`,
      after,
    );
    if (!batch.length) {
      // Everything is compressed: nothing to look for until the next start.
      runtime.flowplanVersionsPacked = true;
      break;
    }
    for (const { id, seq } of batch) {
      after = Number(seq);
      const stored = await one<{ html: string | null }>("SELECT html FROM snapshots WHERE id=? AND html_gzip IS NULL", id);
      if (stored?.html == null) continue;
      const { html_gzip, html_bytes } = await packVersion(stored.html);
      await run("UPDATE snapshots SET html=NULL,html_gzip=?,html_bytes=? WHERE id=? AND html_gzip IS NULL", html_gzip, html_bytes, id);
      packed++;
      // Other work goes first between two versions.
      await new Promise((resolve) => setImmediate(resolve));
      if (now() >= until) break;
    }
  }
  return packed;
}
// Tests: look again after the flag was set.
export function resetPackedVersions() {
  runtime.flowplanVersionsPacked = false;
}
