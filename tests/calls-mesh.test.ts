// The WebRTC mesh of calls (#952, modules/calls/ui/mesh-transport.ts) with
// stand-in connections: who sends what, listeners only receive, candidates
// wait for their description, a glare resolves to one side, peers that
// left are closed. The real connections run in the browser spec
// (tests/browser/calls.spec.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { meshTransport } from "../modules/calls/ui/mesh-transport";
import type { MeshSignal } from "../modules/calls/ui/transport";

type Sent = MeshSignal;
function unsupported(): never {
  throw new Error("Unexpected WebRTC operation");
}

function track(kind: "audio" | "video"): MediaStreamTrack {
  return Object.assign(new EventTarget(), {
    kind, id: crypto.randomUUID(), label: kind, enabled: true, muted: false, readyState: "live" as const,
    contentHint: "", onended: null, onmute: null, onunmute: null,
    applyConstraints: unsupported, clone: unsupported, getCapabilities: unsupported,
    getConstraints: unsupported, getSettings: unsupported, stop: unsupported,
  });
}

let streams = 0;
function stream(id = `s${++streams}`): MediaStream {
  const tracks: MediaStreamTrack[] = [];
  return Object.assign(new EventTarget(), {
    id, active: true, onaddtrack: null, onremovetrack: null,
    addTrack(t: MediaStreamTrack) { tracks.push(t); },
    getTracks: () => [...tracks],
    getTrackById: (key: string) => tracks.find((t) => t.id === key) ?? null,
    getAudioTracks: () => tracks.filter((t) => t.kind === "audio"),
    getVideoTracks: () => tracks.filter((t) => t.kind === "video"),
    clone: unsupported, removeTrack: unsupported,
  });
}

class FakeSender implements RTCRtpSender {
  track: MediaStreamTrack | null = null;
  params: RTCRtpSendParameters = { encodings: [{}], codecs: [], headerExtensions: [], rtcp: {}, transactionId: "1" };
  dtmf = null;
  transform = null;
  transport = null;
  getStats = unsupported;
  setStreams = unsupported;
  async replaceTrack(track: MediaStreamTrack | null) {
    this.track = track;
  }
  getParameters() {
    return this.params;
  }
  async setParameters(p: RTCRtpSendParameters) {
    this.params = p;
  }
}

class FakeTransceiver implements RTCRtpTransceiver {
  sender = new FakeSender();
  currentDirection = null;
  mid = null;
  setCodecPreferences = unsupported;
  stop = unsupported;
  constructor(
    readonly kind: string,
    public direction: RTCRtpTransceiverDirection,
    readonly streams: MediaStream[],
  ) {}
  get receiver(): RTCRtpReceiver {
    return unsupported();
  }
}

class FakePC extends EventTarget implements RTCPeerConnection {
  static all: FakePC[] = [];
  transceivers: FakeTransceiver[] = [];
  signalingState: RTCSignalingState = "stable";
  localDescription: RTCSessionDescription | null = null;
  remoteDescription: RTCSessionDescription | null = null;
  candidates: (RTCIceCandidateInit | null)[] = [];
  closed = false;
  onnegotiationneeded: RTCPeerConnection["onnegotiationneeded"] = null;
  ontrack: RTCPeerConnection["ontrack"] = null;
  onicecandidate = null;
  onconnectionstatechange = null;
  connectionState: RTCPeerConnectionState = "new";
  iceConnectionState: RTCIceConnectionState = "new";
  iceGatheringState: RTCIceGatheringState = "new";
  canTrickleIceCandidates = null;
  currentLocalDescription = null;
  currentRemoteDescription = null;
  pendingLocalDescription = null;
  pendingRemoteDescription = null;
  sctp = null;
  ondatachannel = null;
  onicecandidateerror = null;
  oniceconnectionstatechange = null;
  onicegatheringstatechange = null;
  onsignalingstatechange = null;
  addTrack = unsupported;
  createAnswer = unsupported;
  createDataChannel = unsupported;
  createOffer = unsupported;
  getReceivers = unsupported;
  getSenders = unsupported;
  getStats = unsupported;
  removeTrack = unsupported;
  restartIce = unsupported;
  setConfiguration = unsupported;
  constructor(readonly config: RTCConfiguration) {
    super();
    FakePC.all.push(this);
  }
  getConfiguration() {
    return this.config;
  }
  getTransceivers() {
    return this.transceivers;
  }
  addTransceiver(kind: string | MediaStreamTrack, init: RTCRtpTransceiverInit = {}) {
    if (kind !== "audio" && kind !== "video") return unsupported();
    const t = new FakeTransceiver(kind, init.direction ?? "sendrecv", init.streams ?? []);
    this.transceivers.push(t);
    queueMicrotask(() => this.onnegotiationneeded?.(new Event("negotiationneeded")));
    return t;
  }
  async setLocalDescription() {
    const type = this.signalingState === "have-remote-offer" ? "answer" : "offer";
    const sdp = `${type} ${this.transceivers.map((t) => t.direction).join(",")}`;
    this.localDescription = { type, sdp, toJSON: () => ({ type, sdp }) };
    this.signalingState = type === "offer" ? "have-local-offer" : "stable";
  }
  async setRemoteDescription(d: RTCSessionDescriptionInit) {
    this.remoteDescription = { type: d.type, sdp: d.sdp ?? "", toJSON: () => d };
    this.signalingState = d.type === "offer" ? "have-remote-offer" : "stable";
  }
  async addIceCandidate(c: RTCIceCandidateInit | null = null) {
    this.candidates.push(c);
  }
  close() {
    this.closed = true;
  }
}
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};
function mesh(selfId: string) {
  const sent: Sent[] = [];
  const t = meshTransport({
    selfId,
    iceServers: [],
    send: (s) => sent.push(s),
    connection: (config) => new FakePC(config),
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
  const mic = track("audio");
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
