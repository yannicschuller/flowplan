import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { Window } from "happy-dom";

test("showing chat again keeps the call draft and focus while checking an encrypted channel", async (t) => {
  const win = new Window({ url: "https://flowplan.test/" });
  class CallEvents {
    onmessage: ((event: MessageEvent<string>) => void) | null = null;
    constructor() {
      queueMicrotask(() => this.onmessage?.(new MessageEvent("message", { data: '{"type":"ready"}' })));
    }
    close() {
      this.onmessage = null;
    }
  }
  const browser = {
    window: win, document: win.document, location: win.location, navigator: win.navigator,
    sessionStorage: win.sessionStorage, localStorage: win.localStorage, EventSource: CallEvents,
    Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, HTMLInputElement: win.HTMLInputElement,
    HTMLTextAreaElement: win.HTMLTextAreaElement, ResizeObserver: win.ResizeObserver, MediaStream: win.MediaStream,
    requestAnimationFrame: win.requestAnimationFrame.bind(win), cancelAnimationFrame: win.cancelAnimationFrame.bind(win),
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const restore = Object.keys(browser).map((name) => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    return () => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    };
  });
  for (const [name, value] of Object.entries(browser)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const styles = registerHooks({
    load(url, context, next) {
      return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
    },
  });
  const { CallScreen } = await import("../modules/calls/ui/call-panel");
  styles.deregister();
  const { joinCall, closeCall } = await import("../modules/calls/ui/call-store");
  const { setFeatureModulesOff } = await import("../modules/feature-modules/feature-modules-client");
  const self = { id: "self", name: "Caller" };
  const me = { ...self, speaker: true, media: {} };
  const call = { id: "call", people: [me], features: {}, questions: [] };
  const pending = Promise.withResolvers<Response>();
  let checks = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url === "/api/calls/join") return Response.json({ call, me, ice: { iceServers: [] }, right: "speak" });
    if (url === "/api/chat/channel?id=private") {
      checks++;
      return pending.promise;
    }
    return Response.json({});
  });
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  document.body.appendChild(document.createElement("div")).id = "side-dock-root";
  t.after(async () => {
    await act(async () => root.unmount());
    await closeCall();
    setFeatureModulesOff([]);
    for (const reset of restore) reset();
    await win.happyDOM.close();
  });
  sessionStorage.setItem("flowplan-call-tab", "chat");
  setFeatureModulesOff(["chat"]);
  await joinCall({ kind: "channel", id: "private" }, self);
  await act(async () => root.render(createElement(CallScreen, { self })));
  const draft = document.querySelector("textarea");
  assert.ok(draft);
  await act(async () => {
    draft.focus();
    Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")!.set!.call(draft, "Unsent");
    draft.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  assert.equal(checks, 0);
  await act(async () => setFeatureModulesOff([]));
  assert.equal(checks, 1);
  assert.ok(document.activeElement === draft, "the pending check removed the focused editor");
  await act(async () => pending.resolve(Response.json({ encrypted: true })));
  assert.equal(document.querySelector("textarea")?.value, "Unsent");
  assert.ok(document.activeElement === draft);
});
