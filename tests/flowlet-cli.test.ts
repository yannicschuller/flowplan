// The Flowlet command line tool (#1318, sdk/flowlet-cli): its rules are the
// server's (dist is bundled from lib/ and current), a packed folder is what
// the server reads, "dev" answers this computer's page only, and the API
// token never shows in arguments, output or files.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { z } from "zod";
import { tcpAddress } from "./helpers/tcp-address";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-flowlet-cli-"));
const { flowletCliFiles } = await import("../scripts/flowlet-cli.mjs");
const { readBundle, bundleHash } = await import("../modules/flowlets/flowlet-bundle");
const { flowletPolicy } = await import("../modules/flowlets/flowlet-rules");
const { english } = await import("../sdk/flowlet-cli/build/english");
const { main } = await import("../sdk/flowlet-cli/src/cli.mjs");
const { dev } = await import("../sdk/flowlet-cli/src/dev.mjs");
const { check } = await import("../sdk/flowlet-cli/src/check.mjs");
const { publish, serverUrl } = await import("../sdk/flowlet-cli/src/publish.mjs");

const base = mkdtempSync(join(tmpdir(), "flowlet-cli-"));
const servers: Server[] = [];
after(() => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
  rmSync(base, { recursive: true, force: true });
});
let n = 0;
async function cli(args: string[], io: { env?: NodeJS.ProcessEnv } = {}) {
  const lines: string[] = [];
  const code = await main(args, { out: (l: string) => lines.push(l), err: (l: string) => lines.push(l), env: {}, ...io });
  return { code, text: lines.join("\n") };
}
async function fresh() {
  const dir = join(base, `f${++n}`);
  assert.equal((await cli(["init", dir, "--name", "Probe"])).code, 0);
  return dir;
}
const manifestOf = (dir: string) => JSON.parse(readFileSync(join(dir, "flowplan-plugin.json"), "utf8"));
const change = (dir: string, patch: z.core.$loose["in"]) => writeFileSync(join(dir, "flowplan-plugin.json"), JSON.stringify({ ...manifestOf(dir), ...patch }));

test("dist is bundled from the server's code and current (npm run regen)", async () => {
  for (const [path, text] of Object.entries(await flowletCliFiles())) assert.ok(readFileSync(path, "utf8") === text, `${path} is stale: npm run regen`);
  assert.equal(JSON.parse(readFileSync("sdk/flowlet-cli/package.json", "utf8")).private, true);
  assert.equal(JSON.parse(readFileSync("sdk/flowlet-cli/package.json", "utf8")).dependencies, undefined);
});

