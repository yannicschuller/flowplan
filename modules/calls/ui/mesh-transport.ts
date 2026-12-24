// The WebRTC mesh (#952): every browser in a call has one RTCPeerConnection
// to every other and sends them its microphone, camera and screen directly
// (DTLS-SRTP – the server never sees the media). The server only relays the
// signalling (modules/calls/signal.ts) and checks every message.
//
// Negotiation follows the "perfect negotiation" pattern: both sides may
// offer at any time; on a collision the polite side (the larger user id)
// gives way. Each sender has three fixed slots of its own – audio, camera,
// screen – as send-only transceivers made with addTransceiver (so they
// never get mixed up with the other side's), whose tracks are swapped with
// replaceTrack (no renegotiation for muting or switching the camera). A
// listener (modules/calls/rights.ts) has no slots at all: its descriptions only
// receive, which the server checks. Let speak, it adds them; taken back,
// they go inactive.
import { z } from "zod";
import { CAMERA_QUALITY, SCREEN_QUALITY, type CallMode } from "@/modules/shared/limits";
import type { CallTransport, LocalTracks, MeshSignal, PeerState, RemoteMedia, TransportPeer, TransportStats } from "./transport";
import { relayOf, sampleOf } from "./call-stats";

// A shared screen's sound has a fourth slot (audio, in the screen's
// stream), added only once someone shares a screen with sound: until then
// the descriptions stay as they were (older browsers in the call would take
// a second audio track for the microphone's).
type Slot = "audio" | "camera" | "screen" | "screenAudio";
const SLOTS: readonly Slot[] = ["audio", "camera", "screen"];
const ALL_SLOTS: readonly Slot[] = [...SLOTS, "screenAudio"];
type Peer = {
  id: string;
  pc: RTCPeerConnection;
  polite: boolean;
  makingOffer: boolean;
  // Counts this side's offers: which one a retry was meant for.
  offers: number;
  ignoreOffer: boolean;
  pendingIce: RTCIceCandidateInit[];
  slots: Partial<Record<Slot, RTCRtpTransceiver>>;
  // Audio and video streams as they arrive, by stream id: the microphone's
  // is the camera's stream, the screen's sound the screen's.
  audios: Map<string, MediaStream>;
  videos: Map<string, MediaStream>;
  announced: { camStream?: string; screenStream?: string };
  state: PeerState;
  queue: Promise<void>;
};

export type MeshOptions = {
  selfId: string;
  iceServers: RTCIceServer[];
  send: (signal: MeshSignal) => void;
  // Tests and other environments: how a connection is made.
  connection?: (config: RTCConfiguration) => RTCPeerConnection;
  stream?: () => MediaStream;
};

// An offer can get lost: the server tells the others about someone who
// joins before that tab's event stream stands, and what they send until then
// reaches nobody (the same while a stream reconnects). Without an answer the
// same offer is sent again every OFFER_RESEND_MS (with the candidates found
// meanwhile); after OFFER_RETRY_MS it is taken back and made anew.
export const OFFER_RESEND_MS = 2000;
export const OFFER_RETRY_MS = 8000;

