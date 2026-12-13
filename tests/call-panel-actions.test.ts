import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, test, type TestContext } from "node:test";
import { Window } from "happy-dom";

const win = new Window({ url: "https://flowplan.test/" });
win.document.documentElement.lang = "en";
class CallEvents {
  static current: CallEvents;
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  constructor() {
    CallEvents.current = this;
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
for (const [name, value] of Object.entries(browser)) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else Reflect.deleteProperty(globalThis, name);
  });
}
after(() => win.happyDOM.close());

const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const styles = registerHooks({
  load(url, context, next) {
    return url.endsWith(".css") ? { shortCircuit: true, format: "module", source: "" } : next(url, context);
  },
});
const { CallScreen } = await import("../modules/calls/ui/call-panel");
const { useGuestCallShare } = await import("../modules/calls/ui/call-features");
const { useMeetingWaiting } = await import("../modules/calls/ui/waiting-room");
const { DeviceCheck } = await import("../modules/calls/ui/device-check");
styles.deregister();
const { joinCall, closeCall } = await import("../modules/calls/ui/call-store");
const { LocaleProvider } = await import("../modules/i18n/ui/i18n");
const { setErrorToaster } = await import("../modules/ui/ui/ui");

async function mount(t: TestContext, children: React.ReactNode) {
  const errors: string[] = [];
  const stop = setErrorToaster(({ title, detail }) => errors.push(title + (detail ?? "")));
  const host = document.body.appendChild(document.createElement("div"));
  const dock = document.body.appendChild(document.createElement("div"));
  dock.id = "side-dock-root";
  const root = createRoot(host);
  t.after(async () => {
    await act(async () => root.unmount());
    await closeCall();
    stop();
    host.remove();
    dock.remove();
  });
  await act(async () => root.render(h(LocaleProvider, { locale: "en", children })));
  return errors;
}

async function call(t: TestContext, tab: string, respond: (url: string) => Promise<Response>) {
  const self = { id: "self", name: "Caller" };
  const me = { ...self, speaker: true, moderator: true, media: {} };
  const view = { id: "call", people: [me], features: {}, questions: [] };
  sessionStorage.setItem("flowplan-call-tab", tab);
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url === "/api/calls/join") return Response.json({ call: view, me, ice: { iceServers: [] }, right: "speak" });
    if (url === "/api/calls/leave") return Response.json({});
    if (url.startsWith("/api/calls/guest-link")) return Response.json({ available: false, guests: [] });
    if (url === "/api/calls/share-pages") return Response.json({ pages: [] });
    return respond(url);
  });
  await joinCall({ kind: "page", id: "page" }, self);
  return mount(t, h(CallScreen, { self }));
}

function edit(input: HTMLTextAreaElement | HTMLInputElement, text: string) {
  const prototype = input instanceof HTMLTextAreaElement ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
  return act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
}

