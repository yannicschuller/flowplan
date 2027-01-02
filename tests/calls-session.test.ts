// A call of this tab from its first click to its end (components/calls/
// call-session.ts), with the browser and the server played by the test: a
// microphone, camera or screen that starts after the call is over never
// stays on, one click starts one device, and who closes the call while it
// still joins is not left in it.
import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

// The media server's client is the test's (tests/helpers/fake-livekit.ts).
const fakeLiveKit = new URL("./helpers/fake-livekit.ts", import.meta.url).href;
registerHooks({ resolve: (name, from, next) => (name === "livekit-client" ? { url: fakeLiveKit, shortCircuit: true } : next(name, from)) });
type Json = Record<string, unknown>;
const ME = "00000000-0000-4000-8000-000000000001",
  EVA = "00000000-0000-4000-8000-000000000002",
  CALL = "00000000-0000-4000-8000-0000000000c1";

// ---- The browser ----
class Track extends EventTarget {
  readyState: "live" | "ended" = "live";
  id = crypto.randomUUID();
  constructor(
    readonly kind: "audio" | "video",
    readonly device = "default",
  ) {
    super();
  }
  stop() {
    this.readyState = "ended";
  }
  // Unplugged, or its permission withdrawn: the browser ends it.
  unplug() {
    this.readyState = "ended";
    this.dispatchEvent(new Event("ended"));
  }
  async applyConstraints() {}
}
class Stream {
  id = crypto.randomUUID();
  constructor(readonly tracks: Track[] = []) {}
  addTrack(track: Track) {
    this.tracks.push(track);
  }
  getAudioTracks = () => this.tracks.filter((t) => t.kind === "audio");
  getVideoTracks = () => this.tracks.filter((t) => t.kind === "video");
}
// Every device ever opened: at the end of a call none may still run.
let opened: Track[] = [];
const running = () => opened.filter((t) => t.readyState === "live");
const domError = (name: string) => Object.assign(new Error(name), { name });
// How the browser answers a device request; `hold` keeps it waiting (the
// permission question, a slow start) until `release`.
let held: (() => void)[] | null = null;
let missing = new Set<string>();
const release = async () => {
  const waiting = held ?? [];
  held = null;
  for (const go of waiting) go();
  await settle();
};
const open = async (tracks: Track[]) => {
  if (held) await new Promise<void>((resolve) => held!.push(resolve));
  for (const t of tracks) if (missing.has(t.device) || missing.has(t.kind)) throw domError("NotFoundError");
  opened.push(...tracks);
  return new Stream(tracks);
};
type Constraint = { deviceId?: { exact: string } };
let asked = 0;
const mediaDevices = {
  getUserMedia: (c: { audio?: Constraint; video?: Constraint }) => {
    asked++;
    return open([new Track(c.audio ? "audio" : "video", (c.audio ?? c.video)!.deviceId?.exact)]);
  },
  getDisplayMedia: () => {
    asked++;
    return open([new Track("video", "screen"), new Track("audio", "screen")]);
  },
  enumerateDevices: async () => [],
};
class Connection {
  static all: Connection[] = [];
  connectionState = "new";
  signalingState = "stable";
  localDescription = null;
  closed = false;
  constructor() {
    Connection.all.push(this);
  }
  addTransceiver() {
    return { direction: "sendonly", sender: { track: null, replaceTrack: async () => {} } };
  }
  getTransceivers = () => [];
  close() {
    this.closed = true;
  }
}
class Source {
  static readonly CLOSED = 2;
  static all: Source[] = [];
  static get last() {
    return Source.all.at(-1)!;
  }
  readyState = 0;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    Source.all.push(this);
    queueMicrotask(() => {
      if (this.readyState === 2) return;
      if (server.stream !== 200) return this.fail(server.stream !== 0);
      this.readyState = 1;
      this.say({ type: "ready" });
      if (server.call) this.say({ type: "state", call: server.call });
    });
  }
  say(data: Json) {
    if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(data) });
  }
  // The stream breaks: the browser tries again by itself, or (an answer
  // that is no stream) gives up for good.
  fail(closed: boolean) {
    this.readyState = closed ? 2 : 0;
    this.onerror?.();
  }
  close() {
    this.readyState = 2;
  }
}

