// A restore of a SQLite backup into PostgreSQL (modules/platform/db-restore.ts, #902):
// the loaded file leaves the data folder, and the state before is always
// the live database – a SQLite file left there earlier is kept aside, not
// taken for it. The loading itself is PostgreSQL's (tests/db-snapshot.test.ts);
// here a stand-in records it, so this runs on SQLite too.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-restore-leftover-"));
const { run, id } = await import("../modules/platform/db");
const { restorePendingIntoPostgres } = await import("../modules/platform/db-restore");

const live = process.env.FLOWPLAN_DATA_DIR;
const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Live", "live@example.test");

// A SQLite file with one marker row.
function marked(path: string, value: string) {
  const f = new DatabaseSync(path);
  f.exec("CREATE TABLE marker(v TEXT)");
  f.prepare("INSERT INTO marker VALUES(?)").run(value);
  f.close();
}
function stage(dir: string, value: string) {
  mkdirSync(join(dir, "restore-pending"), { recursive: true });
  marked(join(dir, "restore-pending", "flowplan.sqlite"), value);
  writeFileSync(join(dir, "restore-pending", "READY"), "");
}
const liveUser = (path: string) => {
  const f = new DatabaseSync(path, { readOnly: true });
  try {
    return f.prepare("SELECT name FROM users WHERE id=?").get(uid)?.name;
  } finally {
    f.close();
  }
};

test("the loaded file leaves the data folder; the state before is always the live database", async () => {
  const dir = mkdtempSync(join(tmpdir(), "flowplan-restore-target-"));
  const loaded: string[] = [];
  const load = async (path: string) => {
    loaded.push(path);
  };
  try {
    process.env.FLOWPLAN_DATA_DIR = dir;
    stage(dir, "backup 1");
    const first = await restorePendingIntoPostgres(load);
    assert.ok(first);
    assert.deepEqual(loaded, [join(dir, "flowplan.sqlite")]);
    assert.equal(existsSync(join(dir, "flowplan.sqlite")), false, "the consumed file is gone");
    assert.equal(liveUser(join(first, "flowplan.sqlite")), "Live");

    // A file left behind (by an earlier version, or from before PostgreSQL).
    marked(join(dir, "flowplan.sqlite"), "stale");
    mock.timers.enable({ apis: ["Date"], now: Date.now() + 5 });
    stage(dir, "backup 2");
    const second = await restorePendingIntoPostgres(load);
    assert.ok(second && second !== first);
    assert.equal(liveUser(join(second, "flowplan.sqlite")), "Live", "the safety backup holds the live database");
    assert.ok(existsSync(join(second, "leftover-flowplan.sqlite")), "the stray file is kept aside");
    assert.equal(existsSync(join(dir, "flowplan.sqlite")), false);
  } finally {
    mock.timers.reset();
    process.env.FLOWPLAN_DATA_DIR = live;
    rmSync(dir, { recursive: true, force: true });
  }
});
