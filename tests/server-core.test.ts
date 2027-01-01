// The server's start reaches its core through one import() only
// (lib/server-core.ts): every further one multiplies the paths the build
// works out, until it runs out of memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-server-core-"));

// Small modules that never lead into the core.
const EARLY = ["mail-relay-install", "webdav-install", "body-length", "proxy-auth-config", "node-web-storage", "restarts/log-file", "cluster/processes", "build-info", "restarts/tracker", "cluster/runtime", "db-driver/pool-stats", "runtime-metrics", "i18n-catalogs-server", "cluster/config", "tls-trust", "request-context"];
const importsOf = (file: string) => [...readFileSync(file, "utf8").matchAll(/\bimport\("(\.[^"]+)"\)/g)].map((m) => m[1].replace(/^\.\/(lib\/)?/, ""));

test("instrumentation.ts loads the core through lib/server-core.ts, everything else is small", () => {
  const found = importsOf("instrumentation.ts");
  assert.ok(found.includes("server-core"));
  assert.deepEqual(
    [...new Set(found)].filter((m) => m !== "server-core" && !EARLY.includes(m)),
    [],
    "timed jobs belong into lib/server-workers.ts, other parts of the server into lib/server-core.ts",
  );
  assert.deepEqual(importsOf("lib/mail-relay-install.ts"), ["server-core"]);
  // Types only: nothing of the server comes along with the methods of WebDAV.
  assert.doesNotMatch(readFileSync("lib/webdav-install.ts", "utf8"), /^import (?!type )|\bimport\(|\brequire\(/m);
  assert.deepEqual(importsOf("lib/server-core.ts"), []);
  assert.deepEqual(importsOf("lib/server-workers.ts"), []);
  assert.match(readFileSync("lib/server-core.ts", "utf8"), /^import "\.\/api";$/m);
});

test("loading the core does not open the database: the start does, after its checks", async () => {
  const core = await import("../lib/server-core");
  const { openingState } = await import("../lib/db-driver");
  assert.equal(openingState().state, "pending");
  await core.startOpening();
  assert.equal(openingState().state, "done");
});