// ---- The server ----
const person = (id: string, more: Json = {}) => ({ id, name: id === ME ? "Mara" : "Eva", speaker: true, admitted: false, hand: null, media: {}, joinedAt: 1, room: 0, moderator: false, ...more });
const callOf = (people: Json[]) => ({ id: CALL, context: "page:p", startedAt: 1, startedBy: ME, people, media: "mesh", features: {} });
const joinedAs = (more: Json = {}) => ({ right: "speak", call: server.call, me: { speaker: true, moderator: false, id: ME, name: "Mara", device: ME, added: false }, ice: { iceServers: [], turn: false }, media: { kind: "mesh" }, ...more });
// `stream`: what the event stream answers (0: nobody there, 200, 4xx, 502);
// `hold`: paths whose answer waits.
let server: { call: ReturnType<typeof callOf> | null; stream: number; answer: Record<string, (body: Json) => Response | Promise<Response>>; hold: Map<string, () => void> };
let requests: { path: string; body: Json }[] = [];
const sent = (path: string) => requests.filter((r) => r.path === path).map((r) => r.body);
const html = (status = 502) => new Response("<html>Bad Gateway</html>", { status, headers: { "Content-Type": "text/html" } });
const no = (status: number, more: Json = {}) => Response.json({ error: "nein", ...more }, { status });
async function serve(input: string, init?: { body?: string }): Promise<Response> {
  const url = new URL(input, "https://flowplan.test"),
    path = url.pathname.split("/").at(-1)!;
  const body = init?.body ? (JSON.parse(init.body) as Json) : {};
  requests.push({ path, body });
  if (server.hold.has(path)) await new Promise<void>((resolve) => server.hold.set(path, resolve));
  if (server.answer[path]) return await server.answer[path](body);
  if (path === "stream") {
    if (server.stream === 0) throw new TypeError("Failed to fetch");
    if (server.stream === 200) return new Response(new ReadableStream(), { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
    return server.stream >= 500 ? html(server.stream) : no(server.stream);
  }
  if (path === "join") return Response.json(joinedAs());
  return Response.json({ ok: true });
}

const page = new EventTarget();
let beacons: string[] = [];
const store = new Map<string, string>();
// This tab's own storage: it is still there after a reload.
const tabStore = new Map<string, string>();
Object.defineProperty(globalThis, "navigator", { configurable: true, value: { mediaDevices, sendBeacon: (url: string) => !!beacons.push(url), userAgent: "test", language: "de" } });
Object.assign(globalThis, {
  window: Object.assign(globalThis, {}),
  document: Object.assign(new EventTarget(), { visibilityState: "visible", querySelector: () => null, documentElement: { lang: "de" }, cookie: "" }),
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  sessionStorage: { getItem: (k: string) => tabStore.get(k) ?? null, setItem: (k: string, v: string) => void tabStore.set(k, v), removeItem: (k: string) => void tabStore.delete(k) },
  location: new URL("https://flowplan.test/"),
  addEventListener: page.addEventListener.bind(page),
  removeEventListener: page.removeEventListener.bind(page),
  dispatchEvent: page.dispatchEvent.bind(page),
  EventSource: Source,
  MediaStream: Stream,
  RTCPeerConnection: Connection,
  fetch: serve,
});
const { startCallSession } = await import("../components/calls/call-session");
const { closeCall, joinCall, activeCall } = await import("../components/calls/call-store");
// What the tab's next page starts with: the module loaded anew.
const nextPage = new URL("../components/calls/call-place.ts?next", import.meta.url).href;
const { Room } = (await import(fakeLiveKit)) as typeof import("./helpers/fake-livekit");

// Everything that is ready runs (never the clock: `tick` moves it).
async function settle() {
  for (let i = 0; i < 30; i++) await new Promise<void>((resolve) => setImmediate(resolve));
}
async function tick(ms: number) {
  // In steps, so that what one timer sets off can start the next.
  for (let left = ms; left > 0; left -= 250) {
    mock.timers.tick(Math.min(250, left));
    await settle();
  }
}
const context = { kind: "page" as const, id: "00000000-0000-4000-8000-0000000000aa" };
async function inCall(start?: Parameters<typeof startCallSession>[5]) {
  let ends = 0;
  const session = startCallSession(context, { id: ME, name: "Mara" }, () => ends++, undefined, undefined, start);
  await settle();
  assert.equal(session.snapshot().status, "joined", session.snapshot().error ?? "");
  return { session, view: () => session.snapshot(), ends: () => ends };
}
beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: 1_800_000_000_000 });
  opened = [];
  held = null;
  missing = new Set();
  asked = 0;
  requests = [];
  beacons = [];
  store.clear();
  tabStore.clear();
  Source.all = [];
  Connection.all = [];
  Room.all = [];
  Room.away = false;
  Room.slow = null;
  Room.others.clear();
  server = { call: callOf([person(ME), person(EVA)]), stream: 200, answer: {}, hold: new Map() };
});
afterEach(() => mock.timers.reset());

test("a device that starts after the call ended is switched off at once", async () => {
  for (const toggle of ["toggleMic", "toggleCam", "toggleScreen"] as const) {
    const { session, view } = await inCall();
    held = [];
    const starting = session[toggle]();
    await settle();
    await session.leave();
    await release();
    await starting;
    assert.ok(opened.length > 0, toggle);
    assert.deepEqual(running(), [], `${toggle}: still running after the call`);
    assert.equal(view().status, "ended");
  }
});

