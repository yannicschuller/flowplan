// The WebRTC mesh of calls (#952, components/calls/mesh-transport.ts) with
// stand-in connections: who sends what, listeners only receive, candidates
// wait for their description, a glare resolves to one side, peers that
// left are closed. The real connections run in the browser spec
// (tests/browser/calls.spec.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { meshTransport, OFFER_RESEND_MS, OFFER_RETRY_MS } from "../components/calls/mesh-transport";
import type { MeshSignal } from "../components/calls/transport";

type Sent = MeshSignal;
class FakeSender {
  track: unknown = null;
  params = { encodings: [{}] as Record<string, unknown>[] };
  async replaceTrack(track: unknown) {
    this.track = track;
  }
  getParameters() {
    return this.params;
  }
  async setParameters(p: { encodings: Record<string, unknown>[] }) {
    this.params = p;
  }
}
class FakeTransceiver {
  sender = new FakeSender();
  constructor(
    readonly kind: string,
    public direction: string,
    readonly streams: { id: string }[],
  ) {}
}
class FakePC {
  static all: FakePC[] = [];
  transceivers: FakeTransceiver[] = [];
  signalingState = "stable";
  localDescription: { type: string; sdp: string } | null = null;
  remoteDescription: { type: string; sdp: string } | null = null;
  candidates: unknown[] = [];
  closed = false;
  needed = false;
  onnegotiationneeded: (() => void) | null = null;
  onicecandidate: ((e: { candidate: null }) => void) | null = null;
  ontrack: ((e: unknown) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  connectionState = "new";
  constructor(readonly config: unknown) {
    FakePC.all.push(this);
  }
  addTransceiver(kind: string, init: { direction: string; streams: { id: string }[] }) {
    const t = new FakeTransceiver(kind, init.direction, init.streams);
    this.transceivers.push(t);
    // One event for everything added at once, as in browsers.
    if (!this.needed) {
      this.needed = true;
      queueMicrotask(() => {
        this.needed = false;
        this.onnegotiationneeded?.();
      });
    }
    return t;
  }
  restartIce() {
    this.onnegotiationneeded?.();
  }
  // As in browsers: the description's text grows with the candidates.
  gather(candidate: string) {
    if (this.localDescription) this.localDescription = { ...this.localDescription, sdp: `${this.localDescription.sdp} ${candidate}` };
  }
  async setLocalDescription(d?: { type: string }) {
    if (d?.type === "rollback") {
      this.signalingState = "stable";
      this.localDescription = null;
      return;
    }
    const type = this.signalingState === "have-remote-offer" ? "answer" : "offer";
    this.localDescription = { type, sdp: `${type} ${this.transceivers.map((t) => t.direction).join(",")}` };
    this.signalingState = type === "offer" ? "have-local-offer" : "stable";
  }
  async setRemoteDescription(d: { type: string; sdp: string }) {
    if (d.type === "answer" && this.signalingState !== "have-local-offer") throw new Error("InvalidStateError");
    this.remoteDescription = d;
    this.signalingState = d.type === "offer" ? "have-remote-offer" : "stable";
  }
  async addIceCandidate(c: unknown) {
    this.candidates.push(c);
  }
  close() {
    this.closed = true;
  }
}
let streams = 0;
const stream = () => ({ id: `s${++streams}`, addTrack() {} }) as unknown as MediaStream;
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};
function mesh(selfId: string) {
  const sent: Sent[] = [];
  const t = meshTransport({
    selfId,
    iceServers: [],
    send: (s) => sent.push(s),
    connection: (config) => new FakePC(config) as unknown as RTCPeerConnection,
    stream,
  });
  return { t, sent };
}
const pcOf = (n: number) => FakePC.all[FakePC.all.length - n];

test("a speaker sends three send-only slots to each peer, a listener none", async () => {
  FakePC.all = [];
  const speaker = mesh("a");
  speaker.t.setPeers([{ id: "a", speaker: true }, { id: "b", speaker: false }], true);
  await flush();
  const pc = FakePC.all[0];
  assert.deepEqual(pc.transceivers.map((t) => [t.kind, t.direction]), [["audio", "sendonly"], ["video", "sendonly"], ["video", "sendonly"]]);
  // Camera and microphone share one stream, the screen has its own.
  assert.equal(pc.transceivers[0].streams[0].id, speaker.t.streamIds.camera);
  assert.equal(pc.transceivers[2].streams[0].id, speaker.t.streamIds.screen);
  assert.equal(speaker.sent.find((s) => s.kind === "offer")?.to, "b");

  const listener = mesh("c");
  listener.t.setPeers([{ id: "a", speaker: true }, { id: "c", speaker: false }], false);
  await flush();
  assert.equal(pcOf(1).transceivers.length, 0);
  assert.equal(listener.sent.length, 0, "nothing to offer");
  // Let speak: the slots come; taken back: they go inactive.
  listener.t.setPeers([{ id: "a", speaker: true }, { id: "c", speaker: true }], true);
  await flush();
  assert.deepEqual(pcOf(1).transceivers.map((t) => t.direction), ["sendonly", "sendonly", "sendonly"]);
  listener.t.setPeers([{ id: "a", speaker: true }, { id: "c", speaker: false }], false);
  assert.deepEqual(pcOf(1).transceivers.map((t) => t.direction), ["inactive", "inactive", "inactive"]);
  speaker.t.close();
  listener.t.close();
});

