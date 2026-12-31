// The media server's transport (#954): the call screen's CallTransport over
// LiveKit (livekit-client), loaded only when the server answers a join with
// a LiveKit token (components/calls/call-session.ts). Every browser sends
// its microphone, camera and screen once to LiveKit (camera in layers,
// simulcast; dynacast pauses layers nobody watches) and receives only what
// it shows: every speaker's audio, the shared screen, and the cameras of
// the tiles on screen (setVisible) – the large one in full quality, the
// others small. What may be sent is the token's business (lib/calls/
// livekit.ts): a listener's token cannot publish at all. Identities are per
// device (lib/calls/identity.ts): the call screen knows each by its peer id
// (the account's id for a person's main device).
import { ConnectionQuality, LocalVideoTrack, Room, RoomEvent, Track, VideoQuality, type RemoteParticipant, type RemoteTrackPublication } from "livekit-client";
import type { LinkQuality } from "@/lib/calls/quality";
import { relayOf, sampleOf } from "./call-stats";
import { peerOfIdentity } from "@/lib/calls/identity";
import type { CallTransport, LocalTracks, RemoteMedia, TransportPeer, TransportStats } from "./transport";

export type LiveKitOptions = {
  // This device's peer id (the account's id on the main device).
  selfId: string;
  url: string;
  token: string;
  // The server's version, once known (the instance's monitoring).
  onServerVersion?: (version: string) => void;
  // The connection broke off for good, and not by this side: `move` with a
  // fresh token makes it again.
  onLost?: () => void;
};

// The screen's sound is a publication of its own (ScreenShareAudio, which
// the token allows a speaker, lib/calls/livekit.ts).
const SLOTS = { audio: Track.Source.Microphone, camera: Track.Source.Camera, screen: Track.Source.ScreenShare, screenAudio: Track.Source.ScreenShareAudio } as const;
type Slot = keyof typeof SLOTS;