test("a second click while a device starts does nothing; muting is always possible", async () => {
  const { session, view } = await inCall();
  held = [];
  const first = session.toggleMic(),
    second = session.toggleMic(),
    talking = session.talk(true);
  await settle();
  assert.equal(asked, 1);
  // Quick starts show no loading state, longer ones do.
  assert.equal(view().starting.mic, false);
  await tick(250);
  assert.equal(view().starting.mic, true);
  await release();
  await Promise.all([first, second, talking]);
  assert.equal(view().mic, true);
  assert.equal(view().starting.mic, false);
  assert.equal(running().length, 1);
  await session.toggleMic();
  assert.equal(view().mic, false);
  assert.deepEqual(running(), []);
  await session.leave();
});

test("changed twice, the last choice counts, and only one microphone runs", async () => {
  const { session, view } = await inCall();
  await session.toggleMic();
  held = [];
  const one = session.choose("audioinput", "headset"),
    two = session.choose("audioinput", "desk");
  await release();
  await Promise.all([one, two]);
  assert.deepEqual(
    running().map((t) => t.device),
    ["desk"],
  );
  assert.equal(view().choice.audioinput, "desk");
  // Muted while the next one starts: it stays off.
  held = [];
  const three = session.choose("audioinput", "headset");
  await settle();
  await session.toggleMic();
  await release();
  await three;
  assert.deepEqual(running(), []);
  assert.equal(view().mic, false);
  await session.leave();
});

test("no longer allowed to speak while a device starts: it stays off", async () => {
  const { session, view } = await inCall();
  held = [];
  const starting = session.toggleCam();
  await settle();
  Source.last.say({ type: "state", call: callOf([person(ME, { speaker: false }), person(EVA)]) });
  await release();
  await starting;
  assert.equal(opened.length, 1);
  assert.deepEqual(running(), []);
  assert.equal(view().cam, false);
  // Muted by a moderator the same way.
  Source.last.say({ type: "state", call: callOf([person(ME), person(EVA)]) });
  await settle();
  held = [];
  const mic = session.toggleMic();
  await settle();
  Source.last.say({ type: "mute", by: "Eva" });
  await release();
  await mic;
  assert.deepEqual(running(), []);
  assert.equal(view().mic, false);
  await session.leave();
});

test("the space bar let go before the microphone is there leaves it off", async () => {
  const { session, view } = await inCall();
  held = [];
  const down = session.talk(true);
  await settle();
  await session.talk(false);
  await release();
  await down;
  assert.deepEqual(running(), []);
  assert.equal(view().mic, false);
  await session.talk(true);
  assert.equal(view().mic, true);
  await session.talk(false);
  assert.deepEqual(running(), []);
  await session.leave();
});

test("the space bar let go and pressed again at once: the second time counts", async () => {
  const { session, view } = await inCall();
  held = [];
  const first = session.talk(true);
  await settle();
  await session.talk(false);
  const second = session.talk(true);
  await release();
  await Promise.all([first, second]);
  assert.equal(view().mic, true);
  assert.equal(running().length, 1);
  await session.talk(false);
  assert.deepEqual(running(), []);
  // Muted by a moderator while it starts: a click switches it on again.
  held = [];
  const click = session.toggleMic();
  await settle();
  Source.last.say({ type: "mute", by: "Eva" });
  const again = session.toggleMic();
  await release();
  await Promise.all([click, again]);
  assert.equal(view().mic, true);
  assert.equal(running().length, 1);
  await session.leave();
});

test("audio only chosen while the camera or the screen starts: neither comes on", async () => {
  const { session, view } = await inCall();
  for (const toggle of ["toggleCam", "toggleScreen"] as const) {
    held = [];
    const starting = session[toggle]();
    await settle();
    await session.setAudioOnly(true);
    await release();
    await starting;
    assert.deepEqual(running(), [], toggle);
    assert.deepEqual([view().audioOnly, view().cam, view().screen], [true, false, false]);
    await session.setAudioOnly(false);
  }
  // The camera is there already, its picture still being prepared.
  const plain = Track.prototype.applyConstraints;
  let prepared = () => {};
  (Track.prototype as unknown as { getCapabilities?: () => Json }).getCapabilities = () => ({ backgroundBlur: [true, false] });
  Track.prototype.applyConstraints = () => new Promise<void>((resolve) => (prepared = resolve));
  const starting = session.toggleCam();
  await settle();
  assert.equal(running().length, 1);
  await session.setAudioOnly(true);
  prepared();
  await starting;
  assert.deepEqual(running(), []);
  assert.equal(view().cam, false);
  Track.prototype.applyConstraints = plain;
  delete (Track.prototype as unknown as { getCapabilities?: () => Json }).getCapabilities;
  await session.leave();
});

test("closed while it still joins, nobody stays in the call", async () => {
  server.hold.set("join", () => {});
  await joinCall(context, { id: ME, name: "Mara" }, undefined, undefined, { start: { mic: true, cam: true } });
  await settle();
  assert.equal(activeCall()?.session?.snapshot().status, "joining");
  await closeCall();
  const answer = server.hold.get("join")!;
  server.hold.clear();
  answer();
  await settle();
  assert.deepEqual(
    sent("leave").map((b) => b.call),
    [CALL],
  );
  assert.equal(sent("leave")[0].client, sent("join")[0].client);
  assert.equal(asked, 0, "neither microphone nor camera is asked for");
  assert.equal(Source.all.length, 0);
});

