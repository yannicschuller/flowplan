// The worker threads are started through a registration, not an import, of
// the pool (modules/platform/job-worker-registry.ts): modules/api/job-worker-start.ts
// registers how to start modules/api/workers/job-worker.ts when it loads.
// Without that registration a job sent to the pool fails with an error that
// names the import; with it, the job runs in a real worker thread as before.
// Each case runs in a process of its own: this test process has the
// registration of tests/helpers/cleanup.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const NOT_REGISTERED =
  'The job worker is not registered: import "@/modules/api/job-worker-start" before jobs are sent to worker threads (it registers the worker entry; docs/architecture/modules.md, "Worker jobs").';

// A fresh process with two worker threads allowed: `code` after the pool is
// loaded; prints what `code` writes. A script file, not --eval: the worker
// threads inherit the process's flags, and --input-type fails there.
const ROOT = resolve(import.meta.dirname, "..");
function child(code: string) {
  const dir = mkdtempSync(join(tmpdir(), "flowplan-job-worker-registry-"));
  const env: NodeJS.ProcessEnv = { ...process.env, FLOWPLAN_DATA_DIR: dir, FLOWPLAN_WORKERS: "2" };
  delete env.DATABASE_URL;
  const file = join(dir, "child.mjs");
  try {
    writeFileSync(
      file,
      `const at = (path) => new URL(path, ${JSON.stringify(pathToFileURL(`${ROOT}/`).href)}).href;
const { offThread, workerPoolState, stopWorkers } = await import(at("modules/platform/worker-pool.ts"));
let here = 0;
const longText = "Hallo Welt\\n".repeat(2000);
${code}
await stopWorkers();`,
    );
    const out = execFileSync(process.execPath, ["--import", "tsx", file], {
      cwd: ROOT,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return JSON.parse(out.toString());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("worker jobs: without a registered job worker a job fails with the error that names the import, and nothing runs", () => {
  const out = child(`
const { registeredJobWorker } = await import(at("modules/platform/job-worker-registry.ts"));
let thrown = "";
try { registeredJobWorker(); } catch (error) { thrown = error.message; }
const errors = [];
for (const options of [{}, { ifFree: true }])
  await offThread("document.import", ["text", longText], async () => { here++; return null; }, options).then(() => errors.push(""), (error) => errors.push(error.message));
process.stdout.write(JSON.stringify({ thrown, errors, here, state: workerPoolState() }));
`);
  assert.equal(out.thrown, NOT_REGISTERED);
  assert.deepEqual(out.errors, [NOT_REGISTERED, NOT_REGISTERED]);
  assert.equal(out.here, 0);
  assert.equal(out.state.started, 0);
  assert.equal(out.state.broken, false);
});

test("worker jobs: with modules/api/job-worker-start.ts loaded a job runs in a worker thread, which loads the job list itself", () => {
  const out = child(`
await import(at("modules/api/job-worker-start.ts"));
const { importedDocument } = await import(at("modules/import-export/document-import.ts"));
const value = await offThread("document.import", ["text", longText], async () => { here++; return importedDocument("text", longText); });
const expected = importedDocument("text", longText);
process.stdout.write(JSON.stringify({ here, same: value.html === expected.html, state: value.state.length > 0, pool: workerPoolState() }));
`);
  assert.equal(out.here, 0);
  assert.equal(out.same, true);
  assert.equal(out.state, true);
  assert.equal(out.pool.started, 1);
  assert.equal(out.pool.completed, 1);
  assert.equal(out.pool.broken, false);
});

test("worker jobs: the test harness registers the job worker (tests/helpers/cleanup.mjs)", async () => {
  const { registeredJobWorker } = await import("../modules/platform/job-worker-registry");
  assert.ok(registeredJobWorker() instanceof Function);
});
