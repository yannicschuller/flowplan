// GET /api/server-errors (lib/server-errors.ts): the collected server errors
// for an outside monitoring tool – who gets them, the hours, and that
// nothing about persons or workspaces leaves the instance.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-server-errors-"));
process.env.FLOWPLAN_VERSION = "0.18.0";
delete process.env.FLOWPLAN_METRICS_TOKEN;
const details = await import("../lib/error-details");
const { exportMessage, exportRoute, hoursParam, serverErrors } = await import("../lib/server-errors");
const { GET } = await import("../app/api/server-errors/handler");

const TOKEN = "metrics-token-0123456789";
const HOUR = 3_600_000;
const ask = (query = "", token: string | null = TOKEN) => GET(new Request(`https://flowplan.example.test/api/server-errors${query}`, { headers: token ? { authorization: `Bearer ${token}` } : {} }));

test("404 without the variable (or with a short one), 401 for a wrong or missing token", async () => {
  assert.equal((await ask()).status, 404);
  process.env.FLOWPLAN_METRICS_TOKEN = "short";
  assert.equal((await ask("", "short")).status, 404);
  process.env.FLOWPLAN_METRICS_TOKEN = TOKEN;
  for (const token of [null, "metrics-token-9876543210", "nope"]) {
    const r = await ask("?hours=0", token);
    assert.equal(r.status, 401);
    assert.equal(r.headers.get("www-authenticate"), "Bearer");
    assert.deepEqual(Object.keys(await r.json()), ["error"]);
  }
  const r = await ask();
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.deepEqual(await r.json(), { version: "0.18.0", hours: 24, errors: [], upstream: [] });
});

test("hours: whole numbers from 1 to 336, 24 by default", async () => {
  process.env.FLOWPLAN_METRICS_TOKEN = TOKEN;
  assert.equal(hoursParam(null), 24);
  for (const good of [1, 48, 336]) assert.equal((await (await ask(`?hours=${good}`)).json()).hours, good);
  for (const bad of ["0", "337", "-1", "1.5", "", "abc", "1e2", "024", "%2024", "9999"]) {
    const r = await ask(`?hours=${bad}`);
    assert.equal(r.status, 400, bad);
    assert.equal(r.headers.get("cache-control"), "no-store");
  }
});

test("the fields, the count within the window, newest first", async () => {
  await details.clearErrorDetails();
  const now = Date.now();
  const error = new TypeError("x.rows is not iterable");
  const capture = (at: number, action = "row.update") => details.captureError({ method: "POST", route: "POST /api/command", action, status: 500, requestId: "reqAbcd1234", role: "admin", error, at });
  capture(now - 100 * HOUR);
  capture(now - 30 * HOUR);
  capture(now - 2 * HOUR);
  capture(now - 60_000);
  capture(now - 40 * HOUR, "page.create");
  details.captureUpstream({ route: "POST /api/ai/run", action: "ai.run", service: "ai", host: "api.openai.com", status: 502, message: "Der KI-Anbieter meldet einen Fehler (HTTP 503).", at: now - HOUR });
  const day = await serverErrors(24, now);
  assert.equal(day.errors.length, 1);
  const [e] = day.errors;
  assert.deepEqual(Object.keys(e), ["id", "kind", "route", "command", "name", "message", "status", "count", "first", "last", "frames"]);
  assert.match(e.id, /^[0-9a-f]{20}$/);
  assert.deepEqual([e.kind, e.route, e.command, e.name, e.message, e.status, e.count], ["request", "POST /api/command", "row.update", "TypeError", "x.rows is not iterable", 500, 2]);
  assert.equal(e.first, new Date(now - 100 * HOUR).toISOString());
  assert.equal(e.last, new Date(now - 60_000).toISOString());
  assert.deepEqual(Object.keys(e.frames[0]), ["file", "function", "line"]);
  assert.equal(e.frames[0].file, "tests/server-errors-api.test.ts");
  assert.deepEqual(day.upstream, [
    { place: "POST /api/ai/run · ai.run", service: "ai", host: "api.openai.com", status: 502, message: "Der KI-Anbieter meldet einen Fehler (HTTP 503).", count: 1, first: new Date(now - HOUR).toISOString(), last: new Date(now - HOUR).toISOString() },
  ]);
  assert.deepEqual((await serverErrors(1, now)).errors.map((g) => g.count), [1]);
  assert.deepEqual((await serverErrors(48, now)).errors.map((g) => [g.command, g.count]), [["row.update", 3], ["page.create", 1]]);
  assert.deepEqual((await serverErrors(336, now)).errors.map((g) => g.count), [4, 1]);
  // The page of the administrators counts as before.
  const view = await details.errorDetails(now, "24h");
  assert.deepEqual([view.total, view.groups.map((g) => g.inRange)], [2, [2, 0]]);
});

