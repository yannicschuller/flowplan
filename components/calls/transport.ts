// How a call's media travels (#952): the call screen talks to a
// CallTransport only. Without a media server it is the WebRTC mesh
// (components/calls/mesh-transport.ts: every browser to every other); with
// LiveKit configured (#954) a LiveKit transport takes its place – the call
// screen, the session (components/calls/call-session.ts) and the server's
// rights and state stay as they are.
import type { CallMode } from "@/lib/calls/limits";
import type { StatsSample } from "@/lib/calls/quality";

// What the others send, per person: their audio, camera and screen, and the
// screen's sound when they share it.
export type RemoteMedia = { userId: string; audio: MediaStream | null; camera: MediaStream | null; screen: MediaStream | null; screenAudio: MediaStream | null; state: PeerState };
export type PeerState = "new" | "connecting" | "connected" | "failed" | "closed";
// This browser's tracks (null: not sent). `screenAudio`: the shared
// screen's sound (a tab's or the system's), beside the microphone.
export type LocalTracks = { audio: MediaStreamTrack | null; camera: MediaStreamTrack | null; screen: MediaStreamTrack | null; screenAudio?: MediaStreamTrack | null };
// Someone in the call as the server says: whether they may send, and the
// stream ids they announced for camera and screen.
export type TransportPeer = { id: string; speaker: boolean; camStream?: string; screenStream?: string };
// What the mesh sends through the server's relay (lib/calls/signal.ts).
export type MeshSignal =
  | { kind: "offer" | "answer"; to: string; sdp: string }
  | { kind: "ice"; to: string; candidate: RTCIceCandidateInit | null }
  | { kind: "bye"; to: string };

export interface CallTransport {
  readonly kind: "mesh" | "livekit";
  // The ids this browser's camera and screen streams carry (announced in
  // its media state, so the others tell them apart).
  readonly streamIds: { camera: string; screen: string };
  // Who is in the call (from the server's state), and whether this browser may send.
  setPeers(peers: TransportPeer[], selfSpeaker: boolean): void;
  // What this browser sends now.
  setLocal(tracks: LocalTracks): Promise<void>;
  // The call's size: video quality (lib/calls/limits.ts).
  setMode(mode: CallMode): void;
  // A relayed signal from another participant (the mesh's; others ignore it).
  receive(from: string, signal: { kind: string; sdp?: string; candidate?: RTCIceCandidateInit | null }): void;
  remote(): RemoteMedia[];
  // Called whenever remote media or connection states change.
  onChange(listener: () => void): () => void;
  close(): void;
  // The media server only (#954): which people's cameras the screen shows
  // now – only those are received – and whose large (in full quality).
  setVisible?(userIds: string[], large: string | null): void;
  // Who is speaking now, loudest first.
  speaking?(): string[];
  // The mesh: the connection to this peer starts over at the next setPeers
  // (their main device is another one now, lib/calls/store.ts "Promotion").
  forget?(id: string): void;
  // Into another room of the call (a breakout room and back), or back into
  // the same one after the connection broke off, with a new token. What this
  // browser sends goes on there.
  move?(access: { url: string; token: string }): Promise<void>;
  connected?(): boolean;
  // The connection's statistics (cumulative, lib/calls/quality.ts): per
  // peer what arrives from them, and this browser's own link.
  stats?(): Promise<TransportStats>;
  // "Nur Ton": no video received (false) – or again (true).
  setReceiveVideo?(on: boolean): void;
  // A bad network: the own video sent smaller (true), or as the call allows.
  setLowered?(on: boolean): void;
}
// `relay`: the connection runs over a TURN relay (call-stats.ts relayOf;
// null: not known yet).
export type TransportStats = { peers: Record<string, StatsSample>; own: StatsSample | null; relay?: boolean | null };
