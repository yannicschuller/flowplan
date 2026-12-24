// One server of the browser specs' build (scripts/build-e2e.mjs) on an
// empty data directory: playwright.config.ts starts one per worker with
// TEST_SERVERS=n (PORT, FLOWPLAN_DATA_DIR and APP_URL from there). Its log
// goes to a file next to the data directory (<data dir>.log), for CI to show
// when a spec failed.
// Usage: PORT=3800 FLOWPLAN_DATA_DIR=/tmp/flowplan-inline-e2e.x node scripts/e2e-server.mjs
// FLOWPLAN_PROCESSES=3 runs it as three processes behind the port
// (scripts/processes.mjs), as the image does with that setting.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

const root = process.cwd();
const app = join(root, "dist-e2e");
const data = process.env.FLOWPLAN_DATA_DIR;
const port = process.env.PORT;
if (!data || !port) {
  console.error("PORT and FLOWPLAN_DATA_DIR are required.");
  process.exit(2);
}
if (!existsSync(join(app, "server.js"))) {
  console.error("No build for the browser specs – run `node scripts/build-e2e.mjs` first.");
  process.exit(2);
}
rmSync(data, { recursive: true, force: true });
mkdirSync(data, { recursive: true });
const log = openSync(`${data}.log`, "w");
// A local stand-in for GitHub's Releases API (modules/admin/update-check.ts): the
// server never asks GitHub itself. It answers with <data dir>.release.json
// when a spec wrote one (404 otherwise) and notes each request's path and
// headers in <data dir>.release-requests.jsonl (update-notice.spec.ts).
const releaseFile = `${data}.release.json`;
const releaseLog = `${data}.release-requests.jsonl`;
rmSync(releaseFile, { force: true });
rmSync(releaseLog, { force: true });
const releases = createServer((req, res) => {
  appendFileSync(releaseLog, JSON.stringify({ url: req.url, headers: req.headers }) + "\n");
  const body = existsSync(releaseFile) ? readFileSync(releaseFile, "utf8") : "";
  res.writeHead(body ? 200 : 404, { "Content-Type": "application/json" });
  res.end(body || '{"message":"Not Found"}');
});
await new Promise((resolve) => releases.listen(0, "127.0.0.1", resolve));
const releasesUrl = `http://127.0.0.1:${releases.address().port}/repos/yannicschuller/flowplan/releases/latest`;
const origin = `http://127.0.0.1:${port}`;
const several = !["", "1"].includes(String(process.env.FLOWPLAN_PROCESSES ?? "").trim());
const child = spawn(process.execPath, several ? [join(root, "scripts/processes.mjs"), "server.js"] : ["server.js"], {
  cwd: app,
  env: {
    ...process.env,
    NODE_ENV: "production",
    HOSTNAME: "127.0.0.1",
    PORT: port,
    APP_URL: process.env.APP_URL || origin,
    FLOWPLAN_DATA_DIR: data,
    // The runtime half of the demo sign-in's switch (modules/platform/e2e-build.ts).
    FLOWPLAN_E2E_DEMO: "1",
    // German for the specs (scripts/build-e2e.mjs; modules/i18n/i18n.ts).
    NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES: process.env.NEXT_PUBLIC_FLOWPLAN_TEST_LOCALES ?? "de",
    // The mail client's fake servers (tests/browser/mail.spec.ts): these
    // made-up hosts go to local ports through the relay – honoured only by
    // this build (modules/mail/mail-relay.ts e2eMailRoutes).
    FLOWPLAN_E2E_MAIL_RELAY: readFileSync(join(root, "tests/fixtures/mail/e2e-hosts.json"), "utf8"),
    // The update check asks the stand-in above, never GitHub.
    FLOWPLAN_UPDATE_URL: process.env.FLOWPLAN_UPDATE_URL || releasesUrl,
    // The BookStack import's spec asks a mock on 127.0.0.1 (#329).
    FLOWPLAN_IMPORT_ALLOW_PRIVATE: "true",
    // The CalDAV calendar sync's spec connects to a mock on 127.0.0.1 (#460).
    FLOWPLAN_CALDAV_ALLOW_PRIVATE: "true",
    // The office editing spec has its office server on 127.0.0.1 (#1664).
    OFFICE_ALLOW_PRIVATE: "true",
    // Idle connections stay open for 65 s instead of Node's 5 s. The specs'
    // API requests (page.request) reuse connections; one sent just as the
    // server closed its connection after 5 s idle failed with "read
    // ECONNRESET" (page-tabs.spec.ts in CI, a busy runner). No spec's
    // request context sits idle that long. Read by the standalone server.
    KEEP_ALIVE_TIMEOUT: process.env.KEEP_ALIVE_TIMEOUT || "65000",
  },
  stdio: ["ignore", log, log],
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
