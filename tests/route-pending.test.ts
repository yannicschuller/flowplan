// The placeholder before the first paint (modules/app-shell/route-pending.ts): the script
// in <head> marks the same places as routePendingFor(), the start page and
// what opens over it stay unmarked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";
import { ROUTE_PENDING_ATTRIBUTE, ROUTE_PENDING_SCRIPT, ROUTE_VARIANT_ATTRIBUTE, routePendingFor, routeVariantFor } from "../modules/app-shell/route-pending";
import { PAGE_VARIANT_KEY } from "../modules/app-shell/page-skeleton";

const ID = "0b9c6a4e-3f1d-4c55-9b8e-6f0a1d2c3b4a";
const FRAGMENTS: [string, string | null][] = [
  ["", null],
  ["home", null],
  ["search", null],
  ["new", null],
  ["capture", null],
  [`workspace=${ID}`, null],
  ["search=Notizen", null],
  ["homework", null],
  [`page=${ID}`, "page"],
  [`page=${ID}&row=${ID}`, "page"],
  ["settings", "settings"],
  ["settings/appearance", "settings"],
  ["admin", "settings"],
  ["admin/workspaces", "settings"],
  ["administration", null],
  ["inbox", "list"],
  ["tasks", "list"],
  ["trash", "list"],
  [`tags/${ID}`, "list"],
  [`collection/${ID}`, "list"],
  [`library/${ID}`, "list"],
];

function runScriptAttributes(fragment: string, session?: Record<string, string>) {
  const attributes = new Map<string, string>();
  runInNewContext(ROUTE_PENDING_SCRIPT, {
    location: { hash: fragment ? `#${fragment}` : "" },
    document: { documentElement: { setAttribute: (name: string, value: string) => attributes.set(name, value) } },
    ...(!!session && { sessionStorage: { getItem: (key: string) => session[key] ?? null } }),
  });
  return attributes;
}
function runScript(fragment: string) {
  return runScriptAttributes(fragment).get(ROUTE_PENDING_ATTRIBUTE) ?? null;
}

test("the head script marks the places routePendingFor() names", () => {
  for (const [fragment, expected] of FRAGMENTS) {
    assert.equal(routePendingFor(fragment), expected, fragment);
    assert.equal(runScript(fragment), expected, fragment);
  }
});

// A page this tab opened before waits in its shape (#1354): the script and
// routeVariantFor() read the same kept shapes (modules/app-shell/page-skeleton.ts).
test("the head script marks the shape this tab saw a page in, as routeVariantFor() does", () => {
  const OTHER = "1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
  const session = { [PAGE_VARIANT_KEY]: JSON.stringify({ [ID]: "database", [OTHER]: "<b>x</b>" }) };
  const store = { getItem: (key: string) => key === PAGE_VARIANT_KEY ? session[key] : null };
  const cases: [string, Record<string, string> | undefined, string | null][] = [
    [`page=${ID}`, session, "database"],
    [`page=${ID}&row=${OTHER}`, session, "database"],
    // Not a shape: ignored (the document placeholder shows).
    [`page=${OTHER}`, session, null],
    [`page=0b9c6a4e-0000-4c55-9b8e-6f0a1d2c3b4a`, session, null],
    [`page=${ID}`, undefined, null],
    ["settings/appearance", session, null],
    ["inbox", session, null],
  ];
  for (const [fragment, given, expected] of cases) {
    const attributes = runScriptAttributes(fragment, given);
    assert.equal(attributes.get(ROUTE_VARIANT_ATTRIBUTE) ?? null, expected, fragment);
    assert.equal(routeVariantFor(fragment, given ? store : null), expected, fragment);
    // The kind of place is marked either way.
    assert.equal(attributes.get(ROUTE_PENDING_ATTRIBUTE) ?? null, routePendingFor(fragment), fragment);
  }
  // Unreadable kept shapes: the place is still marked, without a shape.
  const broken = runScriptAttributes(`page=${ID}`, { [PAGE_VARIANT_KEY]: "{not json" });
  assert.equal(broken.get(ROUTE_PENDING_ATTRIBUTE), "page");
  assert.equal(broken.get(ROUTE_VARIANT_ATTRIBUTE), undefined);
});

test("the head script never throws", () => {
  assert.doesNotThrow(() => runInNewContext(ROUTE_PENDING_SCRIPT, {}));
});

test("the layout runs the script with the page's nonce, the stylesheet hides the start page meanwhile", () => {
  const layout = readFileSync("src/routes/__root.tsx", "utf8");
  assert.match(layout, /<script nonce=\{nonce\} dangerouslySetInnerHTML=\{\{ __html: ROUTE_PENDING_SCRIPT \}\} \/>/);
  const css = readFileSync("app/globals.css", "utf8");
  // Hidden, and shown again should the app never end the wait.
  assert.match(css, /html\[data-route-pending\] \.main-scroll > \.route-pending ~ \.home-screen,[^{]*\{[^}]*visibility: hidden;[^}]*animation: route-pending-show 0s linear \d+s forwards !important;/);
});