test("tracks swap without renegotiating; the call's size caps the encoder", async () => {
  FakePC.all = [];
  const m = mesh("a");
  m.t.setPeers([{ id: "b", speaker: true }], true);
  await flush();
  const mic = { kind: "audio" } as unknown as MediaStreamTrack;
  await m.t.setLocal({ audio: mic, camera: null, screen: null });
  assert.equal(FakePC.all[0].transceivers[0].sender.track, mic);
  m.t.setMode("reduced");
  assert.equal(FakePC.all[0].transceivers[1].sender.params.encodings[0].maxBitrate, 350_000);
  assert.equal(FakePC.all[0].transceivers[1].sender.params.encodings[0].maxFramerate, 15);
  m.t.close();
});

test("an offer from an unknown peer is answered; candidates wait for it; glare: the polite side gives way", async () => {
  FakePC.all = [];
  // "b" > "a": b is polite.
  const b = mesh("b");
  b.t.receive("a", { kind: "ice", candidate: { candidate: "c1" } });
  await flush();
  const pc = FakePC.all[0];
  assert.deepEqual(pc.candidates, [], "no description yet");
  b.t.receive("a", { kind: "offer", sdp: "offer x" });
  await flush();
  assert.deepEqual(pc.candidates, [{ candidate: "c1" }]);
  assert.equal(b.sent.at(-1)?.kind, "answer");

  const a = mesh("a");
  a.t.setPeers([{ id: "b", speaker: true }], true);
  await flush();
  const mine = pcOf(1);
  assert.equal(mine.signalingState, "have-local-offer");
  // The impolite side ignores the colliding offer.
  a.t.receive("b", { kind: "offer", sdp: "offer y" });
  await flush();
  assert.equal(mine.remoteDescription, null);
  a.t.close();
  b.t.close();
});

test("peers that left are closed; leaving says bye to the others", async () => {
  FakePC.all = [];
  const m = mesh("a");
  m.t.setPeers([{ id: "b", speaker: false }, { id: "c", speaker: false }], false);
  const [pb, pc] = FakePC.all;
  m.t.setPeers([{ id: "c", speaker: false }], false);
  assert.equal(pb.closed, true);
  assert.equal(pc.closed, false);
  m.t.close();
  assert.equal(pc.closed, true);
  assert.deepEqual(m.sent.filter((s) => s.kind === "bye"), [{ kind: "bye", to: "c" }]);
});

// Who joins is announced before their event stream stands: an offer sent
// until then is lost. The impolite side ignores the newcomer's own offer, and
// a listener makes none – without a retry both wait for each other for good.
test("an offer that got lost is sent again, also once candidates were found; then made anew", async (ctx) => {
  ctx.mock.timers.enable({ apis: ["setTimeout"] });
  FakePC.all = [];
  const a = mesh("a");
  a.t.setPeers([{ id: "b", speaker: true }], true);
  await flush();
  const pc = FakePC.all[0];
  const offers = () => a.sent.filter((s) => s.kind === "offer");
  assert.equal(offers().length, 1);
  pc.gather("candidate:1");
  // Their offer collides and is ignored: it does not end the wait.
  a.t.receive("b", { kind: "offer", sdp: "offer y" });
  await flush();
  assert.equal(pc.remoteDescription, null);

  ctx.mock.timers.tick(OFFER_RESEND_MS);
  await flush();
  assert.equal(offers().length, 2, "sent again");
  assert.match((offers()[1] as { sdp: string }).sdp, /candidate:1/);
  assert.equal(pc.signalingState, "have-local-offer", "the same offer still waits");

  // Never answered: taken back and made anew.
  for (let t = OFFER_RESEND_MS; t < OFFER_RETRY_MS; t += OFFER_RESEND_MS) {
    ctx.mock.timers.tick(OFFER_RESEND_MS);
    await flush();
  }
  assert.doesNotMatch((offers().at(-1) as { sdp: string }).sdp, /candidate:1/, "a new offer");
  assert.equal(pc.signalingState, "have-local-offer");

  // Answered: nothing more is sent, and a second answer does no harm.
  const warn = ctx.mock.method(console, "warn", () => {});
  a.t.receive("b", { kind: "answer", sdp: "answer 1" });
  a.t.receive("b", { kind: "answer", sdp: "answer 2" });
  await flush();
  assert.equal(pc.remoteDescription!.sdp, "answer 1");
  assert.equal(warn.mock.callCount(), 0);
  const count = offers().length;
  ctx.mock.timers.tick(OFFER_RETRY_MS * 2);
  await flush();
  assert.equal(offers().length, count);
  a.t.close();
});
