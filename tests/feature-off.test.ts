// A screen whose building block is off says why, and never that the person
// hid it: most who meet it never touched the switch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { Window } from "happy-dom";

registerHooks({
  resolve: (name, context, next) => (name === "next/error" ? { url: "data:text/javascript,export const catchError=()=>({children})=>children", shortCircuit: true } : next(name, context)),
  load: (url, context, next) => (/\.css(\?|$)/.test(url) ? { format: "module", source: "", shortCircuit: true } : next(url, context)),
});

test("what is hidden by default is not called the person's own choice", async () => {
  const win = new Window({ url: "https://flowplan.test/" });
  Object.defineProperty(globalThis, "navigator", { value: win.navigator, configurable: true });
  Object.assign(globalThis, { window: win, EventTarget: win.EventTarget, document: win.document, location: win.location, localStorage: win.localStorage, HTMLElement: win.HTMLElement, Element: win.Element, Node: win.Node, Event: win.Event, IS_REACT_ACT_ENVIRONMENT: true });
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { setFeatureModulesFromServer } = await import("../lib/feature-modules-client");
  const { default: FeatureOff } = await import("../components/feature-off");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const shows = async (boot: Parameters<typeof setFeatureModulesFromServer>[0]) => {
    await act(async () => {
      setFeatureModulesFromServer(boot);
      root.render(createElement(FeatureOff, { module: "calendar", guest: false, owner: false, admin: false }));
    });
    return host.textContent!;
  };
  const standard = await shows({ hidden: ["calendar"], own: false, standard: ["calendar"] });
  assert.match(standard, /voreingestellt|default/);
  assert.match(standard, /Einschalten|Turn on/);
  // Another switch turned once: the list is the person's own now, with
  // everything the default hid in it.
  const own = await shows({ hidden: ["calendar"], own: true, standard: ["calendar"] });
  for (const text of [standard, own]) assert.doesNotMatch(text, /Du hast|You hid/);
  assert.doesNotMatch(own, /voreingestellt|default/);
  assert.match(await shows({ hidden: [], own: false, standard: [], workspaceOff: ["calendar"] }), /Arbeitsbereich|workspace/);
  await act(async () => root.unmount());
});
