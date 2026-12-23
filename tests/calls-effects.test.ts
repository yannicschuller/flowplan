// The media of a call beyond microphone and camera (modules/calls/ui/,
// modules/calls/video-effects.ts): which way a camera effect is drawn and its
// fallbacks (the camera's own blur, the person segmentation, the oval
// without a model, nothing at all), the mask's arithmetic, the stored
// choice; a shared screen's sound in the mesh (its own slot, added only
// when needed) and several shared screens at once. The drawing itself, the
// model and RNNoise run in the browser spec (tests/browser/calls-media.spec.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blurRadius,
  blurScale,
  choosePipeline,
  coverRect,
  effectNotice,
  effectSize,
  FRAME_SAMPLES,
  frameDue,
  maskToAlpha,
  MIN_EFFECT_WIDTH,
  parseEffect,
  personMaskIndex,
  slowFrames,
  smallerEffectWidth,
  type EffectSupport,
  type VideoEffect,
} from "../modules/calls/video-effects";
import { CALL_MAX_SCREENS, screensFull } from "../modules/shared/limits";
import { meshTransport } from "../modules/calls/ui/mesh-transport";
import { screenShares, screensShared, type SessionView } from "../modules/calls/ui/call-session";
import type { Participant } from "../modules/calls/store";

const blur: VideoEffect = { kind: "blur", strength: "light" };
const picture: VideoEffect = { kind: "image", image: "forest" };
const support = (s: Partial<EffectSupport> = {}): EffectSupport => ({ canvas: true, native: false, segmentation: "unknown", ...s });

test("an effect is drawn the best way the device has, the oval standing in for the model", () => {
  assert.equal(choosePipeline({ kind: "none" }, support({ native: true })), "none");
  // The camera's own blur first – for a blur only.
  assert.equal(choosePipeline(blur, support({ native: true, segmentation: "ready" })), "native");
  assert.equal(choosePipeline(picture, support({ native: true, segmentation: "ready" })), "segment");
  // The model ready: the person cut out.
  assert.equal(choosePipeline(blur, support({ segmentation: "ready" })), "segment");
  // Loading, or failed: the oval (a picture becomes a blur).
  assert.equal(choosePipeline(blur, support({ segmentation: "loading" })), "oval");
  assert.equal(choosePipeline(picture, support({ segmentation: "failed" })), "oval");
  // No canvas stream at all: nothing possible – the camera's own blur still is.
  assert.equal(choosePipeline(blur, support({ canvas: false })), "unavailable");
  assert.equal(choosePipeline(picture, support({ canvas: false, native: true })), "unavailable");
  assert.equal(choosePipeline(blur, support({ canvas: false, native: true })), "native");
});

test("the screen says when an effect is simpler than chosen or impossible – not while the model loads", () => {
  assert.equal(effectNotice(blur, "oval", "loading"), null);
  assert.equal(effectNotice(blur, "oval", "failed"), "simple");
  assert.equal(effectNotice(picture, "oval", "failed"), "simple");
  assert.equal(effectNotice(blur, "unavailable", "unknown"), "unavailable");
  assert.equal(effectNotice(blur, "segment", "ready"), null);
  assert.equal(effectNotice(blur, "native", "unknown"), null);
  assert.equal(effectNotice({ kind: "none" }, "unavailable", "failed"), null);
});

test("blur without the canvas's filter, sizes and frame of a phone, a picture covering the frame", () => {
  // Stronger: a larger radius, a smaller detour.
  assert.ok(blurRadius(1280, "strong") > blurRadius(1280, "light"));
  assert.ok(blurRadius(160, "light") >= 5, "never too little to see");
  assert.ok(blurScale("strong") < blurScale("light"));
  // Phones draw at most 640 wide, others 1280 – never larger than the camera, even sizes.
  assert.deepEqual(effectSize(1280, 720, true), { width: 640, height: 360 });
  assert.deepEqual(effectSize(1920, 1080, false), { width: 1280, height: 720 });
  assert.deepEqual(effectSize(640, 480, false), { width: 640, height: 480 });
  assert.deepEqual(effectSize(0, 0, false), { width: 0, height: 0 });
  const odd = effectSize(1279, 719, false);
  assert.equal(odd.width % 2, 0);
  assert.equal(odd.height % 2, 0);
  // A 4:3 picture on a 16:9 frame: cut at the top and bottom, centred.
  assert.deepEqual(coverRect(400, 300, 1600, 900), { x: 0, y: -150, width: 1600, height: 1200 });
  assert.deepEqual(coverRect(0, 0, 10, 10), { x: 0, y: 0, width: 10, height: 10 });
});