test("every message of the rules has its English", () => {
  const german: string[] = [];
  const collect = (file: string, pattern: RegExp) => {
    for (const m of readFileSync(file, "utf8").matchAll(pattern)) german.push(m[1].replace(/\$\{[^}]*\}/g, "x"));
  };
  collect("modules/flowlets/flowlet-rules.ts", /\bbad\([`"]([^`"]+)[`"]/g);
  collect("modules/flowlets/flowlet-values.ts", /return [`"]([^`"]+ [^`"]+)[`"]/g);
  // Up to the grants and bindings: only the manifest's own rules.
  const manifest = readFileSync("modules/shared/flowlet-manifest.ts", "utf8").split("// ---- Grants and approvals ----")[0];
  for (const m of manifest.matchAll(/(?:[,(] ?|message: )([`"])((?:(?!\1).)*[a-zäöü]\.?)\1\)?/g)) if (/^[A-ZÄÖÜ1]\S* .*|^Unbekannte /.test(m[2])) german.push(m[2].replace(/\$\{[^}]*\}/g, "x"));
  assert.ok(german.length > 25, String(german.length));
  for (const message of german) assert.notEqual(english(message), message, message);
});

test("init writes a Flowlet that passes, pack writes what the server reads", async () => {
  const dir = await fresh();
  const { errors, warnings, files } = check(dir);
  assert.deepEqual({ errors, warnings }, { errors: [], warnings: [] });
  const out = join(base, "probe.zip");
  assert.equal((await cli(["pack", dir, "--out", out])).code, 0);
  const bundle = await readBundle(readFileSync(out));
  assert.equal(bundle.manifest.name, "Probe");
  assert.deepEqual(Object.keys(bundle.manifest.actions), ["add", "reopen"]);
  assert.equal(bundle.hash, bundleHash(files));
  // The example of the documentation too, and never into a folder with files.
  assert.equal((await cli(["check", "examples/flowlet-tasks"])).code, 0);
  assert.equal((await cli(["init", dir])).code, 1);
});

test("check finds what the server refuses, and packs nothing broken", async () => {
  for (const [patch, message] of [
    [{ grants: ["records.delete"] }, /Unknown permission/],
    [{ manifestVersion: 1 }, /manifestVersion/],
    [{ entry: "../index.html" }, /entry/],
    [{ entry: "missing.html" }, /entry page is missing/],
    [{ events: { x: { name: "X" } }, grants: ["records.read", "records.create", "records.update"] }, /workflow\.trigger/],
  ] as const) {
    const dir = await fresh();
    change(dir, patch);
    const result = await cli(["pack", dir]);
    assert.equal(result.code, 1);
    assert.match(result.text, message);
    assert.equal(readdirSync(dir).some((f) => f.endsWith(".zip")), false);
  }
  const dir = await fresh();
  writeFileSync(join(dir, "run.exe"), "x");
  writeFileSync(join(dir, "extra.html"), '<script>alert(1)</script><p style="x" onclick="y"><script src="https://cdn.example/x.js"></script>');
  writeFileSync(join(dir, "more.js"), 'flowlet.emit("unknown", {}); eval("1")');
  const { errors, warnings } = check(dir);
  assert.match(errors.join(), /file type.*run\.exe/);
  for (const hint of [/inline <script>/, /style attributes/, /onclick/, /cdn\.example/, /"unknown" is not in the manifest/, /eval/]) assert.match(warnings.join("\n"), hint);
});

test("the hints skip comments and know every form of the script end tag", async () => {
  const dir = await fresh();
  writeFileSync(join(dir, "extra.html"), '<!-- <script>a()</script> --><p>x</p><!-- <p style="x"> ');
  assert.deepEqual(check(dir).warnings, []);
  writeFileSync(join(dir, "extra.html"), "<!-- a --><script>a()</script\t\n x>");
  assert.match(check(dir).warnings.join(), /inline <script>/);
});

test("hidden files, packages and links stay out of the bundle", async () => {
  const dir = await fresh();
  writeFileSync(join(dir, ".env"), "SECRET=1");
  mkdirSync(join(dir, "node_modules/x"), { recursive: true });
  writeFileSync(join(dir, "node_modules/x/index.js"), "");
  const outside = join(base, "outside.txt");
  writeFileSync(outside, "outside");
  symlinkSync(outside, join(dir, "link.txt"));
  symlinkSync(base, join(dir, "folder"));
  const { files, warnings } = check(dir);
  assert.deepEqual([...files.keys()].sort(), ["app.js", "flowplan-plugin.json", "index.html", "style.css"]);
  assert.match(warnings.join(), /link\.txt/);
});

// ---- dev ----

const get = (port: number, path: string, headers: Record<string, string> = {}, method = "GET") =>
  new Promise<{ status: number; headers: IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body }));
    });
    req.on("error", reject);
    req.end();
  });

