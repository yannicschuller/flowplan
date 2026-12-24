import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readHtmlAttributes, restoreHtmlAttributes } from "../modules/appearance/html-attributes";
import { installDom } from "./helpers/dom-window";

function page(t: TestContext) {
  installDom(t);
  const root = document.documentElement;
  for (const [name, value] of [["lang", "en"], ["data-theme", "dark"], ["data-desktop-titlebar", "inset"], ["data-route-pending", ""]]) root.setAttribute(name, value);
  root.style.setProperty("--desktop-titlebar-inset-left", "88px");
  return root;
}
const attributesOf = (root: HTMLElement) => Object.fromEntries(Array.from(root.attributes, ({ name, value }) => [name, value]).filter(([name]) => name !== "style"));

test("<html> gets the apps' attributes back after React rebuilt the page (#1543)", (t) => {
  const root = page(t);
  const noted = readHtmlAttributes(root);
  for (const name of root.getAttributeNames()) root.removeAttribute(name);
  root.setAttribute("lang", "en");
  assert.equal(restoreHtmlAttributes(root, noted), true);
  assert.deepEqual(attributesOf(root), { lang: "en", "data-theme": "dark", "data-desktop-titlebar": "inset" });
  assert.equal(root.style.getPropertyValue("--desktop-titlebar-inset-left"), "88px");
});

test("without a rebuild nothing is put back", (t) => {
  const root = page(t);
  const noted = readHtmlAttributes(root);
  root.removeAttribute("data-desktop-titlebar");
  assert.equal(restoreHtmlAttributes(root, noted), false);
  assert.equal(root.hasAttribute("data-desktop-titlebar"), false);
  assert.equal(restoreHtmlAttributes(root, { attributes: [], style: [] }), false);
});

test("the root route keeps them, before its other parts", () => {
  const layout = readFileSync(new URL("../src/routes/__root.tsx", import.meta.url), "utf8");
  assert.ok(layout.indexOf("<KeepHtmlAttributes />") > 0 && layout.indexOf("<KeepHtmlAttributes />") < layout.indexOf("<NativeAppZoomLock />"));
});
