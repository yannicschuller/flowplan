// The security recorder works for an ordinary import caller on its own:
// a fresh process that imports only the safe fetch records a blocked
// internal fetch, and a fresh process that imports only the recorder
// opens an incident for repeated failed sign-ins – with no server
// instrumentation and no test-helper registration
// (tests/helpers/security-standalone-child.ts). Regression test for the
// registry cut reverted in this change, whose unregistered events were
// stored but never detected and whose blocked fetches were refused but
// never noted.
//
// The two cases are separate child processes on purpose. The blocked
// case must import the safe fetch and make its refused call before the
// recorder is imported anywhere in the process, and the data steps must
// be registered only lazily (imported by the database opening, as the
// test harness registers them): an eager data-steps load, and the
// opening steps themselves, reach the recorder as a side effect, which
// on the registry version registered the blocked-fetch note before the
// call and masked the missing event. The incident case imports the
// recorder first, on its own, so its detection cannot borrow the
// safe-fetch path either.
//
// Each child runs on its own SQLite database in a temporary data folder:
// the PostgreSQL settings of this test process (DATABASE_URL and friends,
// tests/helpers/postgres-backend.ts) are not inherited, and the folder is
// removed once the child has ended, however it ended.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

function assertChildIsolated() {
  const helper = readFileSync("tests/helpers/security-standalone-child.ts", "utf8");
  assert.ok(!helper.includes("security-" + "detect"), "the child must not load the detection rules itself");
  assert.ok(!helper.includes("cleanup"), "the child must not load the test helper");
  assert.ok(!helper.includes("instrumentation"), "the child must not load the server instrumentation");
  // Lazy data-step registration (the test harness's pattern): the data
  // steps module is imported inside the registered provider, which the
  // database opening runs – never eagerly at the top of the child.
  const registeredAt = helper.indexOf("registerDataSteps({");
  assert.ok(registeredAt >= 0, "the child must register the data steps lazily");
  assert.ok(
    helper.indexOf("modules/api/data-steps", registeredAt) > registeredAt,
    "the child must not import the data steps eagerly",
  );
  // The blocked case: inside its branch, the safe fetch is imported and
  // called before the recorder is imported, and the branch loads no
  // data-steps module at all.
  const blocked = helper.slice(helper.indexOf('mode === "blocked"'), helper.indexOf("} else {"));
  assert.ok(blocked.includes("modules/platform/safe-fetch"), "the blocked case must import the safe fetch");
  assert.ok(!blocked.includes("modules/api/data-steps"), "the blocked case must not load the data steps");
  const calledAt = blocked.indexOf('safeFetch("https://127.0.0.1/admin")');
  const recorderAt = blocked.indexOf("modules/auth/security-events");
  assert.ok(calledAt >= 0 && recorderAt > calledAt, "the blocked call must happen before the recorder is imported");
  // The incident case imports the recorder and never the safe fetch.
  const incident = helper.slice(helper.indexOf("} else {"));
  assert.ok(incident.includes("modules/auth/security-events"), "the incident case must import the recorder");
  assert.ok(!incident.includes("safe-fetch"), "the incident case must not import the safe fetch");
}

function checkResult<S extends z.ZodObject>(result: z.JSONType, schema: S): asserts result is z.JSONType & z.input<S> {
  schema.parse(result);
}

async function runStandaloneChild<S extends z.ZodObject>(mode: "blocked" | "incident", schema: S) {
  assertChildIsolated();
  const dir = mkdtempSync(join(tmpdir(), "flowplan-security-standalone-"));
  try {
    // A fresh process on a new SQLite database (tests/data-steps-registry.test.ts):
    // no PostgreSQL or other real database of this test process leaks in.
    const env: NodeJS.ProcessEnv = { ...process.env, FLOWPLAN_DATA_DIR: dir };
    delete env.DATABASE_URL;
    delete env.DATABASE_SESSION_URL;
    delete env.FLOWPLAN_PG_SCHEMA;
    const child = spawn(process.execPath, ["--import", "tsx", "tests/helpers/security-standalone-child.ts", mode], {
      cwd: resolve(import.meta.dirname, ".."),
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += String(chunk)));
    child.stderr.on("data", (chunk) => (err += String(chunk)));
    // Resolved only once the child has ended: on timeout it is killed first,
    // so the folder is removed in the finally below after the child is gone.
    const outcome = await new Promise<{ code: number | null; error?: Error; timedOut: boolean }>((resolvePromise) => {
      let settled = false;
      let timedOut = false;
      const finish = (code: number | null, error?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolvePromise({ code, error, timedOut });
      };
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, 110_000);
      let spawnError: Error | undefined;
      child.on("error", (error) => {
        // A process that is running anyway (a failed kill) still ends first:
        // the exit below settles, with this error attached.
        if (child.pid && child.exitCode === null && child.signalCode === null) {
          spawnError = error;
          child.kill("SIGKILL");
          return;
        }
        finish(null, error);
      });
      child.on("exit", (code) => finish(code, spawnError));
    });
    if (outcome.timedOut) throw new Error(`standalone child timed out\n${out}\n${err}`);
    if (outcome.error) throw outcome.error;
    assert.equal(outcome.code, 0, `standalone child failed\n${out}\n${err}`);
    const line = out.split("\n").find((l) => l.startsWith("standalone-result "));
    assert.ok(line, `no result line\n${out}\n${err}`);
    const result: z.JSONType = JSON.parse(line.slice("standalone-result ".length));
    checkResult(result, schema);
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a standalone safe fetch alone notes a blocked internal fetch", { timeout: 120_000 }, async () => {
  const result = await runStandaloneChild("blocked", z.object({ ssrf: z.number() }));
  assert.ok(result.ssrf >= 1, "the blocked internal fetch is a security event");
});

test("a standalone recorder import alone detects incidents", { timeout: 120_000 }, async () => {
  const result = await runStandaloneChild("incident", z.object({ incident: z.object({ rule: z.string(), count: z.number() }).nullable() }));
  assert.equal(result.incident?.rule, "brute_force_account");
});
