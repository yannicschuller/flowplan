import type { CallContext, CallRight, CallView } from "@/modules/document-model/call-view";
import type { CallMode } from "@/modules/shared/limits";
import type { JsonValue } from "@/modules/shared/json-value";

export type LinkQuality = "good" | "fair" | "poor" | "unknown";

// What the others send, per person: their audio, camera and screen, and the
// screen's sound when they share it.
export type RemoteMedia = { userId: string; audio: MediaStream | null; camera: MediaStream | null; screen: MediaStream | null; screenAudio: MediaStream | null; state: PeerState };

export type PeerState = "new" | "connecting" | "connected" | "failed" | "closed";

export type DeviceChoice = { audioinput?: string; videoinput?: string; audiooutput?: string };

export type Device = { id: string; kind: "audioinput" | "videoinput" | "audiooutput"; label: string };

export type BlurStrength = "light" | "strong";

// The pictures that come with Flowplan (public/call-effects/backgrounds/),
// drawn for it (abstract, no photos), and the person's own one ("own", kept
// only on the device).
export const BACKGROUNDS = ["dawn", "forest", "sea", "studio", "night"] as const;

export type Background = (typeof BACKGROUNDS)[number] | "own";

export type VideoEffect = { kind: "none" } | { kind: "blur"; strength: BlurStrength } | { kind: "image"; image: Background };

export type EffectPipeline = "none" | "native" | "segment" | "oval" | "unavailable";

// What the screen says about it: nothing, "a simpler blur" (the model did
// not load; a picture became a blur) or "not possible here".
export type EffectNotice = "simple" | "unavailable" | null;

export type ChatLine = { id: string; from: string; name: string; text: string; at: number; mine: boolean };

export type ReactionShown = { id: string; from: string; name: string; emoji: string; at: number };

// `screen`: whose shared screen it points at (several can be shared).
export type PointerShown = { from: string; name: string; x: number; y: number; at: number; mark: boolean; screen?: string };

// "consent": a recording runs – joining needs the person's agreement first.
// "removed": a moderator took them out of the call.
// "choose": the person is in the call on another device – add this one or
// move the call here. "replaced": moved to another device.
export type SessionStatus = "joining" | "consent" | "choose" | "joined" | "ended" | "replaced" | "removed" | "error";

export type Broadcast = { id: string; name: string; text: string; at: number };

export type SessionView = {
  status: SessionStatus;
  error: string | null;
  context: CallContext;
  self: { id: string; name: string };
  right: CallRight;
  speaker: boolean;
  call: CallView | null;
  mode: CallMode;
  mic: boolean;
  cam: boolean;
  screen: boolean;
  // A camera effect is on (what the others see announced).
  blur: boolean;
  // The camera's effect chosen on this device, and how it is drawn while
  // the camera runs (modules/calls/video-effects.ts; null: camera off).
  effect: VideoEffect;
  // The last effect switched on: the effect button brings it back.
  lastEffect: VideoEffect;
  effectPipeline: EffectPipeline | null;
  // A simpler blur than chosen (the model did not load), or none possible here.
  effectNotice: EffectNotice;
  // An own background picture is stored on this device.
  ownBackground: boolean;
  // The stronger noise suppression (RNNoise) chosen, and running on the
  // microphone now.
  noise: boolean;
  noiseActive: boolean;
  // "Ton teilen": a shared screen sends its sound; whether this tab's does now.
  shareAudio: boolean;
  screenAudio: boolean;
  hand: boolean;
  preview: MediaStream | null;
  screenPreview: MediaStream | null;
  remote: RemoteMedia[];
  chat: ChatLine[];
  unread: number;
  reactions: ReactionShown[];
  pointers: PointerShown[];
  devices: Device[];
  choice: DeviceChoice;
  turn: boolean;
  // Peers of the mesh still without a connection after STALLED_MS (#1020,
  // modules/calls/stalled.ts): the call says why instead of "connecting …".
  stalled: string[];
  // The browsers find each other through Google's STUN server (no STUN or
  // TURN of the instance, mesh only): the call's settings say so.
  googleStun: boolean;
  // #954: moderating, the breakout room this tab is in (0: main), who
  // speaks now (the media server knows), messages to all rooms, the Q&A
  // votes of this person.
  moderator: boolean;
  room: number;
  speaking: string[];
  broadcasts: Broadcast[];
  votes: string[];
  // Devices: the id the others know this tab by (the account's id on the
  // main device), whether it is an added device, whether the others' sound
  // plays here, and – status "choose" – how many devices the person is on
  // and what they may choose.
  peer: string;
  added: boolean;
  sound: boolean;
  deviceChoice: { devices: number; options: ("add" | "transfer")[] } | null;
  // This added device became the main one (the main device left or dropped
  // out, modules/calls/store.ts "Promotion"): the screen asks "Ton an?" until
  // answered.
  promoted: boolean;
  // It took over at some point: its sound switch stays on the screen.
  handedOver: boolean;
  // B1 – the connections' quality per device (modules/calls/quality.ts) and
  // this browser's own; the own video sent smaller on a bad network;
  // "Nur Ton" (no video sent or received) and its suggestion; talking
  // while Space is held (push to talk); the others may point on this
  // tab's shared screen ("Andere dürfen zeigen").
  quality: Record<string, LinkQuality>;
  ownQuality: LinkQuality;
  lowered: boolean;
  audioOnly: boolean;
  suggestAudioOnly: boolean;
  talking: boolean;
  pointersAllowed: boolean;
};

