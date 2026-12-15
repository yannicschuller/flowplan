// The data steps are registered, not imported, by the database's opening
// (modules/platform/data-steps-registry.ts): modules/api/data-steps.ts registers
// them when it loads. Without that registration every query of the process
// rejects with an error that names the import, also after a late
// registration; the opening reports it as failed and no step runs. Any other
// failure of the opening is logged and the queries go on.
// Each case runs in a process of its own: this test process has the
// registration of tests/helpers/cleanup.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const NOT_REGISTERED =
  'Data steps are not registered: import "@/modules/api/data-steps" before the database is opened (it registers them; docs/architecture/modules.md, "Data steps").';

// A fresh process on a new SQLite database: `code` after the database
// helpers are loaded; prints what `code` writes. `sqliteAll` reads the file
// without waiting for the opening.
function child(code: string) {
  const dir = mkdtempSync(join(tmpdir(), "flowplan-data-steps-registry-"));
  const env: NodeJS.ProcessEnv = { ...process.env, FLOWPLAN_DATA_DIR: dir };
  delete env.DATABASE_URL;
  const script = `
const { one, all, sqliteAll } = await import("./modules/platform/db.ts");
const { openingState } = await import("./modules/platform/db-driver/index.ts");
const failure = (error) => ({ message: error?.message, code: error?.code });
${code}`;
  try {
    const out = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
      cwd: resolve(import.meta.dirname, ".."),
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return JSON.parse(out.toString());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("data steps: without a registered provider every query on that database handle rejects with the error that names the import, also after a late registration", () => {
  const out = child(`
const { registeredDataSteps } = await import("./modules/platform/data-steps-registry.ts");
let thrown = {};
try { registeredDataSteps(); } catch (error) { thrown = failure(error); }
let first = null;
await one("SELECT 1").then(() => {}, (error) => { first = failure(error); });
const before = { opening: openingState(), done: sqliteAll("SELECT name FROM data_migrations").length };
let second = null;
await all("SELECT 1").then(() => {}, (error) => { second = failure(error); });
await import("./modules/api/data-steps.ts");
let after = null;
await one("SELECT 1 AS x").then((row) => { after = row; }, (error) => { after = failure(error); });
const done = sqliteAll("SELECT name FROM data_migrations").length;
process.stdout.write(JSON.stringify({ thrown, first, before, second, after, opening: openingState().state, done }));
`);
  assert.deepEqual(out.thrown, { message: NOT_REGISTERED, code: "DATA_STEPS_NOT_REGISTERED" });
  assert.deepEqual(out.first, out.thrown);
  assert.equal(out.before.opening.state, "failed");
  assert.equal(out.before.opening.error, NOT_REGISTERED);
  assert.equal(out.before.done, 0);
  assert.deepEqual(out.second, out.thrown);
  assert.deepEqual(out.after, out.thrown);
  assert.equal(out.opening, "failed");
  assert.equal(out.done, 0);
});

test("data steps: any other failure of the opening is logged, marks it failed, and the queries go on (its retries fail the same way)", () => {
  const out = child(`
// Simulate an opening failure with the normal storage services installed.
// Missing registration has its own (non-retryable) test.
const { registerDataSteps } = await import("./modules/platform/data-steps-registry.ts");
registerDataSteps({ runDataSteps: async () => {}, failedDataSteps: () => new Map() });
const { dbContext } = await import("./modules/platform/db-driver/context.ts");
let calls = 0;
dbContext.hooks.open = async () => { calls++; throw new Error("boom"); };
const logged = [];
console.error = (...args) => { logged.push(args.map((a) => a?.message ?? String(a)).join(" ")); };
const first = await one("SELECT 1 AS x");
const state = openingState();
const second = await all("SELECT 2 AS y");
process.stdout.write(JSON.stringify({ first, second, state: state.state, error: state.error, after: openingState().state, calls, logged }));
`);
  assert.deepEqual(out.first, { x: 1 });
  assert.deepEqual(out.second, [{ y: 2 }]);
  assert.equal(out.state, "failed");
  assert.equal(out.error, "boom");
  assert.equal(out.after, "failed");
  assert.ok(out.calls >= 1);
  assert.equal(out.logged.length, out.calls);
  for (const line of out.logged) assert.equal(line, "Database: opening steps failed boom");
});

// PostgreSQL not accepting connections yet when the app first queries it
// (the container started before its database, a database restart): the
// opening runs again after a short wait – by itself and on the next query –
// instead of staying failed until the process restarts (schema and data
// steps never applied, the instance never ready).
test("data steps: a failed opening is tried again after a short wait, without and with queries", () => {
  const out = child(`
// Simulate an opening failure with the normal storage services installed.
// Missing registration has its own (non-retryable) test.
const { registerDataSteps } = await import("./modules/platform/data-steps-registry.ts");
registerDataSteps({ runDataSteps: async () => {}, failedDataSteps: () => new Map() });
const { dbContext } = await import("./modules/platform/db-driver/context.ts");
let calls = 0;
dbContext.hooks.open = async () => { calls++; if (calls === 1) throw new Error("the database system is starting up"); };
console.error = () => {};
const first = await one("SELECT 1 AS x");
// No query until the retry is due: the timer runs it.
await new Promise((r) => setTimeout(r, 2600));
const byTimer = { state: openingState().state, calls };
const later = await one("SELECT 3 AS z");
process.stdout.write(JSON.stringify({ first, byTimer, later, calls }));
`);
  // The failed opening does not hold the query back.
  assert.deepEqual(out.first, { x: 1 });
  // The retry ran by itself, without a query, and succeeded.
  assert.deepEqual(out.byTimer, { state: "done", calls: 2 });
  assert.deepEqual(out.later, { z: 3 });
  assert.equal(out.calls, 2);
});

test("data steps: queries that start together before the registration all reject, none stays pending", () => {
  const out = child(`
const settled = await Promise.allSettled([one("SELECT 1"), all("SELECT 1"), one("SELECT 2")]);
process.stdout.write(JSON.stringify({ settled: settled.map((s) => s.status === "rejected" ? failure(s.reason) : s.status), opening: openingState().state }));
`);
  assert.equal(out.settled.length, 3);
  for (const s of out.settled) assert.deepEqual(s, { message: NOT_REGISTERED, code: "DATA_STEPS_NOT_REGISTERED" });
  assert.equal(out.opening, "failed");
});

test("data steps: with modules/api/data-steps.ts loaded every step runs at the opening, in its order", () => {
  const out = child(`
const { dataSteps, failedDataSteps } = await import("./modules/api/data-steps.ts");
await one("SELECT 1");
const done = await all("SELECT name FROM data_migrations ORDER BY rowid");
process.stdout.write(JSON.stringify({ opening: openingState().state, steps: dataSteps().map((s) => s.name), done: done.map((r) => r.name), failed: [...failedDataSteps().keys()] }));
`);
  assert.equal(out.opening, "done");
  // Upstream adds steps; at least the 22 of upstream 8bd47cba.
  assert.ok(out.steps.length >= 22, `only ${out.steps.length} data steps`);
  assert.deepEqual(out.done, out.steps);
  assert.deepEqual(out.failed, []);
});

test("data steps: the test harness registers them (tests/helpers/cleanup.mjs)", async () => {
  const { registeredDataSteps } = await import("../modules/platform/data-steps-registry");
  assert.ok(registeredDataSteps().runDataSteps instanceof Function);
});
