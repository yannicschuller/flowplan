// A manual retry can still have failed chunk requests pending when the network returns.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test, type TestContext } from "node:test";
import { Window } from "happy-dom";

async function mount(t: TestContext) {
  const win = new Window();
  win.document.documentElement.lang = "en";
  for (const [key, value] of Object.entries({ window: win, document: win.document, IS_REACT_ACT_ENVIRONMENT: true })) Object.assign(globalThis, { [key]: value });
  Object.defineProperty(globalThis, "navigator", { value: { onLine: false, userAgent: "test" }, configurable: true });
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  // Node cannot read CSS or see Next's lazy CommonJS catchError getter.
  const hooks = registerHooks({
    resolve(name, context, next) {
      return next(name === "next/error" || name.endsWith("/next/error.js") ? "next/dist/client/components/catch-error.js" : name, context);
    },
    load(url, context, next) {
      return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
    },
  });
  const { loadView } = await import("../modules/ui/ui/view-fallback");
  hooks.deregister();
  const root = createRoot(document.body);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.after(async () => {
    await act(async () => root.unmount());
    await win.happyDOM.close();
  });
  const connection = (onLine: boolean) => {
    Object.assign(navigator, { onLine });
    win.dispatchEvent(new win.Event(onLine ? "online" : "offline"));
  };
  return { act, createElement, loadView, root, connection };
}

test("reconnecting while an offline view is retrying starts a fresh import", async (t) => {
  const { act, createElement, loadView, root, connection } = await mount(t);
  let attempts = 0;
  const pending = Promise.withResolvers<never>();
  const view = await loadView(async () => {
    attempts++;
    if (attempts === 1) throw new Error("no network");
    if (attempts === 2) return pending.promise;
    return { default: () => createElement("div", null, "Recovered") };
  });
  await act(async () => root.render(createElement(view.default)));
  await act(async () => document.querySelector("button")!.click());
  assert.equal(attempts, 2);
  await act(async () => {
    connection(true);
    pending.reject(new Error("offline request finished after reconnect"));
  });
  assert.equal(attempts, 2);
  await act(async () => t.mock.timers.tick(700));
  assert.equal(document.body.textContent, "Recovered");
  assert.equal(attempts, 3);
});

test("a connection that is back during the last attempt gives a part without a card its own attempts", async (t) => {
  const { act, createElement, loadView, root, connection } = await mount(t);
  let attempts = 0;
  const last = Promise.withResolvers<never>();
  const view = await loadView(async () => {
    attempts++;
    if (attempts === 5) return last.promise;
    if (attempts < 5) throw new Error("no network");
    return { default: () => createElement("div", null, "Recovered") };
  }, { quiet: true });
  await act(async () => root.render(createElement(view.default)));
  // Back, and the server still fails: attempts of its own, up to the last one.
  await act(async () => connection(true));
  for (const wait of [700, 1400, 2100]) await act(async () => t.mock.timers.tick(wait));
  assert.equal(attempts, 5);
  await act(async () => {
    connection(false);
    connection(true);
  });
  assert.equal(attempts, 5);
  await act(async () => last.reject(new Error("the line was gone")));
  assert.equal(document.body.textContent, "Recovered");
  assert.equal(attempts, 6);
});