test("failed call chat keeps the message for retry and an earlier send never clears a newer draft", async (t) => {
  const second = Promise.withResolvers<Response>();
  const sent: string[] = [];
  const errors = await call(t, "chat", async (url) => {
    sent.push(url);
    if (sent.length === 1) throw new Error("private chat detail");
    return second.promise;
  });
  const input = document.querySelector("textarea");
  assert.ok(input);
  const send = () => act(async () => {
    input.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await edit(input, "First");
  await send();
  assert.equal(input.value, "First");
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors[0], /private chat detail/);
  await send();
  await edit(input, "Second");
  await act(async () => second.resolve(Response.json({})));
  assert.equal(input.value, "Second");
  assert.deepEqual(sent, ["/api/calls/signal", "/api/calls/signal"]);
  assert.match(document.querySelector("ol")?.textContent ?? "", /First/);
});

test("a rejected poll retains the full draft across tabs and resets only after a successful retry", async (t) => {
  let attempts = 0;
  await call(t, "tools", async (url) => {
    assert.equal(url, "/api/calls/poll");
    if (++attempts === 1) throw new Error("private poll detail");
    return Response.json({});
  });
  const field = (name: string) => {
    const input = document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`);
    assert.ok(input, name);
    return input;
  };
  const submit = () => act(async () => {
    field("Question").form?.dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
  });
  await edit(field("Question"), "Ready?");
  await edit(field("Answer 1"), "Yes");
  await edit(field("Answer 2"), "No");
  await submit();
  assert.ok(document.querySelector('[role="alert"]'));
  assert.doesNotMatch(document.body.textContent, /private poll detail/);
  for (const tab of ["chat", "tools"]) {
    await act(async () => document.getElementById("call-tab-" + tab)?.click());
  }
  assert.deepEqual(["Question", "Answer 1", "Answer 2"].map((name) => field(name).value), ["Ready?", "Yes", "No"]);
  await submit();
  assert.equal(attempts, 2);
  assert.equal(field("Question").value, "");
  assert.equal(field("Answer 1").value, "");
});

test("speaker test never plays through the default output when the selected device refuses playback", async (t) => {
  const closed = t.mock.fn();
  const played = t.mock.fn();
  class Audio {
    async setSinkId() {
      throw new Error("private output name");
    }
    createOscillator = played;
    async close() {
      closed();
    }
  }
  Object.defineProperty(win, "AudioContext", { configurable: true, value: Audio });
  t.after(() => { Reflect.deleteProperty(win, "AudioContext"); });
  const errors = await mount(t, h(DeviceCheck, {
    value: { mic: false, cam: false, choice: { audiooutput: "headphones" } },
    name: "Caller", remember: false, onChange: t.mock.fn(),
  }));
  const button = Array.from(document.querySelectorAll("button")).find((item) => item.textContent.includes("Test sound"));
  assert.ok(button);
  await act(async () => button.click());
  assert.equal(closed.mock.callCount(), 1);
  assert.equal(played.mock.callCount(), 0);
  assert.equal(errors.length, 1);
  assert.doesNotMatch(errors[0], /private output name/);
});

function GuestPage() {
  const token = useGuestCallShare();
  return token ? h("iframe", { key: token, title: token }) : null;
}

async function guestShare(t: TestContext) {
  const self = { id: "self", name: "Guest" };
  const me = { ...self, speaker: true, guest: true, media: {} };
  const share = (rev: number, token = "shared-page") => ({ token, rev });
  const view = (pageShare: ReturnType<typeof share> | null) => ({ id: "call", people: [me], pageShare });
  const requests: PromiseWithResolvers<Response>[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url === "/guest/join") return Response.json({ call: view(share(0)), me: { speaker: true }, ice: { iceServers: [] }, right: "speak" });
    if (url === "/guest/share-open") {
      const request = Promise.withResolvers<Response>();
      requests.push(request);
      return request.promise;
    }
    return Response.json({});
  });
  const join = () => joinCall({ kind: "meeting", id: self.id }, self, { base: "/guest", extra: { guest: self.id } });
  await join();
  await mount(t, h(GuestPage));
  const frame = () => document.querySelector("iframe");
  const update = (pageShare: ReturnType<typeof share> | null) => act(async () => {
    CallEvents.current.onmessage?.(new MessageEvent("message", { data: JSON.stringify({ type: "state", call: view(pageShare) }) }));
  });
  const answer = (index: number, result: ReturnType<typeof share> | null) => act(async () => {
    requests[index].resolve(result ? Response.json(result) : Response.json({}, { status: 409 }));
  });
  assert.equal(frame(), null);
  await answer(0, share(0));
  assert.equal(frame()?.title, "shared-page");
  return { frame, update, answer, share, requests, join };
}

test("a guest keeps the same editor while other guests leave and unlocks finish out of order", async (t) => {
  const { frame, update, answer, share, requests } = await guestShare(t);
  const editor = frame();
  assert.ok(editor);
  await update(share(1));
  assert.equal(requests.length, 2);
  assert.ok(frame() === editor, "renewing the unlock removed the editor");
  await update(share(2));
  assert.equal(requests.length, 3);
  await answer(2, share(2));
  await answer(1, null);
  assert.ok(frame() === editor);
});

test("a newer unlock arriving before the call update keeps the editor and still requires renewal", async (t) => {
  const { frame, update, answer, share, requests } = await guestShare(t);
  const editor = frame();
  await update(share(1));
  await answer(1, share(2));
  assert.ok(frame() === editor);
  await update(share(2));
  assert.equal(requests.length, 3);
  await answer(2, null);
  assert.equal(frame(), null);
});

test("a refused guest unlock closes the editor and a late success cannot restore it", async (t) => {
  const { frame, update, answer, share } = await guestShare(t);
  await update(share(1));
  await update(share(2));
  await answer(2, null);
  assert.equal(frame(), null);
  await answer(1, share(1));
  assert.equal(frame(), null);
});

test("overlapping periodic unlocks cannot undo a newer refusal at the same revision", async (t) => {
  const intervals = t.mock.method(win, "setInterval");
  const { frame, answer, share, requests } = await guestShare(t);
  const renew = intervals.mock.calls.find(({ arguments: [, delay] }) => delay === 10 * 60_000)?.arguments[0];
  assert.ok(renew);
  renew();
  renew();
  assert.equal(requests.length, 3);
  await answer(2, null);
  assert.equal(frame(), null);
  await answer(1, share(0));
  assert.equal(frame(), null);
});

test("a missing guest loses the editor before the removal event arrives", async (t) => {
  const { frame, answer, update, share } = await guestShare(t);
  await update(share(1));
  await act(async () => {
    const call = { id: "call", people: [], pageShare: share(2) };
    CallEvents.current.onmessage?.(new MessageEvent("message", { data: JSON.stringify({ type: "state", call }) }));
  });
  assert.equal(frame(), null);
  await answer(1, share(1));
  assert.equal(frame(), null);
});

test("a replacement or ended share hides the editor until a matching unlock succeeds", async (t) => {
  const { frame, update, answer, share } = await guestShare(t);
  await update(share(0, "another-page"));
  assert.equal(frame(), null);
  await answer(1, share(0));
  assert.equal(frame(), null);
  await update(share(1, "another-page"));
  await answer(2, share(0, "another-page"));
  assert.equal(frame(), null);
  await update(share(2, "another-page"));
  await answer(3, share(3, "another-page"));
  assert.equal(frame(), null);
  await update(share(3, "another-page"));
  await answer(4, share(3, "another-page"));
  assert.equal(frame()?.title, "another-page");
  await update(null);
  assert.equal(frame(), null);
  await update(share(3, "another-page"));
  assert.equal(frame(), null);
});

test("leaving and rejoining with the same token requires a new guest unlock", async (t) => {
  const { frame, update, answer, share, join } = await guestShare(t);
  await update(share(1));
  await act(async () => closeCall());
  assert.equal(frame(), null);
  await act(join);
  await answer(1, share(1));
  assert.equal(frame(), null);
  await answer(2, share(0));
  assert.equal(frame()?.title, "shared-page");
  await act(async () => {
    CallEvents.current.onmessage?.(new MessageEvent("message", { data: '{"type":"removed"}' }));
  });
  assert.equal(frame(), null);
});

function WaitingGuests() {
  const { guests } = useMeetingWaiting("meeting");
  return guests.map((guest) => guest.name).join(",");
}

test("a late waiting room refresh cannot restore guests after a newer empty result", async (t) => {
  const previous = Promise.withResolvers<Response>();
  let reads = 0;
  t.mock.method(globalThis, "fetch", async () => ++reads === 1 ? previous.promise : Response.json({ guests: [] }));
  await mount(t, h(WaitingGuests));
  await act(async () => {
    window.dispatchEvent(new window.CustomEvent("flowplan:calls-changed", { detail: ["meeting:meeting"] }));
  });
  assert.equal(reads, 2);
  await act(async () => previous.resolve(Response.json({ guests: [{ name: "Previous guest", id: "id", state: "waiting" }] })));
  assert.equal(document.body.textContent, "");
});

test("leaving while picture-in-picture opens closes the late window without populating it", async (t) => {
  const pending = Promise.withResolvers<{ close: () => void }>();
  const requestWindow = t.mock.fn(() => pending.promise);
  Object.defineProperty(win, "documentPictureInPicture", { configurable: true, value: { requestWindow } });
  t.after(() => { Reflect.deleteProperty(win, "documentPictureInPicture"); });
  await call(t, "chat", async () => Response.json({}));
  const open = document.querySelector<HTMLButtonElement>('[aria-label="Picture-in-picture"]');
  assert.ok(open);
  await act(async () => {
    open.click();
    assert.equal(requestWindow.mock.callCount(), 1);
  });
  await act(async () => closeCall());
  const close = t.mock.fn();
  await act(async () => pending.resolve({ close }));
  assert.equal(close.mock.callCount(), 1);
});
