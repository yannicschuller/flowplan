import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
const browser = {
  window: win, document: win.document, navigator: win.navigator, location: win.location,
  localStorage: win.localStorage, sessionStorage: win.sessionStorage, MediaStream: win.MediaStream,
  Node: win.Node, Element: win.Element, HTMLElement: win.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [name, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}
after(() => win.happyDOM.close());

const { act, createElement: h, createRef, useImperativeHandle } = await import("react");
const { createRoot } = await import("react-dom/client");
const styles = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { CallButton } = await import("../modules/calls/ui/call-button");
const { CallPip, usePipControls } = await import("../modules/calls/ui/call-pip");
const { DeviceCheck } = await import("../modules/calls/ui/device-check");
styles.deregister();
const { joinCall, cancelJoin } = await import("../modules/calls/ui/call-store");
const { startCallSession } = await import("../modules/calls/ui/call-session");
const self = { id: "self", name: "Caller" };

function mount(t: TestContext) {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    host.remove();
    cancelJoin();
  });
  return (children: React.ReactNode) => act(async () => root.render(children));
}

test("page call status refreshes on entry and exit and ignores an older refresh", async (t) => {
  const pending = Promise.withResolvers<Response>();
  let reads = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++reads === 1) return pending.promise;
    return Response.json({ right: "speak", call: null });
  });
  const render = mount(t);
  await render(h(CallButton, { pageId: "page", self }));
  await act(async () => {
    window.dispatchEvent(new window.CustomEvent("flowplan:calls-changed", { detail: ["page:page"] }));
  });
  assert.ok(document.querySelector(".call-start"));
  await act(async () => pending.resolve(Response.json({ right: "listen", call: null })));
  assert.ok(document.querySelector(".call-start"));
  await act(async () => joinCall({ kind: "page", id: "page" }, self, undefined, undefined, { check: true }));
  assert.ok(document.querySelector(".call-running.mine"));
  assert.equal(reads, 3);
  await act(async () => cancelJoin());
  assert.equal(reads, 4);
  assert.ok(document.querySelector(".call-start"));
});

test("device changes supersede older enumeration and unsubscribe on unmount", async (t) => {
  const pending = Promise.withResolvers<never[]>();
  const mic = { kind: "audioinput", deviceId: "mic", label: "Current mic" };
  let reads = 0;
  const media = Object.assign(new EventTarget(), { enumerateDevices: async () => ++reads === 1 ? pending.promise : [mic] });
  Object.defineProperty(win.navigator, "mediaDevices", { configurable: true, value: media });
  t.after(() => { Reflect.deleteProperty(win.navigator, "mediaDevices"); });
  const render = mount(t);
  await render(h(DeviceCheck, { value: { mic: false, cam: false }, name: self.name, remember: false, onChange: t.mock.fn() }));
  await act(async () => { media.dispatchEvent(new Event("devicechange")); });
  await act(async () => pending.resolve([]));
  assert.equal(document.querySelector('option[value="mic"]')?.textContent, mic.label);
  await render(null);
  media.dispatchEvent(new Event("devicechange"));
  assert.equal(reads, 2);
});

test("picture-in-picture controls cannot open or close another session's window", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({}, { status: 403 }));
  const first = startCallSession({ kind: "page", id: "first" }, self, t.mock.fn());
  const second = startCallSession({ kind: "page", id: "second" }, self, t.mock.fn());
  const popup = new Window();
  const close = t.mock.method(popup, "close", () => {});
  const requestWindow = t.mock.fn(async () => popup);
  Object.defineProperty(win, "documentPictureInPicture", { configurable: true, value: { requestWindow } });
  t.after(() => { Reflect.deleteProperty(win, "documentPictureInPicture"); });
  const controls = createRef<ReturnType<typeof usePipControls>>();
  function Header() {
    const pip = usePipControls();
    useImperativeHandle(controls, () => pip, [pip]);
    return null;
  }
  const render = mount(t);
  const screen = (session: typeof first) => h("div", null, h(Header), h(CallPip, { session, view: session.snapshot() }));
  await render(screen(first));
  const stale = controls.current!;
  await act(stale.start);
  assert.equal(controls.current!.open, true);
  await render(screen(first));
  assert.equal(close.mock.callCount(), 0);
  await render(screen(second));
  assert.equal(close.mock.callCount(), 1);
  assert.equal(controls.current!.open, false);
  await act(stale.start);
  assert.equal(requestWindow.mock.callCount(), 1);
  await act(controls.current!.start);
  await act(async () => stale.close());
  assert.equal(close.mock.callCount(), 1);
  assert.equal(controls.current!.open, true);
  await render(null);
  assert.equal(close.mock.callCount(), 2);
  await popup.happyDOM.close();
});