test("a page put away takes itself out and switches everything off", async () => {
  const { session, view } = await inCall({ mic: true, cam: true });
  assert.equal(running().length, 2);
  page.dispatchEvent(new Event("pagehide"));
  assert.deepEqual(beacons, ["/api/calls/leave"]);
  assert.deepEqual(running(), []);
  assert.equal(view().status, "ended");
  assert.equal(Source.last.readyState, Source.CLOSED);
  assert.ok(Connection.all.every((c) => c.closed));
  void session;
});

test("reloaded while it still joins: the same tab joins again, once, and only for a while", async () => {
  const start = () => startCallSession(context, { id: ME, name: "Mara" }, () => {});
  const joins = () => sent("join").map((b) => b.client);
  // `after`: what happens between the reload and joining again.
  const reload = async (after = () => {}) => {
    requests = [];
    server.hold.set("join", () => {});
    const gone = start();
    await settle();
    page.dispatchEvent(new Event("pagehide"));
    assert.equal(tabStore.size, 1);
    await gone.leave();
    after();
    server.hold.clear();
    const back = start();
    await settle();
    const [first, second] = joins();
    // Left again: another session is another tab.
    await back.leave();
    await (await inCall()).session.leave();
    assert.notEqual(joins()[2], second);
    return first === second;
  };
  assert.equal(await reload(), true);
  assert.equal(await reload(() => mock.timers.tick(61_000)), false);
  // The browser drops the request before the page goes.
  requests = [];
  server.answer.join = () => Promise.reject(new TypeError("Failed to fetch"));
  const dropped = start();
  await settle();
  assert.equal(dropped.snapshot().status, "error");
  // While the page is open, also one shown again, no tab duplicated from it
  // copies its place.
  assert.equal(tabStore.size, 0);
  page.dispatchEvent(new Event("pagehide"));
  page.dispatchEvent(new Event("pageshow"));
  assert.equal(tabStore.size, 0);
  page.dispatchEvent(new Event("pagehide"));
  const next = (await import(nextPage)) as typeof import("../components/calls/call-place");
  assert.equal(tabStore.size, 0);
  assert.equal(next.takePlace(next.placeOf(context, ME)), joins()[0]);
  // Tried again without a reload: the same tab as well.
  delete server.answer.join;
  const again = start();
  await settle();
  assert.equal(joins()[0], joins()[1]);
  await again.leave();
  // Once it is in, the page that goes says so itself; nothing is kept.
  requests = [];
  await inCall();
  page.dispatchEvent(new Event("pagehide"));
  assert.equal(tabStore.size, 0);
});

test("an unplugged microphone: the default one takes over, said once, and never goes round in circles", async () => {
  store.set("flowplan-call-devices", JSON.stringify({ audioinput: "headset" }));
  const { session, view } = await inCall({ mic: true, cam: false });
  assert.equal(running()[0].device, "headset");
  running()[0].unplug();
  await settle();
  assert.deepEqual(
    running().map((t) => t.device),
    ["default"],
  );
  assert.equal(view().mic, true);
  assert.equal(session.notice()?.text, "device:mic-default");
  // The one that is gone is not asked for again in this call; the choice for the next one stays.
  assert.equal(view().choice.audioinput, undefined);
  assert.match(store.get("flowplan-call-devices")!, /headset/);
  // The default one is gone at once as well: off.
  running()[0].unplug();
  await settle();
  assert.deepEqual(running(), []);
  assert.equal(view().mic, false);
  assert.equal(session.notice()?.text, "device:mic-gone");
  assert.equal((sent("media").at(-1)!.media as Json).mic, false);
  await session.toggleMic();
  assert.equal(view().mic, true);
  // None left.
  await tick(10_000);
  missing.add("audio");
  running()[0].unplug();
  await settle();
  assert.equal(view().mic, false);
  assert.equal(session.notice()?.text, "device:mic-gone");
  await session.leave();
});

test("a microphone that does not start is said at once, without waiting for another change", async () => {
  const { session, view } = await inCall();
  const before = view();
  const shown: unknown[] = [];
  const off = session.subscribe(() => view() !== before && shown.push(session.notice()?.text));
  missing = new Set(["audio"]);
  await session.toggleMic();
  assert.equal(shown.at(-1), "media:microphone:missing", "the screen draws only what is a new view");
  off();
  await session.leave();
});

test("so is a picture that cannot be used, who muted everyone and a recording that does not come", async (t) => {
  t.mock.method(console, "warn", () => {});
  const { session, view } = await inCall();
  let last = view();
  const shown: unknown[] = [];
  const off = session.subscribe(() => {
    if (view() !== last) shown.push(session.notice()?.text);
    last = view();
  });
  // Without createImageBitmap (here): as with a damaged file.
  await session.setOwnBackground(new File(["x"], "bild.avif"));
  assert.equal(shown.at(-1), "effect:picture");
  Source.last.say({ type: "mute", by: "Eva" });
  assert.equal(shown.at(-1), "mute:Eva");
  Source.last.say({ type: "recording", outcome: "declined" });
  assert.equal(shown.at(-1), "recording:declined");
  off();
  await session.leave();
});

