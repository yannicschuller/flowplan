import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readHtmlAttributes, restoreHtmlAttributes } from "../lib/html-attributes";

// Enough of an element for the two functions.
function fakeRoot(attributes: Record<string, string>, style: Record<string, string> = {}) {
  const attrs = new Map(Object.entries(attributes));
  const props = new Map(Object.entries(style));
  return {
    attrs,
    props,
    get attributes() {
      return Array.from(attrs, ([name, value]) => ({ name, value })) as unknown as NamedNodeMap;
    },
    hasAttribute: (name: string) => attrs.has(name),
    setAttribute: (name: string, value: string) => void attrs.set(name, value),
    style: {
      [Symbol.iterator]: () => props.keys(),
      getPropertyValue: (name: string) => props.get(name) || "",
      setProperty: (name: string, value: string) => void props.set(name, value),
    } as unknown as CSSStyleDeclaration,
  };
}

const page = () => fakeRoot({ lang: "en", "data-theme": "dark", "data-desktop-titlebar": "inset", "data-route-pending": "" }, { "--desktop-titlebar-inset-left": "88px" });

test("<html> gets the apps' attributes back after React rebuilt the page (#1543)", () => {
  const root = page();
  const noted = readHtmlAttributes(root);
  root.attrs.clear();
  root.props.clear();
  root.attrs.set("lang", "en");
  assert.equal(restoreHtmlAttributes(root, noted), true);
  assert.deepEqual(Object.fromEntries(root.attrs), { lang: "en", "data-theme": "dark", "data-desktop-titlebar": "inset" });
  assert.equal(root.props.get("--desktop-titlebar-inset-left"), "88px");
});

test("without a rebuild nothing is put back", () => {
  const root = page();
  const noted = readHtmlAttributes(root);
  root.attrs.delete("data-desktop-titlebar");
  assert.equal(restoreHtmlAttributes(root, noted), false);
  assert.equal(root.attrs.has("data-desktop-titlebar"), false);
  assert.equal(restoreHtmlAttributes(root, { attributes: [], style: [] }), false);
});

test("the layout keeps them, before its other parts", () => {
  const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.ok(layout.indexOf("<KeepHtmlAttributes />") > 0 && layout.indexOf("<KeepHtmlAttributes />") < layout.indexOf("<NativeAppZoomLock />"));
});