export async function livekitTransport(options: LiveKitOptions): Promise<CallTransport> {
  // Microphone, camera and screen are the session's: it stops them, and it
  // leaves when the page goes (call-session.ts). They outlive a connection.
  const room = new Room({ adaptiveStream: false, dynacast: true, disconnectOnPageLeave: false, stopLocalTrackOnUnpublish: false });
  const listeners = new Set<() => void>();
  const emit = () => {
    for (const listener of [...listeners]) listener();
  };
  let speaker = false;
  let closed = false;
  // A disconnect of our own is under way (move), one after another.
  let moving = false;
  let moves: Promise<void> = Promise.resolve();
  // Which connection this is, counted by `move`.
  let connection = 0;
  let local: LocalTracks = { audio: null, camera: null, screen: null };
  const published: Record<Slot, MediaStreamTrack | null> = { audio: null, camera: null, screen: null, screenAudio: null };
  // Who is shown (null: nothing said yet – the first few cameras are taken).
  let visible: Set<string> | null = null;
  let large: string | null = null;
  // "Nur Ton": no video received at all; a bad network: the camera's top layer off.
  let receiveVideo = true;
  let lowered = false;
  // Streams per track, kept so the screen's <video> elements keep theirs.
  const streams = new WeakMap<MediaStreamTrack, MediaStream>();
  const streamOf = (track: MediaStreamTrack | undefined | null) => {
    if (!track) return null;
    let stream = streams.get(track);
    if (!stream) streams.set(track, (stream = new MediaStream([track])));
    return stream;
  };

  // What to receive of one publication.
  const decide = (participant: RemoteParticipant, publication: RemoteTrackPublication) => {
    if (publication.kind === Track.Kind.Audio) return publication.setSubscribed(true);
    if (!receiveVideo) return publication.setSubscribed(false);
    if (publication.source === Track.Source.ScreenShare) {
      publication.setSubscribed(true);
      return publication.setVideoQuality(VideoQuality.HIGH);
    }
    const peer = peerOfIdentity(participant.identity);
    const shown = visible ? visible.has(peer) : room.remoteParticipants.size <= 9;
    publication.setSubscribed(shown);
    if (shown) publication.setVideoQuality(large === peer ? VideoQuality.HIGH : VideoQuality.LOW);
  };
  const decideAll = () => {
    for (const p of room.remoteParticipants.values()) for (const pub of p.trackPublications.values()) decide(p, pub);
  };

  room
    .on(RoomEvent.TrackPublished, (publication, participant) => {
      decide(participant, publication);
      emit();
    })
    .on(RoomEvent.ParticipantConnected, () => emit())
    .on(RoomEvent.ParticipantDisconnected, () => emit())
    .on(RoomEvent.TrackSubscribed, () => emit())
    .on(RoomEvent.TrackUnsubscribed, () => emit())
    .on(RoomEvent.TrackMuted, () => emit())
    .on(RoomEvent.TrackUnmuted, () => emit())
    .on(RoomEvent.ActiveSpeakersChanged, () => emit())
    .on(RoomEvent.ConnectionStateChanged, () => emit())
    // Its own new try succeeded: what was switched on or off meanwhile.
    .on(RoomEvent.Reconnected, () => void sync())
    .on(RoomEvent.Disconnected, () => {
      emit();
      if (!closed && !moving) options.onLost?.();
    });

  async function connect(url: string, token: string) {
    await room.connect(url, token, { autoSubscribe: false });
    const version = room.serverInfo?.version;
    if (version) options.onServerVersion?.(version);
    decideAll();
  }

  // Publishes what this browser sends now (only while it may). One round after
  // another: two at once would send a track twice, and only one of them would
  // ever be taken back. A round left over from an earlier connection stops.
  let rounds: Promise<void> = Promise.resolve();
  function sync() {
    // Nothing to wait for: the connection comes back with a round of its own.
    if (closed || room.state !== "connected") return Promise.resolve();
    const on = connection;
    return (rounds = rounds.then(() => publish(on)));
  }
  async function publish(on: number) {
    for (const slot of Object.keys(SLOTS) as Slot[]) {
      if (closed || on !== connection || room.state !== "connected") return;
      const want = speaker ? (local[slot] ?? null) : null;
      const have = published[slot];
      if (want === have) continue;
      if (have) {
        await room.localParticipant.unpublishTrack(have, false).catch(() => {});
        if (on !== connection) return;
        published[slot] = null;
      }
      if (want) {
        try {
          // A screen's sound is music or a video's: no pauses cut out (DTX).
          await room.localParticipant.publishTrack(want, { source: SLOTS[slot], simulcast: slot === "camera", ...(slot === "screenAudio" ? { dtx: false } : {}) });
          if (on !== connection) return;
          published[slot] = want;
          if (slot === "camera") lowerCamera();
        } catch (error) {
          // Not (yet) allowed: the server's permission follows the call's state.
          console.warn("LiveKit publish", (error as Error)?.message || error);
        }
      }
    }
  }

  // The camera's layers: at most the middle one while the network is bad.
  function lowerCamera() {
    const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
    if (track instanceof LocalVideoTrack) track.setPublishingQuality(lowered ? VideoQuality.MEDIUM : VideoQuality.HIGH);
  }
  const serverQuality = (q: ConnectionQuality): LinkQuality =>
    q === ConnectionQuality.Excellent || q === ConnectionQuality.Good ? "good" : q === ConnectionQuality.Poor || q === ConnectionQuality.Lost ? "poor" : "unknown";

  await connect(options.url, options.token);

  return {
    kind: "livekit",
    streamIds: { camera: "lk-camera", screen: "lk-screen" },
    setPeers(_peers: TransportPeer[], selfSpeaker: boolean) {
      if (speaker === selfSpeaker) return;
      speaker = selfSpeaker;
      void sync();
    },
    async setLocal(tracks) {
      local = { ...tracks };
      await sync();
    },
    // LiveKit adapts the layers itself.
    setMode() {},
    receive() {},
    remote(): RemoteMedia[] {
      const state = room.state === "connected" ? "connected" : room.state === "disconnected" ? "closed" : "connecting";
      return [...room.remoteParticipants.values()].map((p) => {
        const track = (source: Track.Source) => {
          const pub = p.getTrackPublication(source);
          return pub && pub.isSubscribed && !pub.isMuted ? (pub.track?.mediaStreamTrack ?? null) : null;
        };
        return {
          userId: peerOfIdentity(p.identity),
          audio: streamOf(track(Track.Source.Microphone)),
          camera: streamOf(track(Track.Source.Camera)),
          screen: streamOf(track(Track.Source.ScreenShare)),
          screenAudio: streamOf(track(Track.Source.ScreenShareAudio)),
          state,
        };
      });
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    close() {
      closed = true;
      void room.disconnect(false);
    },
    setVisible(userIds, largeId) {
      const next = new Set(userIds);
      if (visible && largeId === large && next.size === visible.size && [...next].every((id) => visible!.has(id))) return;
      visible = next;
      large = largeId;
      decideAll();
    },
    async stats(): Promise<TransportStats> {
      const at = Date.now();
      const out: TransportStats = { peers: {}, own: null };
      for (const p of room.remoteParticipants.values()) {
        const reports = await Promise.all([...p.trackPublications.values()].map((pub) => (pub.isSubscribed && pub.track ? pub.track.getRTCStatsReport().catch(() => undefined) : undefined)));
        const sample = sampleOf(reports, at) ?? { at, packetsReceived: 0, packetsLost: 0, bytesReceived: 0, outLoss: null, rtt: null };
        out.peers[peerOfIdentity(p.identity)] = { ...sample, video: !!sample.video && receiveVideo, server: serverQuality(p.connectionQuality) };
      }
      const local = room.localParticipant;
      const sent = await Promise.all([...local.trackPublications.values()].map((pub) => pub.track?.getRTCStatsReport().catch(() => undefined)));
      const own = sampleOf(sent, at);
      out.relay = relayOf(sent);
      out.own = { ...(own ?? { at, packetsReceived: 0, packetsLost: 0, bytesReceived: 0, outLoss: null, rtt: null }), packetsReceived: 0, packetsLost: 0, bytesReceived: 0, server: serverQuality(local.connectionQuality) };
      return out;
    },
    setReceiveVideo(on) {
      if (receiveVideo === on) return;
      receiveVideo = on;
      decideAll();
      emit();
    },
    setLowered(on) {
      if (lowered === on) return;
      lowered = on;
      lowerCamera();
    },
    speaking: () => room.activeSpeakers.map((p) => peerOfIdentity(p.identity)).filter((id) => id !== options.selfId),
    move(access) {
      const go = async () => {
        if (closed) return;
        moving = true;
        connection++;
        rounds = Promise.resolve();
        try {
          for (const slot of Object.keys(SLOTS) as Slot[]) published[slot] = null;
          await room.disconnect(false);
          if (closed) return;
          await connect(access.url, access.token);
        } finally {
          moving = false;
        }
        await sync();
        emit();
      };
      const next = moves.then(go);
      moves = next.catch(() => {});
      return next;
    },
    connected: () => room.state === "connected",
  };
}