test("an unplugged camera goes off and says so; no other camera switches itself on", async () => {
  const { session, view } = await inCall({ mic: false, cam: true });
  assert.equal(view().cam, true);
  const before = asked;
  running()[0].unplug();
  await settle();
  assert.equal(asked, before);
  assert.equal(view().cam, false);
  assert.equal(view().preview, null);
  assert.equal(session.notice()?.text, "device:cam-gone");
  assert.equal((sent("media").at(-1)!.media as Json).cam, false);
  // Switched off by hand is no loss.
  await session.toggleCam();
  await session.toggleCam();
  assert.equal(session.notice()?.text, "device:cam-gone");
  assert.deepEqual(running(), []);
  await session.leave();
});

test("the notices of a lost device are said in words", async () => {
  const { noticeText } = await import("../components/calls/call-extras");
  for (const code of ["device:mic-default", "device:mic-gone", "device:cam-gone"]) {
    const [de, en] = [noticeText((d) => d, code), noticeText((_, e) => e ?? "", code)];
    assert.ok(!de.includes("device:") && !en.includes("device:") && de !== en, code);
  }
});

// ---- The server away ----
// The server restarts: its proxy answers with an error page, the browser
// gives the stream up.
const restart = async () => {
  server.stream = 502;
  Source.last.fail(true);
  await settle();
};

test("a server restart does not end the call: what runs goes on, and the state comes back", async () => {
  const { session, view, ends } = await inCall({ mic: true, cam: true });
  const tracks = running();
  await restart();
  assert.equal(view().reconnecting, false, "a short gap says nothing");
  await tick(40_000);
  assert.equal(view().status, "joined");
  assert.equal(view().reconnecting, true);
  assert.deepEqual(running(), tracks);
  assert.ok(Connection.all.every((c) => !c.closed));
  // Tried with growing pauses, not in a tight loop.
  assert.ok(sent("stream").length > 4 && sent("stream").length < 25, String(sent("stream").length));
  server.stream = 200;
  server.call = callOf([person(ME), person(EVA), person("00000000-0000-4000-8000-000000000003")]);
  await tick(10_000);
  assert.equal(view().reconnecting, false);
  assert.equal(Source.last.readyState, 1);
  assert.equal(view().call!.people.length, 3, "who came meanwhile is there");
  assert.deepEqual(running(), tracks);
  assert.equal(ends(), 0);
  assert.equal(sent("leave").length, 0);
  assert.equal(sent("join").length, 1);
  await session.leave();
  assert.deepEqual(running(), []);
});

test("the browser's own new try is not even mentioned", async () => {
  const { session, view } = await inCall();
  Source.last.fail(false);
  await tick(3000);
  Source.last.readyState = 1;
  Source.last.say({ type: "ready" });
  await tick(10_000);
  assert.equal(view().reconnecting, false);
  assert.equal(view().status, "joined");
  assert.equal(Source.all.length, 1);
  await session.leave();
});

test("only the server's own answer ends the call, a proxy's page does not", async () => {
  for (const status of [401, 403, 404]) {
    const { view } = await inCall({ mic: true, cam: false });
    server.answer.stream = () => html(status);
    await restart();
    await tick(5000);
    assert.equal(view().status, "joined", `${status} from a proxy`);
    server.answer.stream = () => no(status);
    await tick(10_000);
    assert.equal(view().status, "ended", `${status} from the server`);
    assert.deepEqual(running(), []);
    server.answer = {};
    server.stream = 200;
  }
});

test("a server that does not come back ends the call, with everything off", async () => {
  const { view, ends } = await inCall({ mic: true, cam: true });
  await restart();
  await tick(80_000);
  assert.equal(view().status, "joined");
  await tick(20_000);
  assert.equal(view().status, "ended");
  assert.equal(ends(), 1);
  assert.deepEqual(running(), []);
  assert.equal(sent("leave").length, 1);
  const asks = sent("stream").length;
  await tick(60_000);
  assert.equal(sent("stream").length, asks, "nothing goes on afterwards");
});

test("taken out while it was away, the tab comes back once by itself, with the same microphone", async () => {
  const { session, view } = await inCall({ mic: true, cam: false });
  const tracks = running(),
    connections = Connection.all.length;
  await restart();
  await tick(5000);
  server.answer.stream = () => no(409);
  server.answer.join = () => {
    delete server.answer.stream;
    server.stream = 200;
    return Response.json(joinedAs());
  };
  await tick(10_000);
  assert.equal(view().status, "joined");
  assert.equal(view().reconnecting, false);
  const again = sent("join");
  assert.equal(again.length, 2);
  assert.equal(again[1].call, CALL, "only this call, never a new one");
  assert.equal(again[1].client, again[0].client);
  assert.equal(again[1].device, "ask");
  assert.deepEqual(running(), tracks);
  assert.equal(asked, 1, "the microphone was not opened again");
  assert.ok(Connection.all.length > connections, "connected anew: the others dropped this tab");
  assert.ok(Connection.all.slice(0, connections).every((c) => c.closed));
  assert.equal((sent("media").at(-1)!.media as Json).mic, true, "the server forgot it");
  // Out again right away: that is an answer.
  server.answer.stream = () => no(409);
  Source.last.fail(true);
  await tick(5000);
  assert.equal(view().status, "ended");
  assert.equal(sent("join").length, 2);
  assert.deepEqual(running(), []);
  void session;
});