test("dev: this computer and its own page only, nothing outside the folder", async () => {
  const dir = await fresh();
  writeFileSync(join(dir, ".env"), "SECRET=1");
  writeFileSync(join(base, "secret.txt"), "outside");
  symlinkSync(join(base, "secret.txt"), join(dir, "link.txt"));
  symlinkSync(base, join(dir, "folder"));
  const { server, base: ext } = await dev(dir, { port: 0 });
  servers.push(server);
  const { port, address } = tcpAddress(server.address());
  assert.equal(address, "127.0.0.1");
  const origin = `http://127.0.0.1:${port}`;
  const page = await get(port, "/");
  assert.equal(page.status, 200);
  assert.match(String(page.headers["content-security-policy"]), /frame-ancestors 'none'/);
  const state = JSON.parse((await get(port, "/state.json", { "sec-fetch-site": "same-origin" })).body);
  assert.equal(state.base, ext);
  assert.equal(state.manifest.name, "Probe");
  // The frame's files with the server's own policy.
  const entry = await get(port, `${ext}index.html`);
  assert.equal(entry.status, 200);
  const [, , id, version] = ext.split("/");
  assert.equal(entry.headers["content-security-policy"], flowletPolicy(origin, id, version, []));
  assert.match(String(entry.headers["content-security-policy"]), /sandbox allow-scripts/);
  assert.equal((await get(port, "/ext/sdk/1/flowlet.js")).status, 200);
  assert.equal((await get(port, `${ext}app.js`, { origin: "null", "sec-fetch-site": "cross-site" })).headers["access-control-allow-origin"], "null");

  // DNS rebinding, other origins, other ports of this computer.
  for (const path of ["/", "/state.json", "/host.js", `${ext}app.js`]) {
    assert.equal((await get(port, path, { host: "evil.example" })).status, 403, path);
    assert.equal((await get(port, path, { host: `evil.example:${port}` })).status, 403, path);
    assert.equal((await get(port, path, { origin: "https://evil.example" })).status, 403, path);
    assert.equal((await get(port, path, { origin: "http://127.0.0.1:1" })).status, 403, path);
  }
  for (const site of ["cross-site", "same-site"]) assert.equal((await get(port, "/state.json", { "sec-fetch-site": site })).status, 403);
  assert.equal((await get(port, "/state.json", { origin: "null" })).status, 403);
  assert.equal((await get(port, "/state.json")).headers["access-control-allow-origin"], undefined);
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) assert.equal((await get(port, "/", {}, method)).status, 405);

  // Path traversal, hidden files, links, another Flowlet's address.
  for (const path of ["../secret.txt", "..%2fsecret.txt", "%2e%2e/secret.txt", "%2e%2e%2fsecret.txt", "..%5csecret.txt", ".env", "%2eenv", "link.txt", "folder/secret.txt", "/etc/passwd", "%00", "%", "app.js/", "", "node_modules/x.js", "package.json"]) {
    const r = await get(port, ext + path);
    assert.ok([400, 404].includes(r.status), `${path}: ${r.status}`);
    assert.doesNotMatch(r.body, /outside|SECRET/);
  }
  assert.equal((await get(port, "/ext/x/y/app.js")).status, 404);
  assert.equal((await get(port, "/app.js")).status, 404);
});

// ---- publish ----

const TOKEN = `fp_${"t0ken".repeat(8)}`;
const workspace = "11111111-1111-4111-8111-111111111111";
const flowletId = "22222222-2222-4222-8222-222222222222";
type Seen = { url: string; auth?: string; form: FormData };
async function mock(answer: (seen: Seen) => { status: number; body?: unknown; location?: string }) {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const form = await new Response(Buffer.concat(chunks), { headers: { "content-type": req.headers["content-type"] || "" } }).formData().catch(() => new FormData());
      seen.push({ url: req.url!, auth: req.headers.authorization, form });
      const { status, body, location } = answer(seen.at(-1)!);
      res.writeHead(status, { "Content-Type": "application/json", ...(!!location && { Location: location }) });
      res.end(JSON.stringify(body ?? {}));
    });
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { seen, url: `http://127.0.0.1:${tcpAddress(server.address()).port}` };
}