test("a device too slow for the effects: frames spaced out and drawn smaller, so the page keeps answering (#1198)", () => {
  // Quick frames: every tick of 15 a second; ticks that queued up (closer than half a slot) are skipped.
  assert.equal(frameDue(67, 10, 15), true);
  assert.equal(frameDue(20, 10, 15), false);
  // A frame of 100 ms: the next one only 200 ms after it started – half the time stays free.
  assert.equal(frameDue(134, 100, 15), false);
  assert.equal(frameDue(200, 100, 15), true);
  // The typical frame decides, not a single slow one (the model's first run).
  const quick = Array(FRAME_SAMPLES - 1).fill(8);
  assert.equal(slowFrames([...quick, 400], 15), false);
  assert.equal(slowFrames(Array(FRAME_SAMPLES - 1).fill(60), 15), false, "not before enough frames");
  assert.equal(slowFrames(Array(FRAME_SAMPLES).fill(60), 15), true);
  assert.equal(slowFrames(Array(FRAME_SAMPLES).fill(20), 15), false);
  // Smaller a step at a time, even widths, down to the smallest.
  assert.equal(smallerEffectWidth(1280), 960);
  assert.equal(smallerEffectWidth(960), 720);
  assert.equal(smallerEffectWidth(400), MIN_EFFECT_WIDTH);
  assert.equal(smallerEffectWidth(MIN_EFFECT_WIDTH), null);
  assert.deepEqual(effectSize(1280, 720, false, 960), { width: 960, height: 540 });
  assert.deepEqual(effectSize(1280, 720, true, 960), { width: 640, height: 360 }, "the phone's cap still holds");
});

test("the mask: the person's mask by its label, smoothed over frames, soft only at the edge", () => {
  assert.equal(personMaskIndex(["background", "person"], 2), 1);
  assert.equal(personMaskIndex(["person", "background"], 2), 0);
  assert.equal(personMaskIndex([], 1), 0);
  assert.equal(personMaskIndex([], 2), 1);
  assert.equal(personMaskIndex(["hair", "body"], 6), 5);
  const previous = new Float32Array(4);
  const out = new Uint8ClampedArray(16);
  maskToAlpha(new Float32Array([0, 1, 0.5, Number.NaN]), previous, out, 0.25, 0.75, 0);
  assert.deepEqual([out[3], out[7], out[11], out[15]], [0, 255, 128, 0]);
  assert.deepEqual([out[4], out[5], out[6]], [0, 0, 0]);
  // With the previous frame kept: a pixel that jumps does not flicker fully.
  const keep = new Float32Array([1, 1, 1, 1]);
  maskToAlpha(new Float32Array([0, 0, 0, 0]), keep, out, 0.25, 0.75, 0.5);
  assert.ok(Math.abs(keep[0] - 0.5) < 1e-6);
  assert.equal(out[3], 128);
});

test("the choice stored on the device is checked", () => {
  assert.deepEqual(parseEffect({ kind: "blur", strength: "strong" }), { kind: "blur", strength: "strong" });
  assert.deepEqual(parseEffect({ kind: "blur", strength: "max" }), { kind: "blur", strength: "light" });
  assert.deepEqual(parseEffect({ kind: "image", image: "sea" }), { kind: "image", image: "sea" });
  assert.deepEqual(parseEffect({ kind: "image", image: "own" }), { kind: "image", image: "own" });
  assert.deepEqual(parseEffect({ kind: "image", image: "https://example.test/x.png" }), { kind: "none" });
  assert.deepEqual(parseEffect("blur"), { kind: "none" });
  assert.deepEqual(parseEffect(null), { kind: "none" });
});

// The mesh with stand-in connections (as in tests/calls-mesh.test.ts).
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
    private readonly incoming?: RTCRtpReceiver,
  ) {}
  get receiver(): RTCRtpReceiver {
    return this.incoming ?? unsupported();
  }
}

class FakePC extends EventTarget implements RTCPeerConnection {
  static all: FakePC[] = [];
  transceivers: FakeTransceiver[] = [];
  signalingState: RTCSignalingState = "stable";
  localDescription: RTCSessionDescription | null = null;
  remoteDescription: RTCSessionDescription | null = null;
  addIceCandidate = unsupported;
  setRemoteDescription = unsupported;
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
    this.localDescription = { type: "offer", sdp: "offer", toJSON: () => ({ type: "offer", sdp: "offer" }) };
    this.signalingState = "have-local-offer";
  }
  close() {}
  receiveTrack(kind: "audio" | "video", source: MediaStream) {
    const received = track(kind);
    const receiver: RTCRtpReceiver = {
      track: received, jitterBufferTarget: null, transform: null, transport: null,
      getContributingSources: unsupported, getParameters: unsupported,
      getStats: unsupported, getSynchronizationSources: unsupported,
    };
    const transceiver = new FakeTransceiver(kind, "recvonly", [source], receiver);
    const event = Object.assign(new Event("track"), { track: received, streams: [source], receiver, transceiver });
    if (!this.ontrack) throw new Error("Missing track handler");
    this.ontrack(event);
  }
}
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