test("who moved the call to another device, or whose call is over, does not come back", async () => {
  for (const [answer, status] of [
    [() => no(409, { code: "already_in_call", options: ["add", "transfer"] }), "replaced"],
    [() => no(404), "ended"],
    [() => no(403), "ended"],
    [() => no(428), "ended"],
  ] as const) {
    const { view } = await inCall({ mic: true, cam: false });
    server.answer.stream = () => no(409);
    server.answer.join = answer;
    Source.last.fail(true);
    await settle();
    assert.equal(view().status, status);
    assert.deepEqual(running(), []);
    server.answer = {};
  }
  // The server is hardly up: the next try joins.
  const { session, view } = await inCall();
  server.answer.stream = () => no(409);
  server.answer.join = () => html(502);
  Source.last.fail(true);
  await settle();
  assert.equal(view().status, "joined");
  server.answer = {};
  await tick(5000);
  assert.equal(view().reconnecting, false);
  await session.leave();
});

test("muted while the server is away: it hears so once it is back", async () => {
  const { session, view } = await inCall({ mic: true, cam: false });
  await restart();
  const before = sent("media").length;
  await session.toggleMic();
  await session.toggleScreen();
  assert.equal(view().mic, false);
  assert.equal(view().screen, true);
  assert.equal(session.notice(), null);
  assert.equal(sent("media").length, before);
  // Three share already by then: it stops here too, and says why.
  server.answer.media = (body) => ((body.media as Json).screen ? no(409) : Response.json({ ok: true }));
  server.stream = 200;
  await tick(10_000);
  assert.equal(view().screen, false);
  assert.deepEqual(running(), []);
  assert.ok(session.notice()?.text);
  assert.deepEqual([(sent("media").at(-1)!.media as Json).mic, (sent("media").at(-1)!.media as Json).screen], [false, false]);
  // A single failed request, the stream never noticed: told again.
  server.answer.media = () => html(502);
  await session.toggleMic();
  assert.equal(view().mic, true);
  server.answer = {};
  const told = sent("media").length;
  await tick(5000);
  assert.equal(sent("media").length, told + 1);
  await session.leave();
});

test("a computer that slept through the call does not walk back into it", async () => {
  const { view } = await inCall({ mic: true, cam: false });
  await tick(4000);
  mock.timers.setTime(Date.now() + 3600_000);
  server.answer.stream = () => no(409);
  await tick(2000);
  Source.last.fail(true);
  await settle();
  assert.equal(view().status, "ended");
  assert.equal(sent("join").length, 1);
  assert.deepEqual(running(), []);
});

test("what happened while the stream was away is caught up on", async () => {
  // An added device whose main one left meanwhile is the main one now.
  const device = "00000000-0000-4000-8000-0000000000d1";
  server.call = callOf([person(ME, { devices: [{ peer: device, media: {}, hand: null, joinedAt: 2 }] }), person(EVA, { media: { camStream: "tab-1" } })]);
  server.answer.join = () => Response.json(joinedAs({ me: { speaker: true, moderator: false, id: ME, name: "Mara", device, added: true } }));
  const { session, view } = await inCall();
  assert.deepEqual([view().peer, view().added], [device, true]);
  await restart();
  server.call = callOf([person(ME), person(EVA, { media: { camStream: "tab-1" } })]);
  server.stream = 200;
  await tick(5000);
  assert.deepEqual([view().peer, view().added], [ME, false]);
  await tick(1000);
  // Somebody reloaded meanwhile: a new connection, the old one is dead.
  const connection = Connection.all.at(-1)!,
    count = Connection.all.length;
  await restart();
  server.call = callOf([person(ME), person(EVA, { media: { camStream: "tab-2" } })]);
  server.stream = 200;
  await tick(5000);
  assert.equal(connection.closed, true);
  assert.equal(Connection.all.length, count + 1);
  // Nothing changed: nothing is made anew.
  await restart();
  server.stream = 200;
  await tick(5000);
  assert.equal(Connection.all.length, count + 1);
  await session.leave();
});

// ---- With a media server ----
const viaMediaServer = () => {
  let tokens = 0;
  const media = () => ({ kind: "livekit", url: "wss://livekit.test", room: CALL, token: `token-${++tokens}` });
  server.call = { ...server.call!, media: "livekit" };
  server.answer.join = () => Response.json(joinedAs({ media: media() }));
  server.answer.token = () => Response.json(media());
};