test("publish uploads a new Flowlet, then its next version; the token is stored and shown nowhere", async () => {
  const dir = await fresh();
  const { seen, url } = await mock(({ form }) => ({ status: 200, body: { id: flowletId, created: !form.get("flowletId"), existed: false } }));
  const args = ["publish", dir, "--server", `${url}/some/page`, "--workspace", workspace];
  const first = await cli(args, { env: { FLOWPLAN_TOKEN: TOKEN } });
  assert.equal(first.code, 0, first.text);
  assert.equal(seen[0].url, "/api/flowlets");
  assert.equal(seen[0].auth, `Bearer ${TOKEN}`);
  assert.equal(seen[0].form.get("workspaceId"), workspace);
  assert.equal(seen[0].form.get("flowletId"), null);
  assert.equal((await readBundle(Buffer.from(await z.file().parse(seen[0].form.get("file")).arrayBuffer()))).manifest.name, "Probe");
  const second = await cli(["publish", dir, "--server", url], { env: { FLOWPLAN_TOKEN: TOKEN } });
  assert.equal(second.code, 0, second.text);
  assert.equal(seen[1].form.get("flowletId"), flowletId);
  assert.match(second.text, /Activate the new version/);
  assert.ok(existsSync(join(dir, ".flowlet.json")));
  for (const file of readdirSync(dir)) assert.ok(!readFileSync(join(dir, file), "utf8").includes(TOKEN), file);
  assert.ok(!first.text.includes(TOKEN) && !second.text.includes(TOKEN));
  // Asked for when it is not in the environment.
  const asked: string[] = [];
  await publish(dir, { server: url }, { env: {}, ask: async (q: string) => (asked.push(q), TOKEN) });
  assert.equal(asked.length, 1);
  // Nobody to ask: no terminal.
  const unattended = spawnSync(process.execPath, ["sdk/flowlet-cli/bin/flowlet.mjs", "publish", dir, "--server", url], { encoding: "utf8", input: "", env: { ...process.env, FLOWPLAN_TOKEN: "" } });
  assert.notEqual(unattended.status, 0);
  assert.match(unattended.stderr, /No token\. Set FLOWPLAN_TOKEN/);
});

test("a token on the command line is refused without repeating it", async () => {
  for (const args of [["publish", ".", "--token", TOKEN], ["publish", ".", `--token=${TOKEN}`], ["publish", ".", TOKEN], ["publish", "--api-token", "geheim"], [TOKEN]]) {
    const r = await cli(args);
    assert.equal(r.code, 2);
    assert.ok(!r.text.includes(TOKEN) && !r.text.includes("geheim"));
    assert.match(r.text, /never belongs on the command line/);
  }
  const typo = await cli(["publish", ".", "--tokne", "geheim"]);
  assert.equal(typo.code, 2);
  assert.ok(!typo.text.includes("geheim"));
});

test("the token goes only to the named server: HTTPS, no redirects, never one a file names", async () => {
  for (const bad of ["http://flowplan.example.com", "ftp://x.example", "https://user:pw@flowplan.example.com", "nonsense"]) assert.throws(() => serverUrl(bad));
  assert.equal(serverUrl("https://flowplan.example.com/path?x"), "https://flowplan.example.com");
  const dir = await fresh();
  const target = await mock(() => ({ status: 200, body: { id: flowletId } }));
  const redirecting = await mock(() => ({ status: 307, location: `${target.url}/api/flowlets` }));
  const env = { FLOWPLAN_TOKEN: TOKEN };
  await assert.rejects(publish(dir, { server: redirecting.url, workspace }, { env }));
  assert.equal(target.seen.length, 0);
  // A folder that brings a server along gets nothing sent there.
  writeFileSync(join(dir, ".flowlet.json"), JSON.stringify({ [target.url]: { workspace, flowlet: flowletId } }));
  await assert.rejects(publish(dir, {}, { env }), /Name the server/);
  assert.equal(target.seen.length, 0);
});

test("a server that repeats the token does not get it printed; refusals are shown", async () => {
  const dir = await fresh();
  const { url } = await mock(({ auth }) => ({ status: 403, body: { error: `no: ${auth}` } }));
  const r = await cli(["publish", dir, "--server", url, "--workspace", workspace], { env: { FLOWPLAN_TOKEN: TOKEN } });
  assert.equal(r.code, 1);
  assert.match(r.text, /403.*\[token\]/);
  assert.ok(!r.text.includes(TOKEN));
  assert.equal(existsSync(join(dir, ".flowlet.json")), false);
  // A broken Flowlet is not sent, and the token not asked for.
  change(dir, { grants: ["records.delete"] });
  await assert.rejects(publish(dir, { server: url, workspace }, { env: {}, ask: async () => assert.fail("asked") }), /problems/);
});

test("the tool runs on its own", () => {
  const r = spawnSync(process.execPath, ["sdk/flowlet-cli/bin/flowlet.mjs", "help"], { encoding: "utf8" });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /flowlet publish/);
});
