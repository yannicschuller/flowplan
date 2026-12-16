// The API's one catch-all route (app/api/[...path]/route.ts, modules/platform/api-routes.ts):
// every handler under app/api is in its table, and the table retains the
// matching, decoding and method contract captured before migration.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { apiRoutes, matchApiRoute, routeMethod, type RouteParams } from "../modules/platform/api-routes";

// Captured from the previous runtime's getSortedRoutes, getRouteRegex and
// getRouteMatcher for all handlers, optional suffixes and near misses.
const contract: { order: string[]; cases: Record<string, [string, RouteParams] | null> } =
  JSON.parse(readFileSync("tests/fixtures/api-routes.json", "utf8"));

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const dispatcher = readFileSync("app/api/[...path]/route.ts", "utf8");
// The patterns in the dispatcher's table, in its order.
const table = [...dispatcher.matchAll(/^\s+\["([^"]+)", (\w+)\],$/gm)].map((m) => ({ pattern: m[1], name: m[2] }));
const handlers = walk("app/api")
  .filter((f) => f.endsWith("/handler.ts"))
  .map((f) => f.replace(/^app\/api\//, "").replace(/\/handler\.ts$/, ""))
  .filter((p) => p !== "[...path]");

test("app/api has one route file, and its table names every handler under the pattern of its folder", () => {
  assert.deepEqual(
    walk("app/api").filter((f) => /\/route\.[jt]sx?$/.test(f)),
    ["app/api/[...path]/route.ts"],
    "a route file under app/api is a server entry of its own again – make it a handler.ts and add it to the table",
  );
  assert.ok(table.length > 50);
  assert.deepEqual(table.map((t) => t.pattern).sort(), [...handlers].sort());
  for (const { pattern, name } of table)
    assert.ok(dispatcher.includes(`import * as ${name} from "../${pattern}/handler";`), `${pattern} imports its own handler`);
});

test("the table keeps route precedence and matches the captured addresses and parameters", () => {
  const routes = apiRoutes(handlers.map((pattern) => [pattern, {}]));
  assert.deepEqual(routes.map((route) => route.pattern), contract.order);
  for (const [sample, expected] of Object.entries(contract.cases)) {
    const hit = matchApiRoute(routes, sample.split("/"));
    assert.deepEqual(hit && [hit.route.pattern, hit.params], expected, "/api/" + sample);
  }
});

test("methods keep explicit handlers, HEAD falls back to GET, OPTIONS lists Allow, others return 405", async () => {
  const GET = () => new Response("get");
  const POST = () => new Response("post");
  const HEAD = () => new Response("head");
  const OPTIONS = () => new Response("options");
  const cases: [Partial<Record<string, () => Response>>, string][] = [
    [{ GET }, "GET, HEAD, OPTIONS"],
    [{ POST }, "OPTIONS, POST"],
    [{ GET, POST }, "GET, HEAD, OPTIONS, POST"],
    [{ GET, HEAD }, "GET, HEAD, OPTIONS"],
    [{ GET, OPTIONS }, ""],
    [{ POST, DELETE: POST, PUT: POST }, "DELETE, OPTIONS, POST, PUT"],
    [{}, "OPTIONS"],
  ];
  for (const [module, allow] of cases) {
    for (const method of ["GET", "HEAD", "OPTIONS", "POST", "PUT", "DELETE", "PATCH", "PROPFIND"]) {
      const actual = await routeMethod(module, method)(new Request("http://localhost/api/test"), { params: Promise.resolve({}) });
      const handler = module[method] ?? (method === "HEAD" ? module.GET : undefined);
      const implicitOptions = method === "OPTIONS" && !handler;
      assert.equal(actual.status, handler ? 200 : implicitOptions ? 204 : 405, method);
      assert.equal(actual.headers.get("allow"), implicitOptions ? allow : null, method);
      assert.equal(await actual.text(), handler ? await handler().text() : "", method);
    }
  }
});

test("two handlers for the same addresses are refused", () => {
  assert.throws(() => apiRoutes([["a/[x]", {}], ["a/[y]", {}]]), /match the same addresses/);
  assert.throws(() => apiRoutes([["a/[...x]/b", {}]]), /last segment/);
});

test("handlers don't rely on framework route segment options", () => {
  for (const pattern of [...handlers, "[...path]"]) {
    const source = readFileSync(`app/api/${pattern}/handler.ts`, "utf8");
    assert.doesNotMatch(source, /^export const (runtime|dynamic|dynamicParams|revalidate|fetchCache|preferredRegion|maxDuration|experimental_ppr)\b/m, pattern);
  }
});
