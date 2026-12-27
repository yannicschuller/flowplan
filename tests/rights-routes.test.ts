// No address of the API without a check of its rights: every pattern with a
// handler of its own (app/api/[...path]/route.ts) and every branch of the
// general handler stands in a table of tests/rights/routes-*.ts, or below
// with the reason why it cannot. A new address is added to the table of its
// area; the kinds of cases are explained in tests/rights/routes-common.ts.
import "./rights/routes-content";
import { test } from "node:test";
import assert from "node:assert/strict";
import { appRoutes } from "./rights/routes-apps";
import { deviceRoutes } from "./rights/routes-devices";
import { linkRoutes } from "./rights/routes-links";
import { listRoutes } from "./rights/routes-lists";
import { pageRoutes } from "./rights/routes-pages";
import { postRoutes } from "./rights/routes-posts";
import { singleRoutes } from "./rights/routes-single";
import { answeredBy, branches, patterns } from "./rights/routes-source";
import { writeRoutes } from "./rights/routes-writes";

const tables = { appRoutes, deviceRoutes, linkRoutes, listRoutes, pageRoutes, postRoutes, singleRoutes, writeRoutes };
const keys = Object.values(tables).flatMap((table) => Object.keys(table));

const EXCEPTIONS: Record<string, string> = {
  "GET auth/[action]": "signing in itself: there is no role yet; tests/auth*.test.ts",
  "POST auth/[action]": "signing in itself: there is no role yet; tests/auth*.test.ts",
};
// Branches of the general handler that no address reaches any more.
const SHADOWED: [string, string][] = [["GET share/x/files/y", "share/[token]/files/[fileId]"]];

test("the source is read completely", () => {
  assert.ok(patterns.length >= 130, `only ${patterns.length} patterns found`);
  assert.ok(branches.length >= 220, `only ${branches.length} branches found`);
  for (const { pattern, methods } of patterns) assert.ok(methods.length, `no method found in app/api/${pattern}/handler.ts: change tests/rights/routes-source.ts with it`);
});

test("every address of the API stands in a table", () => {
  const covered = new Set(keys.flatMap(answeredBy));
  for (const [key, pattern] of SHADOWED) {
    const [method, address] = key.split(" ");
    assert.deepEqual(answeredBy(key), [`GET ${pattern}`]);
    for (const b of branches) if (b.method === method && b.certain && b.answers(address.split("/")) && b.label.includes('"share"')) covered.add(b.label);
  }
  const all = [...patterns.flatMap(({ pattern, methods }) => methods.map((m) => `${m} ${pattern}`)), ...branches.map((b) => b.label)];
  const missing = all.filter((one) => !covered.has(one) && !(one in EXCEPTIONS));
  assert.deepEqual(missing, [], "These addresses have no case in tests/rights/routes-*.ts: say there who may call them (see tests/rights/routes-common.ts)");
  for (const one of Object.keys(EXCEPTIONS)) {
    assert.ok(all.includes(one), `${one} is an exception, but no address`);
    assert.ok(!covered.has(one), `${one} is an exception and stands in a table`);
  }
});

test("every case asks an address that exists, once", () => {
  assert.deepEqual(keys.filter((key) => !answeredBy(key).length), []);
  assert.deepEqual(keys.filter((key, i) => keys.indexOf(key) !== i), []);
});