export function meshTransport(options: MeshOptions): CallTransport {
  const connection = options.connection ?? ((config: RTCConfiguration) => new RTCPeerConnection(config));
  const newStream = options.stream ?? (() => new MediaStream());
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const setTimer = (fn: () => void, ms: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timers.add(timer);
  };
  const peers = new Map<string, Peer>();
  const listeners = new Set<() => void>();
  const camStream = newStream(),
    screenStream = newStream();
  let local: LocalTracks = { audio: null, camera: null, screen: null };
  let speaker = false;
  let mode: CallMode = "full";
  // A bad network: the camera and screen sent as in a larger call.
  let lowered = false;
  // "Nur Ton": the others' video is not received.
  let receiveVideo = true;
  let closed = false;
  const changed = () => {
    Array.from(listeners).forEach((listener) => listener());
  };

  const localTrack = (slot: Slot) => local[slot] ?? null;
  function addSlot(peer: Peer, slot: Slot) {
    const existing = peer.slots[slot];
    if (existing) {
      if (existing.direction !== "sendonly") existing.direction = "sendonly";
      existing.sender.replaceTrack(localTrack(slot)).catch(() => console.warn("Call track attachment failed"));
      return;
    }
    const transceiver = peer.pc.addTransceiver(slot === "audio" || slot === "screenAudio" ? "audio" : "video", {
      direction: "sendonly",
      streams: [slot === "screen" || slot === "screenAudio" ? screenStream : camStream],
    });
    peer.slots[slot] = transceiver;
    transceiver.sender.replaceTrack(localTrack(slot)).catch(() => console.warn("Call track attachment failed"));
  }
  function addSlots(peer: Peer) {
    for (const slot of SLOTS) addSlot(peer, slot);
    if (peer.slots.screenAudio || local.screenAudio) addSlot(peer, "screenAudio");
    applyQuality(peer);
  }
  function dropSlots(peer: Peer) {
    for (const slot of ALL_SLOTS) {
      const t = peer.slots[slot];
      if (!t) continue;
      t.sender.replaceTrack(null).catch(() => console.warn("Call track detachment failed"));
      if (t.direction !== "inactive") t.direction = "inactive";
    }
  }
  function applyQuality(peer: Peer) {
    for (const [slot, table] of [
      ["camera", CAMERA_QUALITY],
      ["screen", SCREEN_QUALITY],
    ] as const) {
      const sender = peer.slots[slot]?.sender;
      const q = lowered && mode === "full" ? table.reduced : table[mode];
      if (!sender || !q || z.util.getParsedType(sender.getParameters) !== "function") continue;
      const params = sender.getParameters();
      if (!params.encodings?.length) continue;
      params.encodings[0].maxBitrate = q.maxBitrate;
      params.encodings[0].maxFramerate = q.frameRate;
      sender.setParameters(params).catch(() => console.warn("Call video quality update failed"));
    }
  }

  // The video sections the other side sends (not this browser's own
  // slots): received, or – "Nur Ton" – switched off (a renegotiation).
  function applyReceive(peer: Peer) {
    const own = new Set(Object.values(peer.slots));
    for (const t of peer.pc.getTransceivers?.() ?? []) {
      if (own.has(t) || t.receiver?.track?.kind !== "video" || t.direction === "stopped") continue;
      const want: RTCRtpTransceiverDirection = receiveVideo ? "recvonly" : "inactive";
      if (t.direction !== want) t.direction = want;
    }
  }

  // Offer number `offer` until it is answered or replaced. Told apart by its
  // number: the text of `localDescription` grows with every candidate.
  function awaitAnswer(peer: Peer, offer: number, waited = 0) {
    setTimer(() => {
      const { pc } = peer;
      if (closed || peers.get(peer.id) !== peer || peer.offers !== offer || pc.signalingState !== "have-local-offer") return;
      const total = waited + OFFER_RESEND_MS;
      if (total >= OFFER_RETRY_MS) {
        pc.setLocalDescription({ type: "rollback" })
          .then(() => pc.restartIce?.())
          .catch(() => console.warn("Call offer rollback failed"));
        return;
      }
      if (pc.localDescription) options.send({ kind: "offer", to: peer.id, sdp: pc.localDescription.sdp });
      awaitAnswer(peer, offer, total);
    }, OFFER_RESEND_MS);
  }

  function create(id: string): Peer {
    const pc = connection({ iceServers: options.iceServers, bundlePolicy: "max-bundle" });
    const peer: Peer = {
      id,
      pc,
      polite: options.selfId > id,
      makingOffer: false,
      offers: 0,
      ignoreOffer: false,
      pendingIce: [],
      slots: {},
      audios: new Map(),
      videos: new Map(),
      announced: {},
      state: "new",
      queue: Promise.resolve(),
    };
    peers.set(id, peer);
    pc.onnegotiationneeded = async () => {
      if (closed) return;
      try {
        peer.makingOffer = true;
        await pc.setLocalDescription();
        const description = pc.localDescription;
        if (description) options.send({ kind: description.type === "answer" ? "answer" : "offer", to: id, sdp: description.sdp });
        if (description?.type === "offer") awaitAnswer(peer, ++peer.offers);
      } catch {
        // A newer negotiation took over; it sends its own.
      } finally {
        peer.makingOffer = false;
      }
    };
    pc.onicecandidate = ({ candidate }) => {
      if (!closed) options.send({ kind: "ice", to: id, candidate: candidate ? candidate.toJSON() : null });
    };
    pc.ontrack = ({ track, streams }) => {
      const stream = streams[0] ?? newStream();
      if (!streams[0]) stream.addTrack(track);
      if (track.kind === "audio") peer.audios.set(stream.id, stream);
      else peer.videos.set(stream.id, stream);
      changed();
    };
    pc.onconnectionstatechange = () => {
      const state = pc.connectionState;
      peer.state = state === "connected" ? "connected" : state === "failed" ? "failed" : state === "closed" ? "closed" : "connecting";
      // A changed network: try other paths (a new offer follows).
      if (state === "failed") pc.restartIce?.();
      if (state === "connected") applyQuality(peer);
      changed();
    };
    if (speaker) addSlots(peer);
    return peer;
  }
  function drop(id: string) {
    const peer = peers.get(id);
    if (!peer) return;
    peers.delete(id);
    try {
      peer.pc.close();
    } catch {}
    changed();
  }

  async function handle(peer: Peer, signal: { kind: string; sdp?: string; candidate?: RTCIceCandidateInit | null }) {
    const { pc } = peer;
    if ((signal.kind === "offer" || signal.kind === "answer") && signal.sdp) {
      // A second answer (the offer was sent again, both arrived).
      if (signal.kind === "answer" && pc.signalingState !== "have-local-offer") return;
      const collision = signal.kind === "offer" && (peer.makingOffer || pc.signalingState !== "stable");
      peer.ignoreOffer = !peer.polite && collision;
      if (peer.ignoreOffer) return;
      await pc.setRemoteDescription({ type: signal.kind, sdp: signal.sdp });
      // New video from them stays off in "Nur Ton".
      if (signal.kind === "offer" && !receiveVideo) applyReceive(peer);
      for (const candidate of peer.pendingIce.splice(0)) await pc.addIceCandidate(candidate).catch(() => console.warn("Call queued candidate rejected"));
      if (signal.kind === "offer") {
        await pc.setLocalDescription();
        const description = pc.localDescription;
        if (description) options.send({ kind: "answer", to: peer.id, sdp: description.sdp });
      }
      return;
    }
    if (signal.kind === "ice") {
      if (!signal.candidate) return;
      if (!pc.remoteDescription) {
        peer.pendingIce.push(signal.candidate);
        return;
      }
      try {
        await pc.addIceCandidate(signal.candidate);
      } catch (error) {
        if (!peer.ignoreOffer) console.warn("Call: a candidate was not accepted", error);
      }
      return;
    }
    if (signal.kind === "bye") drop(peer.id);
  }

  return {
    kind: "mesh",
    streamIds: { camera: camStream.id, screen: screenStream.id },
    setPeers(list: TransportPeer[], selfSpeaker: boolean) {
      if (closed) return;
      const wanted = new Map(list.filter((p) => p.id !== options.selfId).map((p) => [p.id, p]));
      for (const id of Array.from(peers.keys())) if (!wanted.has(id)) drop(id);
      const speakerChanged = selfSpeaker !== speaker;
      speaker = selfSpeaker;
      for (const [id, info] of wanted) {
        const peer = peers.get(id) ?? create(id);
        peer.announced = { camStream: info.camStream, screenStream: info.screenStream };
        if (speakerChanged) {
          if (speaker) addSlots(peer);
          else dropSlots(peer);
        }
      }
      changed();
    },
    async setLocal(tracks: LocalTracks) {
      local = tracks;
      if (!speaker) return;
      const swaps: Promise<void>[] = [];
      for (const peer of peers.values()) {
        // The first screen with sound: its slot comes (one renegotiation).
        if (tracks.screenAudio && !peer.slots.screenAudio) addSlot(peer, "screenAudio");
        for (const slot of ALL_SLOTS) {
          const sender = peer.slots[slot]?.sender;
          const track = tracks[slot] ?? null;
          if (sender && sender.track !== track) swaps.push(sender.replaceTrack(track).catch(() => console.warn("Call track replacement failed")));
        }
      }
      await Promise.all(swaps);
      // The encodings exist once negotiated: the ceiling of the call's size.
      for (const peer of peers.values()) applyQuality(peer);
    },
    setMode(next: CallMode) {
      mode = next;
      for (const peer of peers.values()) applyQuality(peer);
    },
    receive(from, signal) {
      if (closed || from === options.selfId) return;
      const peer = peers.get(from) ?? create(from);
      peer.queue = peer.queue.then(() => handle(peer, signal)).catch((error) => console.warn("Call: signalling failed", error));
    },
    remote(): RemoteMedia[] {
      return [...peers.values()].map((peer) => {
        const videos = [...peer.videos.values()];
        const screen = (peer.announced.screenStream && peer.videos.get(peer.announced.screenStream)) || null;
        const camera =
          (peer.announced.camStream && peer.videos.get(peer.announced.camStream)) || videos.find((v) => v !== screen && v.id !== peer.announced.screenStream) || null;
        const screenAudio = (peer.announced.screenStream && peer.audios.get(peer.announced.screenStream)) || null;
        const audio =
          (peer.announced.camStream && peer.audios.get(peer.announced.camStream)) || [...peer.audios.values()].find((a) => a !== screenAudio && a.id !== peer.announced.screenStream) || null;
        return { userId: peer.id, audio, camera, screen, screenAudio, state: peer.state };
      });
    },
    forget(id) {
      drop(id);
    },
    async stats(): Promise<TransportStats> {
      const out: TransportStats = { peers: {}, own: null };
      const at = Date.now();
      let ownLoss: number | null = null,
        ownRtt: number | null = null;
      const reports: (RTCStatsReport | null)[] = [];
      await Promise.all(
        [...peers.values()].map(async (peer) => {
          if (peer.state !== "connected" || z.util.getParsedType(peer.pc.getStats) !== "function") return;
          const report = await peer.pc.getStats().catch(() => {
            console.warn("Call connection statistics unavailable");
            return null;
          });
          reports.push(report);
          const sample = sampleOf([report], at);
          if (!sample) return;
          // What arrives from them; video only while it may (not "Nur Ton").
          out.peers[peer.id] = { ...sample, video: sample.video && receiveVideo };
          if (sample.outLoss != null) ownLoss = Math.max(ownLoss ?? 0, sample.outLoss);
          if (sample.rtt != null) ownRtt = Math.max(ownRtt ?? 0, sample.rtt);
        }),
      );
      // This browser's link: the worst of what the others report back.
      if (ownLoss != null || ownRtt != null) out.own = { at, packetsReceived: 0, packetsLost: 0, bytesReceived: 0, outLoss: ownLoss, rtt: ownRtt };
      out.relay = relayOf(reports);
      return out;
    },
    setReceiveVideo(on) {
      if (receiveVideo === on) return;
      receiveVideo = on;
      for (const peer of peers.values()) applyReceive(peer);
    },
    setLowered(on) {
      if (lowered === on) return;
      lowered = on;
      for (const peer of peers.values()) applyQuality(peer);
    },
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    close() {
      closed = true;
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      for (const id of Array.from(peers.keys())) {
        options.send({ kind: "bye", to: id });
        drop(id);
      }
      listeners.clear();
    },
  };
}
