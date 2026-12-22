// Settings that open fast (perf/settings-quick): the administration's
// summary and the monitoring's polled views answer without waiting for the
// push relay's live check or the daily question to GitHub (both run in the
// background), the polled views carry an ETag and answer an unchanged poll
// with 304, and the client parts keep their promises – every section's code
// can be loaded ahead, the account page no longer carries Yjs, the users'
// live activity pauses in a hidden tab, and the settings' contexts are
// memoised.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-settings-load-speed-"));
delete process.env.PUSH_RELAY;
delete process.env.FLOWPLAN_UPDATE_CHECK;

// A relay and an instance that answer only after three seconds.
const SLOW_MS = 3000;
const servers: Server[] = [];
async function slowServer() {
  const server = createServer((req, res) => {
    req.resume();
    const timer = setTimeout(() => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
    }, SLOW_MS);
    res.on("close", () => clearTimeout(timer));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const address = server.address();
  assert.ok(address instanceof Object);
  return `http://127.0.0.1:${address.port}`;
}
process.env.PUSH_RELAY_URL = await slowServer();
const APP = await slowServer();
process.env.APP_URL = APP;
after(() => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
});

const { inRequestScope } = await import("./helpers/next-request");
const { run, id } = await import("../modules/platform/db");
const { createSession, cookieName, adminGroup } = await import("../modules/auth/auth");
const { relaySetup } = await import("../modules/notifications/push-status");
const summary = await import("../app/api/admin/summary/handler");
const monitoring = await import("../app/api/admin/monitoring/handler");

const uid = id();
await run("INSERT INTO users(id,subject,name,email) VALUES(?,?,?,?)", uid, uid, "Ada", "ada@example.test");
const token = (await createSession(uid, [adminGroup()], undefined, {}, new Headers())).token;

async function get(handler: { GET: (req: Request) => Promise<Response> }, path: string, headers: Record<string, string> = {}) {
  const req = new Request(`${APP}${path}`, { headers: { cookie: `${cookieName}=${token}`, ...headers } });
  const started = performance.now();
  const { value } = await inRequestScope(req, () => handler.GET(req));
  return { res: value, ms: performance.now() - started };
}

test("the relay is on and slow in this test", () => {
  const relay = relaySetup();
  assert.equal(relay.enabled, true);
});

test("the summary answers without waiting for the relay's check (it took up to 1.5 s)", async () => {
  const { res, ms } = await get(summary, "/api/admin/summary");
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.push, "the push tile is there, with what is known");
  assert.ok(ms < 1000, `answered in ${Math.round(ms)} ms`);
});

test("the monitoring's overview tab answers without waiting for the relay's check (it took up to 1 s)", async () => {
  const { res, ms } = await get(monitoring, "/api/admin/monitoring?view=overview");
  assert.equal(res.status, 200);
  assert.ok(ms < 800, `answered in ${Math.round(ms)} ms`);
});

test("the live strip of the start page has an ETag and answers an unchanged poll with 304", async () => {
  const first = await get(monitoring, "/api/admin/monitoring?view=live&range=24h");
  assert.equal(first.res.status, 200);
  const tag = first.res.headers.get("ETag");
  assert.match(tag || "", /^W\/"/);
  const body = await first.res.json();
  assert.ok(Number.isFinite(body.at));
  // The moment of the answer is not part of the tag: within the same
  // minute's figures the next poll is a 304 without a body.
  const second = await get(monitoring, "/api/admin/monitoring?view=live&range=24h", { "if-none-match": tag! });
  assert.equal(second.res.status, 304);
  assert.equal(await second.res.text(), "");
  const other = await get(monitoring, "/api/admin/monitoring?view=live&range=24h", { "if-none-match": 'W/"other"' });
  assert.equal(other.res.status, 200);
});

const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("every section's code can be loaded ahead, from the same import as the section", () => {
  const registry = source("modules/settings/ui/registry.tsx");
  const imports = new Map([...registry.matchAll(/const (\w+) = dynamic\(\(\) => loadView\(\(\) => import\("([^"]+)"\)/g)].map((m) => [m[1], m[2]]));
  const preload = registry.slice(registry.indexOf("const PRELOAD"));
  for (const [area, block] of [
    ["settings", "USER_COMPONENTS"],
    ["admin", "ADMIN_COMPONENTS"],
  ]) {
    const body = registry.slice(registry.indexOf(`const ${block}`), registry.indexOf("} satisfies", registry.indexOf(`const ${block}`)));
    const entries = [...body.matchAll(/^\s+(\w+): (\w+),$/gm)];
    assert.ok(entries.length > 10, block);
    for (const [, sid, component] of entries) assert.ok(preload.includes(`"${area}/${sid}": () => import("${imports.get(component)}")`), `${area}/${sid}`);
  }
});

test("the account page loads Yjs only to read an encrypted page, and its lower cards with their own chunks", () => {
  const emergency = source("modules/auth/ui/emergency-access.tsx");
  assert.doesNotMatch(emergency, /^import .* from "(yjs|y-prosemirror)";$/m);
  assert.match(emergency, /import\("yjs"\)/);
  const account = source("modules/settings/ui/user/account.tsx");
  for (const name of ["emergency-access", "dead-man-switch"]) {
    assert.doesNotMatch(account, new RegExp(`^import .* from "@/modules/auth/ui/${name}";$`, "m"), name);
    assert.match(account, new RegExp(`import\\("@/modules/auth/ui/${name}"\\)`), name);
  }
});

test("the users' live activity pauses while the tab is hidden", () => {
  const users = source("modules/settings/ui/admin/users.tsx");
  const fn = users.slice(users.indexOf("function useLiveActivity"), users.indexOf("return live;", users.indexOf("function useLiveActivity")));
  assert.match(fn, /visibilitychange/);
  assert.match(fn, /visibilityState === "visible"/);
});

test("the settings' contexts are memoised and the settings render again only with new props", () => {
  assert.match(source("modules/settings/ui/user-context.tsx"), /const value = useMemo\(/);
  assert.match(source("modules/settings/ui/admin-context.tsx"), /const value = useMemo\(/);
  const settings = source("modules/settings/ui/settings.tsx");
  assert.match(settings, /export default memo\(function Settings/);
  const app = source("modules/app-shell/ui/workspace-app.tsx");
  const element = app.slice(app.indexOf("<Settings\n"), app.indexOf("/>", app.indexOf("<Settings\n")));
  // No callback written inline: each would be new with every render.
  assert.doesNotMatch(element, /=>/);
});
