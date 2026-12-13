import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { Window } from "happy-dom";
import { startCallSession } from "../modules/calls/ui/call-session";

function installBrowser(t: TestContext) {
  const win = new Window({ url: "https://flowplan.test/" });
  const screen = win.document.createElement("canvas").captureStream();
  const devices = Promise.withResolvers<void>();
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
    window: win,
    document: win.document,
    localStorage: win.localStorage,
    MediaStream: win.MediaStream,
    EventSource: CallEvents,
    navigator: {
      mediaDevices: {
        getDisplayMedia: async () => screen,
        enumerateDevices: async () => {
          devices.resolve();
          throw new Error("private device name");
        },
      },
    },
  };
  for (const [name, value] of Object.entries(browser)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  t.after(() => win.happyDOM.close());
  return { screen, devices };
}

async function join(t: TestContext, respond: (url: string) => Promise<Response>) {
  const { screen, devices } = installBrowser(t);
  const self = { id: "self", name: "Caller" };
  const call = { id: "call", people: [{ ...self, speaker: true }] };
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url === "/api/calls/join") return Response.json({ call, me: call.people[0], ice: { iceServers: [] }, right: "speak" });
    return respond(url);
  });
  const warnings = t.mock.method(console, "warn");
  const ended = t.mock.fn();
  const session = startCallSession({ kind: "page", id: "page" }, self, ended);
  await devices.promise;
  return { session, warnings, ended, screen };
}

test("a rejected action releases the queue in order and a failed chat send stays unsent", async (t) => {
  const requests: string[] = [];
  const pending = Promise.withResolvers<Response>();
  const { session } = await join(t, async (url) => {
    requests.push(url);
    if (url === "/api/calls/mute-all") return pending.promise;
    if (url === "/api/calls/signal") throw new Error("chat failed");
    return Response.json({ ok: true });
  });
  const first = session.muteAll();
  const next = session.vote("question", true);
  await Promise.resolve();
  assert.deepEqual(requests, ["/api/calls/mute-all"]);
  pending.reject(new Error("moderator required"));
  await Promise.all([first, next]);
  assert.deepEqual(requests, ["/api/calls/mute-all", "/api/calls/question-vote"]);
  assert.equal(session.notice()?.text, "moderator required");
  assert.deepEqual(session.snapshot().votes, ["question"]);
  await assert.rejects(session.say("message"), /chat failed/);
  assert.deepEqual(session.snapshot().chat, []);
  await session.leave();
});

test("failed enumeration, screen rollback and leave keep the original notice and stop capture without logging details", async (t) => {
  let updates = 0;
  const { session, warnings, ended, screen } = await join(t, async (url) => {
    if (url === "/api/calls/media" && ++updates === 1) throw new Error("sharing refused");
    throw new Error("private request details");
  });
  await session.toggleScreen();
  assert.equal(updates, 2);
  assert.equal(screen.getVideoTracks()[0].readyState, "ended");
  assert.equal(session.snapshot().screen, false);
  assert.equal(session.snapshot().screenPreview, null);
  assert.equal(session.notice()?.text, "sharing refused");
  await session.leave();
  assert.equal(ended.mock.callCount(), 1);
  assert.equal(session.snapshot().status, "ended");
  assert.deepEqual(warnings.mock.calls.map((call) => call.arguments), [
    ["Call device list unavailable"],
    ["Call media update failed after stopping capture"],
    ["Call leave request failed"],
  ]);
});

test("consent and device prompts remain retryable and a failed transfer ends the session", async (t) => {
  installBrowser(t);
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async () => {
    attempts++;
    if (attempts === 1) return Response.json({ error: "consent" }, { status: 428 });
    if (attempts === 2) return Response.json({ error: "choose", code: "already_in_call", options: ["transfer"] }, { status: 409 });
    throw new Error("transfer failed");
  });
  const ended = Promise.withResolvers<void>();
  const session = startCallSession({ kind: "page", id: "page" }, { id: "self", name: "Caller" }, ended.resolve);
  const states: string[] = [];
  const unsubscribe = session.subscribe(() => {
    const { status } = session.snapshot();
    states.push(status);
    if (status === "consent") session.joinAgreeing();
    if (status === "choose") session.chooseDevice("transfer");
  });
  await ended.promise;
  unsubscribe();
  assert.deepEqual(states, ["consent", "joining", "choose", "joining", "error"]);
  assert.equal(session.snapshot().error, "transfer failed");
});
