// The system's text size in the apps (#1570, modules/shared/app-text-scale.ts): the
// script in <head> takes the app's factor and its changes; the text of pages
// is multiplied with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { APP_TEXT_SCALE_MAX, APP_TEXT_SCALE_SCRIPT } from "../modules/shared/app-text-scale";

const APP = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 FlowplanMobile/1.6.1";
const BROWSER = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";

function page(userAgent: string, app?: { textScale?: unknown }) {
  const style = new Map<string, string>();
  const listeners: ((event: { detail: unknown }) => void)[] = [];
  runInNewContext(APP_TEXT_SCALE_SCRIPT, {
    navigator: { userAgent },
    window: { FlowplanApp: app, addEventListener: (type: string, listener: (event: { detail: unknown }) => void) => type === "flowplan:text-scale" && listeners.push(listener) },
    document: { documentElement: { style: { setProperty: (name: string, value: string) => style.set(name, value), removeProperty: (name: string) => style.delete(name) } } },
  });
  return { scale: () => style.get("--app-text-scale"), tell: (detail: number | string) => listeners.forEach((listener) => listener({ detail })), listeners };
}

test("the app's factor is set before the first paint, within 1 and 1.5", () => {
  assert.equal(APP_TEXT_SCALE_MAX, 1.5);
  assert.equal(page(APP, { textScale: 1.3 }).scale(), "1.3");
  assert.equal(page(APP, { textScale: 3 }).scale(), "1.5");
  for (const textScale of [1, 0.8, NaN, "1.3", undefined, null, {}]) assert.equal(page(APP, { textScale }).scale(), undefined, String(textScale));
  // An app from before, a bridge that comes later, a browser.
  assert.equal(page(APP, {}).scale(), undefined);
  assert.equal(page(APP).scale(), undefined);
  assert.equal(page(BROWSER, { textScale: 1.5 }).scale(), undefined);
  assert.equal(page(BROWSER).listeners.length, 0);
  assert.doesNotThrow(() => runInNewContext(APP_TEXT_SCALE_SCRIPT, {}));
});

test("a change while the page is open follows", () => {
  const { scale, tell } = page(APP);
  tell(1.15);
  assert.equal(scale(), "1.15");
  tell(9);
  assert.equal(scale(), "1.5");
  tell("<b>");
  assert.equal(scale(), undefined);
  tell(1.2);
  tell(1);
  assert.equal(scale(), undefined);
});

test("the text of pages takes the factor, print does not", () => {
  const css = readFileSync("app/globals.css", "utf8");
  assert.match(css, /\n:root \{\s*--text-scale: var\(--app-text-scale, 1\);\s*\}\s*@media print \{\s*:root \{\s*--text-scale: 1;/);
  assert.match(readFileSync("src/routes/__root.tsx", "utf8"), /<script nonce=\{nonce\} dangerouslySetInnerHTML=\{\{ __html: APP_TEXT_SCALE_SCRIPT \}\} \/>/);
});