test("the media server's connection breaks off: a fresh token, the same microphone, and the call goes on", async () => {
  viaMediaServer();
  const { session, view } = await inCall({ mic: true, cam: true });
  const room = Room.all[0],
    tracks = running();
  assert.equal(room.sent.length, 2);
  Room.away = true;
  room.lose();
  await settle();
  assert.equal(view().mediaLost, true);
  assert.equal(view().status, "joined");
  assert.deepEqual(running(), tracks, "microphone and camera go on");
  await tick(30_000);
  assert.equal(view().mediaLost, true);
  assert.ok(room.tokens.length > 3 && room.tokens.length < 12, String(room.tokens.length));
  Room.away = false;
  await tick(25_000);
  assert.equal(view().mediaLost, false);
  assert.equal(room.state, "connected");
  assert.equal(new Set(room.tokens).size, room.tokens.length, "a new token each time");
  assert.deepEqual(room.sent, tracks);
  assert.equal(asked, 2);
  // Leaving is no broken connection: over, and everything off.
  const made = room.tokens.length;
  await session.leave();
  await tick(30_000);
  assert.equal(room.state, "disconnected");
  assert.equal(room.tokens.length, made);
  assert.deepEqual(running(), []);
});

test("no token any more: the media connection is not tried again and again", async () => {
  viaMediaServer();
  const { session, view } = await inCall();
  server.answer.token = () => no(409);
  Room.all[0].lose();
  await tick(60_000);
  assert.equal(sent("token").length, 1);
  assert.equal(view().mediaLost, false);
  await session.leave();
});

test("into a breakout room and back, the microphone goes along", async () => {
  viaMediaServer();
  const { session, view } = await inCall({ mic: true, cam: false });
  const room = Room.all[0],
    tracks = running();
  Source.last.say({ type: "state", call: { ...server.call!, people: [person(ME, { room: 1 }), person(EVA)] } });
  await settle();
  assert.equal(view().room, 1);
  assert.deepEqual(running(), tracks);
  assert.deepEqual(room.sent, tracks);
  // The media server away at that moment: made up for.
  Room.away = true;
  Source.last.say({ type: "state", call: server.call! });
  await settle();
  assert.equal(view().mediaLost, true);
  Room.away = false;
  await tick(5000);
  assert.equal(view().mediaLost, false);
  assert.equal(view().room, 0);
  assert.deepEqual(room.sent, tracks);
  await session.leave();
});

test("switched on while the media server's client reconnects by itself: sent once it is back", async () => {
  viaMediaServer();
  const { session } = await inCall();
  const room = Room.all[0];
  room.stumble();
  await session.toggleMic();
  assert.deepEqual(room.sent, []);
  room.recover();
  await settle();
  assert.deepEqual(room.sent, running());
  assert.equal(room.sent.length, 1);
  // It breaks off with the camera on its way: muting is told at once all the same.
  Room.slow = [];
  const cam = session.toggleCam();
  await settle();
  room.stumble();
  const mute = session.toggleMic();
  await settle();
  assert.equal((sent("media").at(-1)!.media as Json).mic, false);
  room.recover();
  Room.publish();
  await Promise.all([cam, mute]);
  await settle();
  assert.deepEqual(room.sent, running());
  assert.equal(room.sent.length, 1);
  await session.leave();
});

test("each device is sent once, however slow the media server takes it", async () => {
  viaMediaServer();
  const { session } = await inCall();
  const room = Room.all[0];
  // Two changes while the first is still on its way.
  Room.slow = [];
  const mic = session.toggleMic(),
    cam = session.toggleCam();
  await settle();
  Room.publish();
  await Promise.all([mic, cam]);
  assert.deepEqual(new Set(room.sent), new Set(running()));
  assert.equal(room.sent.length, 2);
  await session.toggleMic();
  assert.deepEqual(room.sent, running(), "muted: nothing of it is left");
  // The connection breaks off in the middle: on the new one everything once.
  Room.slow = [];
  const again = session.toggleMic();
  await settle();
  room.lose();
  Room.publish();
  await again;
  await tick(5000);
  assert.equal(room.state, "connected");
  assert.deepEqual(new Set(room.sent), new Set(running()));
  assert.equal(room.sent.length, 2);
  await session.leave();
});

test("a new connection to the media server knows whose cameras the screen shows", async () => {
  viaMediaServer();
  const asks: [boolean, number | null][] = [];
  const camera = { kind: "video", source: "camera", setSubscribed: (on: boolean) => void asks.push([on, null]), setVideoQuality: (q: number) => void (asks.at(-1)![1] = q) };
  Room.others.set(EVA, { identity: EVA, trackPublications: new Map([["cam", camera]]), getTrackPublication: () => undefined });
  const { session } = await inCall();
  session.setVisible([EVA], EVA);
  assert.deepEqual(asks.at(-1), [true, 2]);
  const join = server.answer.join;
  server.answer.stream = () => no(409);
  server.answer.join = (body) => {
    delete server.answer.stream;
    return join(body);
  };
  Source.last.fail(true);
  await tick(3000);
  assert.equal(Room.all.length, 2);
  assert.deepEqual(asks.at(-1), [true, 2], "large as before");
  await session.leave();
});