test("nothing about persons or workspaces, no request ids, roles or private hosts", async () => {
  process.env.FLOWPLAN_METRICS_TOKEN = TOKEN;
  await details.clearErrorDetails();
  let json: unknown;
  try {
    JSON.parse('{"name":"Anna Berg" "x"}');
  } catch (e) {
    json = e;
  }
  const named = new Error("x");
  named.name = "Anna Berg failed";
  const errors: [string, unknown][] = [
    ["GET /api/webdav/marketing/vertraege", json],
    ["GET /api/share/annaberg/files", new Error("Seite „Kündigung Anna Berg“ in Arbeitsbereich 'Kanzlei Berg' fehlt")],
    ["worker issue-sync", new Error("getaddrinfo ENOTFOUND bergnas")],
    ["job import", new Error("ENOENT: no such file, open kanzlei/berg.xlsx, anna.berg@example.org, workspace 550e8400-e29b-41d4-a716-446655440000, +49 171 5550199")],
    ["GET /api/pages/:id", named],
  ];
  for (const [route, error] of errors) details.captureError({ method: "GET", route, status: 500, requestId: "reqAbcd1234", role: "admin", error });
  details.captureUpstream({ route: "worker issue-sync", service: "git", host: "git.kanzlei-berg.software", status: 502, message: "Die API unter git.kanzlei-berg.software:8443 ist nicht erreichbar." });
  details.captureUpstream({ route: "GET /api/related", service: "smtp", host: "bergnas", status: 502, message: "bergnas antwortet nicht: <Anna Berg>" });
  const r = await ask();
  const text = await r.text();
  for (const leak of ["anna", "berg", "kanzlei", "kündigung", "vertraege", "marketing", "550e8400", "5550199", "reqAbcd1234", "admin", "occurrences"]) assert.ok(!text.toLowerCase().includes(leak.toLowerCase()), `${leak} in ${text}`);
  const body = JSON.parse(text) as Awaited<ReturnType<typeof serverErrors>>;
  assert.equal(body.errors.length, errors.length);
  assert.ok(body.errors.some((e) => e.message === "getaddrinfo ENOTFOUND [host]"));
  assert.ok(body.errors.some((e) => e.name === "SyntaxError" && /is not valid JSON|in JSON at position N/.test(e.message)));
  assert.deepEqual(body.upstream.map((u) => u.host), [null, null]);
});

test("the wording of a message stays readable", () => {
  for (const same of ["e.map is not a function", "GitHub answered with HTTP 502.", "canceling statement due to statement timeout", ""]) assert.equal(exportMessage(same), same);
  assert.equal(exportMessage("Cannot read properties of undefined (reading 'title')"), 'Cannot read properties of undefined (reading "…")');
  assert.equal(exportMessage("connect ECONNREFUSED [IP]:5432"), "connect ECONNREFUSED [IP]:N");
  assert.equal(exportRoute("POST /api/share/:id/unlock"), "POST /api/share/:id/unlock");
  assert.equal(exportRoute("GET /api/pages/:id/ink"), "GET /api/pages/:id/ink");
});

test("at most 100 of each", async () => {
  await details.clearErrorDetails();
  const now = Date.now();
  for (let i = 0; i < 105; i++) {
    details.captureError({ route: "POST /api/command", action: `act.n${i}`, status: 500, at: now - i * 1000 });
    details.captureUpstream({ route: "POST /api/command", action: `act.n${i}`, service: "ai", status: 502, at: now - i * 1000 });
  }
  const all = await serverErrors(24, now);
  assert.equal(all.errors.length, 100);
  assert.equal(all.upstream.length, 100);
  assert.equal(all.errors[0].command, "act.n0");
  assert.equal(all.errors[99].command, "act.n99");
  assert.equal(all.upstream[0].place, "POST /api/command · act.n0");
});
