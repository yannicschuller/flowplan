// The server's start reaches its core through one import() only
// (modules/api/server-core.ts): every further one multiplies the paths the build
// works out, until it runs out of memory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-server-core-"));

// Small modules that never lead into the core.
const EARLY = ["mail-relay-install", "webdav-install", "proxy-auth-config", "node-web-storage", "restarts/log-file", "cluster/processes", "build-info", "restarts/tracker", "cluster/runtime", "db-driver/pool-stats", "runtime-metrics", "i18n-catalogs-server", "i18n", "data-steps", "job-worker-start", "cluster/config", "tls-trust", "request-context"];
const importsOf = (file: string) => [...readFileSync(file, "utf8").matchAll(/\bimport\("(\.[^"]+)"\)/g)].map((m) => m[1].replace(/^\.\/(modules\/(admin|api|auth|i18n|mail|platform|webdav)\/)?/, ""));

test("instrumentation.ts loads the core through modules/api/server-core.ts, everything else is small", () => {
  const found = importsOf("instrumentation.ts");
  assert.ok(found.includes("server-core"));
  assert.deepEqual(
    [...new Set(found)].filter((m) => m !== "server-core" && !EARLY.includes(m)),
    [],
    "timed jobs belong into modules/api/server-workers.ts, other parts of the server into modules/api/server-core.ts",
  );
  // The mail module stays below the api layer: it loads its own relay.
  assert.deepEqual(importsOf("modules/mail/mail-relay-install.ts"), ["mail-relay"]);
  // Types only: nothing of the server comes along with the methods of WebDAV.
  assert.doesNotMatch(readFileSync("modules/webdav/webdav-install.ts", "utf8"), /^import (?!type )|\bimport\(|\brequire\(/m);
  assert.deepEqual(importsOf("modules/api/server-core.ts"), []);
  assert.deepEqual(importsOf("modules/api/server-workers.ts"), []);
  assert.match(readFileSync("modules/api/server-core.ts", "utf8"), /^import "\.\/api";$/m);
});

test("loading the core does not open the database: the start does, after its checks", async () => {
  const core = await import("../modules/api/server-core");
  const { openingState } = await import("../modules/platform/db-driver");
  assert.equal(openingState().state, "pending");
  await core.startOpening();
  assert.equal(openingState().state, "done");
});