test("a screen's sound: its own slot in the screen's stream, added only once shared; the others tell it from the microphone", async () => {
  FakePC.all = [];
  const t = meshTransport({ selfId: "a", iceServers: [], send: () => {}, connection: (config) => new FakePC(config), stream });
  t.setPeers([{ id: "b", speaker: true }], true);
  await flush();
  const pc = FakePC.all[0];
  assert.equal(pc.transceivers.length, 3, "no fourth slot before a screen with sound");
  const mic = track("audio");
  const shown = track("video");
  const sound = track("audio");
  await t.setLocal({ audio: mic, camera: null, screen: shown, screenAudio: sound });
  assert.deepEqual(pc.transceivers.map((x) => [x.kind, x.direction]), [["audio", "sendonly"], ["video", "sendonly"], ["video", "sendonly"], ["audio", "sendonly"]]);
  assert.equal(pc.transceivers[3].streams[0].id, t.streamIds.screen);
  assert.equal(pc.transceivers[3].sender.track, sound);
  // Stopped: the slot stays (no renegotiation), empty.
  await t.setLocal({ audio: mic, camera: null, screen: null, screenAudio: null });
  assert.equal(pc.transceivers.length, 4);
  assert.equal(pc.transceivers[3].sender.track, null);

  // What arrives: the microphone in the camera's stream, the sound in the screen's.
  t.setPeers([{ id: "b", speaker: true, camStream: "cam-b", screenStream: "screen-b" }], true);
  const camB = stream("cam-b"),
    screenB = stream("screen-b");
  pc.receiveTrack("audio", camB);
  pc.receiveTrack("video", screenB);
  pc.receiveTrack("audio", screenB);
  const [b] = t.remote();
  assert.equal(b.audio, camB);
  assert.equal(b.screen, screenB);
  assert.equal(b.screenAudio, screenB);
  t.close();
});

const person = (id: string, name: string, media: Partial<Participant["media"]>, room = 0): Participant => ({
  id,
  name,
  speaker: true,
  admitted: false,
  hand: null,
  media: { mic: false, cam: false, screen: false, ...media },
  joinedAt: 0,
  room,
  moderator: false,
});

test("several screens at once: each share with its person and sound, this tab's first; at most three per room", () => {
  const own = stream("own-screen");
  const view: SessionView = {
    status: "joined", error: null, context: { kind: "page", id: "board" }, right: "speak", speaker: true,
    mode: "full", mic: false, cam: false, blur: false, effect: { kind: "none" }, lastEffect: blur,
    effectPipeline: null, effectNotice: null, ownBackground: false, noise: false, noiseActive: false,
    shareAudio: true, hand: false, preview: null, chat: [], unread: 0, reactions: [], pointers: [],
    devices: [], choice: {}, turn: false, stalled: [], googleStun: false, moderator: false, speaking: [],
    broadcasts: [], votes: [], added: false, sound: true, deviceChoice: null, promoted: false, handedOver: false,
    quality: {}, ownQuality: "unknown", lowered: false, audioOnly: false, suggestAudioOnly: false,
    talking: false, pointersAllowed: false,
    peer: "me",
    self: { id: "me", name: "Ich" },
    room: 0,
    screen: true,
    screenAudio: true,
    screenPreview: own,
    call: {
      id: "call", context: "page:board", startedAt: 0, startedBy: "me", mode: "full", media: "mesh",
      features: { mediaServer: false, maxPeople: 12, recording: false, breakouts: true, webinar: false },
      boards: { context: true, create: false }, webinar: false, breakout: null, recording: null, questions: [],
      coModerators: [], captions: null, captionsAvailable: false, captionInfo: { server: false, encrypted: null }, polls: [], pageShare: null, displays: false,
      people: [
        person("me", "Ich", { screen: true }),
        person("b", "Ben", { screen: true, screenAudio: true }),
        person("c", "Cleo", { screen: true }),
        person("d", "Dora", { screen: true }, 1),
        person("e", "Emil", { cam: true }),
      ],
    },
    remote: [
      { userId: "b", audio: null, camera: null, screen: stream("b-screen"), screenAudio: null, state: "connected" },
      { userId: "c", audio: null, camera: null, screen: stream("c-screen"), screenAudio: null, state: "connected" },
      { userId: "d", audio: null, camera: null, screen: stream("d-screen"), screenAudio: null, state: "connected" },
    ],
  };
  const shares = screenShares(view);
  assert.deepEqual(
    shares.map((s) => [s.peer, s.name, s.mine, s.audio, s.stream.id]),
    [
      ["me", "Ich", true, true, "own-screen"],
      ["b", "Ben", false, true, "b-screen"],
      ["c", "Cleo", false, false, "c-screen"],
    ],
  );
  // Dora shares in a breakout room: not counted here.
  assert.equal(screensShared(view), 3);
  assert.equal(CALL_MAX_SCREENS, 3);
  assert.equal(screensFull(2), false);
  assert.equal(screensFull(3), true);
  // A share whose stream has not arrived yet shows nothing (yet).
  assert.equal(screenShares({ ...view, remote: [] }).length, 1);
});