// What a failed action leaves for the call screen to show.
export type Notice = { text: string; at: number };

export type CallSession = {
  // This tab's id in the call, for requests outside /api/calls.
  client: string;
  snapshot: () => SessionView;
  subscribe: (listener: () => void) => () => void;
  leave: () => Promise<void>;
  toggleMic: () => Promise<void>;
  toggleCam: () => Promise<void>;
  toggleScreen: () => Promise<void>;
  // The camera's effect: on and off (the last one chosen), or a given one.
  toggleBlur: () => Promise<void>;
  setEffect: (effect: VideoEffect) => Promise<void>;
  // The person's own background picture (kept on this device) – chosen, it
  // becomes the effect; removed, the effect goes off if it was that.
  setOwnBackground: (file: File) => Promise<void>;
  removeOwnBackground: () => Promise<void>;
  toggleNoise: () => Promise<void>;
  toggleShareAudio: () => Promise<void>;
  toggleHand: () => Promise<void>;
  react: (emoji: string) => Promise<void>;
  say: (text: string) => Promise<void>;
  point: (screenOf: string, x: number, y: number, mark: boolean) => void;
  allow: (userId: string, allow: boolean) => Promise<void>;
  ring: (userIds: string[]) => Promise<number>;
  choose: (kind: keyof DeviceChoice, id: string) => Promise<void>;
  readChat: () => void;
  // The last error of an action (null when none).
  notice: () => Notice | null;
  // #954
  joinAgreeing: () => void;
  record: (kind: "av" | "audio", transcript: boolean) => Promise<void>;
  consent: (agree: boolean) => Promise<void>;
  stopRecording: () => Promise<void>;
  muteAll: () => Promise<void>;
  lowerHands: () => Promise<void>;
  remove: (userId: string) => Promise<void>;
  setWebinar: (on: boolean) => Promise<void>;
  openBreakouts: (input: { rooms: number; mode: "auto" | "manual"; assign?: Record<string, number>; minutes?: number | null; message?: string; board?: "context" | "new" }) => Promise<void>;
  moveTo: (userId: string, room: number) => Promise<void>;
  closeBreakouts: () => Promise<void>;
  broadcast: (text: string) => Promise<void>;
  ask: (text: string) => Promise<void>;
  vote: (questionId: string, on: boolean) => Promise<void>;
  answer: (questionId: string, on: boolean) => Promise<void>;
  removeQuestion: (questionId: string) => Promise<void>;
  setVisible: (userIds: string[], large: string | null) => void;
  dismissBroadcast: (id: string) => void;
  // Devices: the answer to "choose", and the others' sound on this device.
  chooseDevice: (how: "add" | "transfer") => void;
  toggleSound: () => void;
  // The answer to "Du bist jetzt hier im Anruf – Ton an?" (true: sound on).
  answerPromoted: (soundOn: boolean) => void;
  // B1: a tile large for everyone (moderators; null ends it), "Nur Ton"
  // on or off (and the suggestion dismissed), push to talk (Space held
  // down / let go), the others may point on this tab's shared screen.
  spotlight: (tile: string | null) => Promise<void>;
  setAudioOnly: (on: boolean) => Promise<void>;
  dismissAudioOnly: () => void;
  talk: (down: boolean) => Promise<void>;
  allowPointers: (on: boolean) => Promise<void>;
  // The in-call features (modules/calls/ui/call-features.tsx): whether this
  // is a guest's call screen, a request to the call's API (/api/calls/… or
  // the guest's), the call's other events, and the microphone sent now.
  guest: boolean;
  request: <T>(path: string, body: Record<string, JsonValue | undefined>) => Promise<T>;
  onEvent: (listener: (data: { type: string; id?: unknown; from?: unknown; name?: unknown; text?: unknown; cipher?: unknown; what?: unknown; by?: unknown }) => void) => () => void;
  micTrack: () => MediaStreamTrack | null;
  // This device recognises its person's speech for captions (#1481): the
  // others see who gives captions.
  setSpeech: (on: boolean) => Promise<void>;
};