test("into a breakout room while the connection is made anew: not left behind in the old one", async () => {
  viaMediaServer();
  const { session, view } = await inCall({ mic: true, cam: false });
  // The new connection takes a while; the rooms open meanwhile.
  const join = server.answer.join;
  server.answer.stream = () => no(409);
  server.answer.join = (body) => {
    delete server.answer.stream;
    return join(body);
  };
  Room.away = true;
  Source.last.fail(true);
  await settle();
  let give = () => {};
  const token = server.answer.token;
  server.answer.token = async (body) => {
    const answer = await token(body);
    await new Promise<void>((resolve) => (give = resolve));
    return answer;
  };
  await tick(2000);
  server.answer.token = token;
  Room.away = false;
  const tokens = sent("token").length;
  Source.last.say({ type: "state", call: { ...server.call!, people: [person(ME, { room: 1 }), person(EVA)] } });
  give();
  await tick(2000);
  assert.equal(view().room, 1);
  assert.equal(view().mediaLost, false);
  assert.ok(sent("token").length > tokens, "a token for the new room");
  const connected = Room.all.filter((r) => r.state === "connected");
  assert.equal(connected.length, 1);
  assert.deepEqual(connected[0].sent, running());
  await session.leave();
});

test("a tab the browser froze sends again with a new microphone; its camera is off and says so", async () => {
  viaMediaServer();
  const { session, view } = await inCall({ mic: true, cam: true });
  // The client's own handler for a frozen page.
  await Room.all[0].disconnect();
  await tick(5000);
  assert.deepEqual(
    running().map((t) => t.kind),
    ["audio"],
  );
  assert.deepEqual(Room.all[0].sent, running());
  assert.deepEqual([view().mic, view().cam, view().mediaLost], [true, false, false]);
  await session.leave();
  assert.deepEqual(running(), []);
});

test("server and media server both restart: back into the call first, sound when the media server answers", async () => {
  viaMediaServer();
  const { session, view } = await inCall({ mic: true, cam: false });
  const tracks = running();
  const join = server.answer.join;
  Room.away = true;
  Room.all[0].lose();
  await restart();
  await tick(5000);
  server.answer.stream = () => no(409);
  server.answer.join = (body) => {
    delete server.answer.stream;
    server.stream = 200;
    return join(body);
  };
  await tick(10_000);
  assert.equal(sent("join").length, 2);
  assert.deepEqual([view().status, view().reconnecting, view().mediaLost], ["joined", false, true]);
  // The stream breaks once more before the media server is there: not left at that.
  const streams = Source.all.length;
  Source.last.fail(true);
  await tick(5000);
  assert.ok(Source.all.length > streams, "opened again");
  assert.equal(view().status, "joined");
  Room.away = false;
  await tick(25_000);
  assert.deepEqual([view().status, view().reconnecting, view().mediaLost], ["joined", false, false]);
  const connected = Room.all.filter((r) => r.state === "connected");
  assert.equal(connected.length, 1, "one connection, no second self");
  assert.deepEqual(connected[0].sent, tracks);
  await session.leave();
  assert.ok(Room.all.every((r) => r.state === "disconnected"));
  assert.deepEqual(running(), []);
});

test("both away for a minute: sound comes back shortly after the server", async () => {
  viaMediaServer();
  const { session, view } = await inCall({ mic: true, cam: false });
  Room.all[0].lose();
  await restart();
  await tick(60_000);
  assert.deepEqual([view().reconnecting, view().mediaLost], [true, true]);
  assert.equal(sent("token").length, 0, "nothing is asked for meanwhile");
  server.stream = 200;
  for (let i = 0; i < 40 && view().reconnecting; i++) await tick(250);
  assert.equal(view().reconnecting, false);
  await tick(4000);
  assert.equal(view().mediaLost, false);
  assert.deepEqual(Room.all[0].sent, running());
  await session.leave();
});

test("an added device takes over while the media server is away: one connection, as the main device", async () => {
  viaMediaServer();
  const join = server.answer.join;
  server.answer.join = async (body) => Response.json({ ...((await (await join(body)).json()) as Json), me: { speaker: true, moderator: false, id: ME, name: "Mara", device: "added-1", added: true } });
  const { session, view } = await inCall();
  assert.equal(view().added, true);
  Room.away = true;
  Source.last.say({ type: "promoted" });
  await settle();
  assert.deepEqual([view().added, view().peer, view().mediaLost], [false, ME, true]);
  await tick(10_000);
  Room.away = false;
  await tick(25_000);
  assert.equal(view().mediaLost, false);
  assert.equal(Room.all.filter((r) => r.state === "connected").length, 1);
  await session.leave();
  assert.ok(Room.all.every((r) => r.state === "disconnected"));
});
