// Two instances against one PostgreSQL database without cluster mode
// (modules/platform/cluster/single-instance.ts): the one without the lock warns – in the
// log and in Administration on every instance – keeps running, and the
// warning ends once it gets the lock. SQLite: not applicable.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { onPostgres } from "./helpers/backend";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-single-instance-"));
process.env.FLOWPLAN_INSTANCE_ID = "second-one";
const guard = await import("../modules/platform/cluster/single-instance");
const { systemOverview } = await import("../modules/admin/cluster/system");
const { postgresSessionUrl } = await import("../modules/platform/db-driver/context");
const { closeSession } = await import("../modules/platform/cluster/pg-session");
after(async () => {
  await closeSession();
});

test("SQLite, or cluster mode: no lock, no warning", { skip: onPostgres && "PostgreSQL" }, async () => {
  assert.equal(guard.singleInstanceGuarded(), false);
  assert.deepEqual(await guard.secondInstances(), []);
  assert.deepEqual((await systemOverview()).secondInstances, []);
  guard.startSingleInstanceGuard();
  assert.equal(guard.singleInstanceHeld(), false);
});

test("PostgreSQL, the first start on an empty database: the lock without an error", { skip: !onPostgres && "needs PostgreSQL" }, async () => {
  // Before the opening steps made flowplan_meta.
  const { sessionQuery } = await import("../modules/platform/cluster/pg-session");
  await sessionQuery("ALTER TABLE IF EXISTS flowplan_meta RENAME TO flowplan_meta_away");
  try {
    assert.equal(await guard.checkSingleInstance(), true);
    assert.equal(guard.singleInstanceHeld(), true);
  } finally {
    await sessionQuery("ALTER TABLE IF EXISTS flowplan_meta_away RENAME TO flowplan_meta");
    await guard.releaseSingleInstance();
  }
});

test("PostgreSQL without cluster mode: the second instance warns until the first one stops", { skip: !onPostgres && "needs PostgreSQL" }, async (t) => {
  assert.equal(guard.singleInstanceGuarded(), true);
  process.env.FLOWPLAN_CLUSTER = "1";
  assert.equal(guard.singleInstanceGuarded(), false, "cluster mode has its leader instead");
  delete process.env.FLOWPLAN_CLUSTER;
  // The first instance: another session holding the lock.
  const first = new pg.Client({ connectionString: postgresSessionUrl()! });
  await first.connect();
  try {
    await first.query("SELECT pg_advisory_lock(hashtextextended($1,0))", [guard.singleInstanceLockKey()]);
    const errors: string[] = [];
    const firstCheck = t.mock.method(console, "error");
    let held: boolean;
    try {
      held = await guard.checkSingleInstance();
    } finally {
      firstCheck.mock.restore();
    }
    errors.push(...firstCheck.mock.calls.map((call) => String(call.arguments[0])));
    assert.equal(held, false);
    assert.match(errors.join("\n"), /ANOTHER FLOWPLAN INSTANCE IS RUNNING AGAINST THIS DATABASE WITHOUT CLUSTER MODE/);
    assert.match(errors.join("\n"), /FLOWPLAN_CLUSTER=1/);
    // Every instance sees it: the record is in the database.
    const seen = await guard.secondInstances();
    assert.equal(seen.length, 1);
    assert.equal(seen[0].instance, "second-one");
    assert.deepEqual((await systemOverview()).secondInstances.map((i) => i.instance), ["second-one"]);
    const since = seen[0].since;
    // Checked again: still waiting, the same start, logged only once.
    const secondCheck = t.mock.method(console, "error");
    const before = errors.length;
    try {
      assert.equal(await guard.checkSingleInstance(), false);
    } finally {
      secondCheck.mock.restore();
    }
    errors.push(...secondCheck.mock.calls.map((call) => String(call.arguments[0])));
    assert.equal(errors.length, before, "not logged on every check");
    assert.equal((await guard.secondInstances())[0].since, since);
    // A record not renewed for two minutes is of an instance that is gone.
    assert.deepEqual(await guard.secondInstances(Date.now() + guard.SINGLE_INSTANCE_STALE_MS + 1000), []);
    // The first instance stops: the lock is taken, the warning ends.
    await first.query("SELECT pg_advisory_unlock(hashtextextended($1,0))", [guard.singleInstanceLockKey()]);
    assert.equal(await guard.checkSingleInstance(), true);
    assert.equal(guard.singleInstanceHeld(), true);
    assert.deepEqual(await guard.secondInstances(), []);
    // Now the other one cannot get it …
    assert.equal((await first.query("SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok", [guard.singleInstanceLockKey()])).rows[0].ok ? 1 : 0, 0);
    // … until this one stops.
    await guard.releaseSingleInstance();
    assert.equal((await first.query("SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok", [guard.singleInstanceLockKey()])).rows[0].ok ? 1 : 0, 1);
  } finally {
    await first.end();
  }
});

// The first start on a new, empty database: the guard's first check runs
// before the opening steps made flowplan_meta. It takes the lock and does
// not fail on the missing table (it logged "the check for a second
// instance failed relation "flowplan_meta" does not exist").
test("PostgreSQL: the first check on a database without flowplan_meta yet takes the lock and does not fail", { skip: !onPostgres && "needs PostgreSQL" }, async () => {
  const kept = process.env.FLOWPLAN_PG_SCHEMA;
  const fresh = `${kept || "public"}_new`.slice(0, 63);
  const admin = new pg.Client({ connectionString: postgresSessionUrl()! });
  await admin.connect();
  try {
    await admin.query(`CREATE SCHEMA "${fresh}"`);
    // A new session on the empty schema (its own lock key).
    await closeSession();
    process.env.FLOWPLAN_PG_SCHEMA = fresh;
    try {
      assert.equal(await guard.checkSingleInstance(), true);
      assert.equal(guard.singleInstanceHeld(), true);
    } finally {
      await guard.releaseSingleInstance();
      await closeSession();
      if (kept === undefined) delete process.env.FLOWPLAN_PG_SCHEMA;
      else process.env.FLOWPLAN_PG_SCHEMA = kept;
    }
  } finally {
    await admin.query(`DROP SCHEMA IF EXISTS "${fresh}" CASCADE`);
    await admin.end();
  }
});
