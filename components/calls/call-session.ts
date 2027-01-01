// One call of this tab (#952): the server's state and events
// (/api/calls/*), the local media and the transport (the WebRTC mesh now,
// LiveKit later – components/calls/transport.ts). The call screen reads the
// snapshot and calls the actions; it never touches the transport itself.
// Loaded with the first call (components/calls/call-store.ts).
//
// With the media server (#954) the join answers with a LiveKit token: the
// LiveKit transport (components/calls/livekit-transport.ts) is loaded then,
// and the larger features – recording with everyone's consent, breakout
// rooms, a webinar's Q&A, moderation – are actions here like the rest.
//
// Devices (lib/calls/store.ts "Devices"): when the person is in the call on
// another device already, the join asks ("choose") – add this device beside
// it, or move the call here. An added device starts muted, camera off and
// with the others' sound off (no echo when both are in the same room); the
// others know it by its own peer id, the call screen shows it under its
// person. When the main device leaves, an added one takes over ("promoted",
// promoteHere below).
//
// The event stream ends with a restart of the server, its proxy's error page
// or a lost network, while the media goes on: "The event stream" below opens
// it again.
import { callLoad, callMode, videoAllowed, type CallMode } from "@/lib/calls/limits";
import type { CallContext, CallRight } from "@/lib/calls/rights";
import type { CallMedia, CallView, JoinDevice, Joined, MediaAccess, Participant } from "@/lib/calls/store";
import { mediaNoticeCode, type MediaKind } from "@/lib/calls/media-errors";
import { desktopApp } from "@/lib/native-app";
import { api, ApiError, isTransient } from "../ui";
import { DEFAULT_BLUR, effectNotice, NO_EFFECT, type EffectNotice, type EffectPipeline, type VideoEffect } from "@/lib/calls/video-effects";
import {
  camera,
  fitCamera,
  listDevices,
  microphone,
  nativeBlur,
  readCallPrefs,
  readDeviceChoice,
  readOwnBackground,
  removeOwnBackground,
  saveOwnBackground,
  screen,
  writeCallPrefs,
  writeDeviceChoice,
  type Device,
  type DeviceChoice,
} from "./media";
import { releaseSegmenter, segmentationState, startEffects, type EffectRenderer } from "./effects";
import type { Denoised } from "./noise";
import { meshTransport } from "./mesh-transport";
import { stalledPeers, type StallWatch } from "@/lib/calls/stalled";
import type { CallTransport, MeshSignal, RemoteMedia } from "./transport";
import { ADAPT_START, adapt, linkStats, qualityOf, type AdaptState, type LinkQuality, type StatsSample } from "@/lib/calls/quality";

export type ChatLine = { id: string; from: string; name: string; text: string; at: number; mine: boolean };
export type ReactionShown = { id: string; from: string; name: string; emoji: string; at: number };
// `screen`: whose shared screen it points at (several can be shared).
export type PointerShown = { from: string; name: string; x: number; y: number; at: number; mark: boolean; screen?: string };
// "consent": a recording runs – joining needs the person's agreement first.
// "removed": a moderator took them out of the call.
// "choose": the person is in the call on another device – add this one or
// move the call here. "replaced": moved to another device.
export type LocalDevice = "mic" | "cam" | "screen";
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
  // A device that takes a while to start (or to change): its button shows it.
  starting: Record<LocalDevice, boolean>;
  // A camera effect is on (what the others see announced).
  blur: boolean;
  // The camera's effect chosen on this device, and how it is drawn while
  // the camera runs (lib/calls/video-effects.ts; null: camera off).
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
  // lib/calls/stalled.ts): the call says why instead of "connecting …".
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
  // out, lib/calls/store.ts "Promotion"): the screen asks "Ton an?" until
  // answered.
  promoted: boolean;
  // It took over at some point: its sound switch stays on the screen.
  handedOver: boolean;
  // B1 – the connections' quality per device (lib/calls/quality.ts) and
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
  // The server has been away for a moment; what runs here goes on.
  reconnecting: boolean;
  // The connection to the media server broke off and is made again.
  mediaLost: boolean;
};
// What a failed action leaves for the call screen to show.
export type Notice = { text: string; at: number };

// A microphone, camera or screen that would not start: its notice code
// (lib/calls/media-errors.ts) as the message, "" when the person cancelled.
class MediaFailure extends Error {}
async function acquire<R>(kind: MediaKind, start: () => Promise<R>): Promise<R> {
  try {
    return await start();
  } catch (e) {
    const app = desktopApp();
    throw new MediaFailure(mediaNoticeCode(kind, e, { desktop: !!app, desktopCalls: typeof app?.callRing === "function" }) ?? "");
  }
}

const REACTION_MS = 4000;
// A device that starts faster than this shows no loading state (no flicker).
const STARTING_MS = 200;
// A microphone that is gone again this soon after the default one took over
// is not replaced once more.
const GONE_AGAIN_MS = 5000;
// How long the call waits for a server that is away: longer than an update
// takes, shorter than the server keeps the place (lib/calls/store.ts AWAY_MS).
const RECONNECT_MS = 90_000;
// Said only when it takes longer than the browser's own next try.
const RECONNECTING_SHOWN_MS = 4000;
// No timer ran for longer than this (a tab in the background has one a
// minute): the computer was asleep, and the call counts as left since then.
const ASLEEP_MS = 75_000;
// The server itself says no; anything else is worth another try.
const refused = (e: unknown) => e instanceof ApiError && !e.transient && [400, 401, 403, 404, 409, 428].includes(e.status);
const POINTER_MS = 2500;
// A stroke drawn on a shared screen stays a little longer, fading.
const MARK_MS = 4000;
const CHAT_KEEP = 200;
const rid = () => Math.random().toString(36).slice(2, 10);

export type CallSession = {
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
  // The in-call features (components/calls/call-features.tsx): whether this
  // is a guest's call screen, a request to the call's API (/api/calls/… or
  // the guest's), the call's other events, and the microphone sent now.
  guest: boolean;
  // This tab in the call, for requests beside the call's own API.
  client: string;
  request: <T>(path: string, body: Record<string, unknown>) => Promise<T>;
  onEvent: (listener: (data: Record<string, unknown>) => void) => () => void;
  micTrack: () => MediaStreamTrack | null;
  // This device recognises its person's speech for captions (#1481): the
  // others see who gives captions.
  setSpeech: (on: boolean) => Promise<void>;
};
// A device that is being switched on and takes a while: its button says so.
export const isStarting = (view: SessionView, device: LocalDevice) => view.starting[device] && !view[device];
// The screens shared in this tab's room – several at once (at most
// CALL_MAX_SCREENS, lib/calls/limits.ts): this tab's own first, then the
// others' in the order of the call's people. `audio`: it sends its sound.
export type ScreenShare = { peer: string; name: string; mine: boolean; stream: MediaStream; audio: boolean };
export function screenShares(view: SessionView): ScreenShare[] {
  const out: ScreenShare[] = [];
  if (view.screen && view.screenPreview) out.push({ peer: view.peer, name: view.self.name, mine: true, stream: view.screenPreview, audio: view.screenAudio });
  const remote = new Map(view.remote.map((r) => [r.userId, r]));
  for (const d of devicePeers(view.call?.people ?? [], view.peer)) {
    if (!d.media.screen || (d.person.room ?? 0) !== view.room) continue;
    const stream = remote.get(d.id)?.screen;
    if (stream) out.push({ peer: d.id, name: d.person.name, mine: false, stream, audio: !!d.media.screenAudio });
  }
  return out;
}
// How many share a screen in this tab's room now (as the server counts them).
export const screensShared = (view: SessionView) =>
  (view.screen ? 1 : 0) + devicePeers(view.call?.people ?? [], view.peer).filter((d) => d.media.screen && (d.person.room ?? 0) === view.room).length;

// The devices of a call as the transport connects to them: each person's
// main device (their id) and the ones they added (their peer ids).
export function devicePeers(people: Participant[], self: string) {
  const out: { id: string; person: Participant; media: CallMedia; hand: number | null }[] = [];
  for (const p of people) {
    if (p.id !== self) out.push({ id: p.id, person: p, media: p.media, hand: p.hand });
    for (const d of p.devices ?? []) if (d.peer !== self) out.push({ id: d.peer, person: p, media: d.media, hand: d.hand });
  }
  return out;
}

// A page reloaded while it still joined: the server may have let this tab in
// and not know that it went. Joining again as the same tab takes that place
// over at once, instead of asking about "another device". Written only when
// the page goes and taken once, soon: a duplicated tab copies the storage, and
// two tabs must never be the same one.
const PLACE = "flowplan:call-place";
const PLACE_MS = 60_000;
const placeOf = (context: CallContext, userId: string) => `${context.kind}:${context.id}:${userId}`;
function keepPlace(place: string, client: string) {
  try {
    sessionStorage.setItem(PLACE, JSON.stringify({ place, client, at: Date.now() }));
  } catch {}
}
function takePlace(place: string): string | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(PLACE) ?? "null") as { place?: unknown; client?: unknown; at?: unknown } | null;
    sessionStorage.removeItem(PLACE);
    return kept?.place === place && typeof kept.client === "string" && Math.abs(Date.now() - Number(kept.at)) < PLACE_MS ? kept.client : null;
  } catch {
    return null;
  }
}

// Where the session talks to: the members' /api/calls, or a meeting's guest
// link (#953, /api/meet/guest/call) with the guest's credentials in every
// request (`extra`: in the bodies and the stream's address).
export type CallEndpoint = { base: string; extra: Record<string, string> };
const MEMBERS: CallEndpoint = { base: "/api/calls", extra: {} };

// `device`: "transfer" takes the call over from the person's other device
// at once ("Hierher zurückholen"); otherwise the members' join asks.
// `start`: what the device check before joining chose (components/calls/
// device-check.tsx) – microphone and camera switched on once joined, and the
// devices to use; without it the call starts muted with the camera off.
export type JoinStart = { mic: boolean; cam: boolean; choice?: DeviceChoice };
export function startCallSession(context: CallContext, self: { id: string; name: string }, onEnd: () => void, endpoint: CallEndpoint = MEMBERS, device?: "transfer", start?: JoinStart): CallSession {
  const base = endpoint.base;
  // Only the members' API knows devices (a guest link's guest is one).
  let how: JoinDevice | undefined = base === MEMBERS.base ? (device ?? "ask") : undefined;
  const extra = endpoint.extra;
  const extraQuery = Object.entries(extra)
    .map(([k, v]) => `&${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("");
  const place = placeOf(context, self.id);
  const client = (how && takePlace(place)) || crypto.randomUUID();
  const listeners = new Set<() => void>();
  const prefs = readCallPrefs();
  let view: SessionView = {
    status: "joining",
    error: null,
    context,
    self,
    right: "listen",
    speaker: false,
    call: null,
    mode: "full",
    mic: false,
    cam: false,
    screen: false,
    starting: { mic: false, cam: false, screen: false },
    blur: prefs.effect.kind !== "none",
    effect: prefs.effect,
    lastEffect: prefs.effect.kind !== "none" ? prefs.effect : DEFAULT_BLUR,
    effectPipeline: null,
    effectNotice: null,
    ownBackground: false,
    noise: prefs.noise,
    noiseActive: false,
    shareAudio: prefs.shareAudio,
    screenAudio: false,
    hand: false,
    preview: null,
    screenPreview: null,
    remote: [],
    chat: [],
    unread: 0,
    reactions: [],
    pointers: [],
    devices: [],
    choice: start?.choice ?? readDeviceChoice(),
    turn: false,
    stalled: [],
    googleStun: false,
    moderator: false,
    room: 0,
    speaking: [],
    broadcasts: [],
    votes: [],
    peer: self.id,
    added: false,
    sound: true,
    deviceChoice: null,
    promoted: false,
    handedOver: false,
    quality: {},
    ownQuality: "unknown",
    lowered: false,
    audioOnly: false,
    suggestAudioOnly: false,
    talking: false,
    pointersAllowed: false,
    reconnecting: false,
    mediaLost: false,
  };
  let notice: Notice | null = null;
  // Listeners of the events this module leaves to others (captions, requests).
  const eventListeners = new Set<(data: Record<string, unknown>) => void>();
  // Peer id → the person (an added device speaks for its person).
  let owners = new Map<string, string>();
  let transport: CallTransport | null = null;
  let source: EventSource | null = null;
  let callId: string | null = null;
  let tracks: { audio: MediaStreamTrack | null; camera: MediaStreamTrack | null; screen: MediaStreamTrack | null; screenAudio: MediaStreamTrack | null } = { audio: null, camera: null, screen: null, screenAudio: null };
  // The camera and microphone as they come; what is sent may be drawn
  // (effects) or cleaned (RNNoise) from them.
  let rawCamera: MediaStreamTrack | null = null;
  let effects: EffectRenderer | null = null;
  let rawMic: MediaStreamTrack | null = null;
  let denoised: Denoised | null = null;
  // Which start of a device counts: a newer one, or switching it off, makes
  // a start under way void – what it still opens is stopped at once.
  const turns: Record<LocalDevice, number> = { mic: 0, cam: 0, screen: 0 };
  const starts: Record<LocalDevice, number> = { mic: 0, cam: 0, screen: 0 };
  // The start under way, by its turn: it still counts when that is the newest.
  const opening: Record<LocalDevice, number> = { mic: 0, cam: 0, screen: 0 };
  const comes = (device: LocalDevice) => starts[device] > 0 && opening[device] === turns[device];
  // The effect's notice is said once per effect.
  let effectNoticed: EffectNotice = null;
  let ended = false;
  let speech = false;
  // The event stream stands: what this tab tells the call comes back to it.
  let streaming = false;
  // Since when the event stream is away (0: it stands), and the media state
  // the server was not told meanwhile.
  let awaySince = 0;
  let mediaDue = false;
  const timers = new Set<number>();

  const set = (change: Partial<SessionView>) => {
    view = { ...view, ...change };
    for (const listener of [...listeners]) listener();
  };
  // Through `set`: the screen draws again only for a new view.
  const say = (text: string) => {
    notice = { text, at: Date.now() };
    set({});
  };
  const fail = (error: unknown) => {
    if (error instanceof MediaFailure && !error.message) return;
    say((error as Error)?.message || String(error));
  };
  // Pointers on a shared screen: a person's latest point, and the dots of
  // their marks (a stroke) – points fading after POINTER_MS, strokes after
  // MARK_MS.
  const shownFor = (q: PointerShown, now: number) => q.at > now - (q.mark ? MARK_MS : POINTER_MS);
  const addPointer = (p: PointerShown) => {
    const now = Date.now();
    set({ pointers: [...view.pointers.filter((q) => shownFor(q, now) && (p.mark || q.mark || q.from !== p.from)), p].slice(-300) });
    later(() => set({ pointers: view.pointers.filter((q) => shownFor(q, Date.now())) }), (p.mark ? MARK_MS : POINTER_MS) + 50);
  };
  const later = (fn: () => void, ms: number) => {
    const timer = window.setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timers.add(timer);
  };
  // Longer with every try, and not everybody's at the same moment.
  const pause = (tries: number, most: number) => new Promise<void>((resolve) => later(resolve, Math.min(most, 1000 * 2 ** tries) * (0.5 + Math.random())));

  // While a device starts: a second click does nothing (`comes`), and its
  // button shows it when it takes longer.
  const starting = async <R>(device: LocalDevice, start: (turn: number) => Promise<R>): Promise<R> => {
    const turn = ++turns[device];
    opening[device] = turn;
    starts[device]++;
    later(() => {
      if (starts[device] && !view.starting[device]) set({ starting: { ...view.starting, [device]: true } });
    }, STARTING_MS);
    try {
      return await start(turn);
    } finally {
      starts[device]--;
      if (!starts[device] && view.starting[device]) set({ starting: { ...view.starting, [device]: false } });
    }
  };

  // Outgoing messages one after another: an offer before its candidates.
  let queue: Promise<unknown> = Promise.resolve();
  const post = <T>(path: string, body: Record<string, unknown>) => {
    const next = queue.then(() => api<T>(`${base}/${path}`, { call: callId, client, ...extra, ...body }));
    queue = next.catch(() => {});
    return next;
  };
  // A transport closing for a new one (promotion): its goodbyes would go out
  // under this tab's new id and end the others' fresh connection to it.
  let hushed = false;
  const send = (signal: MeshSignal) => {
    if (ended || !callId || hushed) return;
    void post("signal", signal as unknown as Record<string, unknown>).catch((e) => {
      // A peer that left meanwhile is no error worth showing.
      if (!/nicht mehr im Anruf|no longer in the call/i.test((e as Error).message)) console.warn("Call signal", e);
    });
  };

  const media = (): CallMedia => ({
    mic: !!tracks.audio,
    cam: !!tracks.camera,
    screen: !!tracks.screen,
    blur: view.blur,
    ...(tracks.screen && tracks.screenAudio ? { screenAudio: true } : {}),
    ...(tracks.screen && view.pointersAllowed ? { pointers: true } : {}),
    ...(speech ? { speech: true } : {}),
    ...(transport ? { camStream: transport.streamIds.camera, screenStream: transport.streamIds.screen } : {}),
  });
  const publishMedia = async () => {
    set({
      mic: !!tracks.audio,
      cam: !!tracks.camera,
      screen: !!tracks.screen,
      screenAudio: !!tracks.screen && !!tracks.screenAudio,
      noiseActive: !!tracks.audio && !!denoised,
      effectPipeline: tracks.camera ? view.effectPipeline : null,
      preview: tracks.camera ? new MediaStream([tracks.camera]) : null,
      screenPreview: tracks.screen ? new MediaStream([tracks.screen]) : null,
    });
    await transport?.setLocal(tracks);
    if (!callId || ended) return;
    mediaDue = !!awaySince;
    if (mediaDue) return;
    try {
      await post("media", { media: media() });
    } catch (e) {
      if (!isTransient(e)) throw e;
      mediaDue = true;
      later(() => {
        if (mediaDue && !awaySince) void tellMedia();
      }, 3000);
    }
  };
  // What was switched on or off while the server was away. Refused by now
  // (three screens already, the call grew to audio only): off here as well.
  const tellMedia = async (): Promise<void> => {
    try {
      await publishMedia();
    } catch (e) {
      if (tracks.screen) stopScreen();
      else if (tracks.camera) stopCamera();
      else return;
      fail(e);
      await tellMedia();
    }
  };
  const stopEffects = () => {
    effects?.stop();
    effects = null;
  };
  const closeCamera = () => {
    stopEffects();
    rawCamera?.stop();
    rawCamera = null;
    tracks.camera = null;
  };
  const closeMic = () => {
    denoised?.stop();
    denoised = null;
    rawMic?.stop();
    rawMic = null;
    tracks.audio = null;
  };
  // Off, and what still starts as well.
  const stopCamera = () => {
    turns.cam++;
    closeCamera();
  };
  const stopMic = () => {
    turns.mic++;
    closeMic();
  };
  const stopScreen = () => {
    turns.screen++;
    // The next share starts without the others' pointers again.
    if (view.pointersAllowed) view = { ...view, pointersAllowed: false };
    tracks.screen?.stop();
    tracks.screenAudio?.stop();
    tracks.screen = null;
    tracks.screenAudio = null;
  };
  const stopAll = () => {
    stopMic();
    stopScreen();
    stopCamera();
    tracks = { audio: null, camera: null, screen: null, screenAudio: null };
  };
  // The effect's way changed: shown, and its notice said once (a simpler
  // blur than chosen, or none possible here).
  const notePipeline = (pipeline: EffectPipeline) => {
    if (ended) return;
    const said = effectNotice(view.effect, pipeline, segmentationState());
    set({ effectPipeline: pipeline, effectNotice: said });
    if (said && said !== effectNoticed) {
      effectNoticed = said;
      notice = { text: `effect:${said}`, at: Date.now() };
      for (const listener of [...listeners]) listener();
    }
  };
  // The camera track sent: the raw one (no effect, or the camera's own
  // blur), or drawn with the effect (one drawn track per camera: a new
  // effect changes what it draws).
  const cameraTrack = async (raw: MediaStreamTrack) => {
    const effect = view.effect;
    if (effect.kind === "none") {
      stopEffects();
      await nativeBlur(raw, false);
      notePipeline("none");
      return raw;
    }
    if (effect.kind === "blur" && (await nativeBlur(raw, true))) {
      stopEffects();
      notePipeline("native");
      return raw;
    }
    await nativeBlur(raw, false);
    // Switched off meanwhile: nothing is drawn any more.
    if (rawCamera !== raw) return raw;
    if (effects && effects.source === raw) {
      effects.setEffect(effect);
      notePipeline(effects.pipeline());
      return effects.track;
    }
    stopEffects();
    effects = startEffects(raw, effect, { ownImage: readOwnBackground, onPipeline: notePipeline });
    notePipeline(effects ? effects.pipeline() : "unavailable");
    return effects?.track ?? raw;
  };
  // The microphone track sent: the raw one, or through RNNoise when chosen
  // (the browser's own suppression when that does not start).
  const micTrack = async (raw: MediaStreamTrack) => {
    denoised?.stop();
    denoised = null;
    if (!view.noise) return raw;
    try {
      const { denoise } = await import("./noise");
      const next = await denoise(raw);
      if (ended || rawMic !== raw || !view.noise) {
        next.stop();
        return raw;
      }
      (denoised as Denoised | null)?.stop();
      denoised = next;
      return next.track;
    } catch (e) {
      console.warn("Call: noise suppression", (e as Error)?.message || e);
      notice = { text: "noise:failed", at: Date.now() };
      for (const listener of [...listeners]) listener();
      return raw;
    }
  };
  // Switches the microphone or the camera on, or over to another one (the
  // one running goes on until the new one is there). False when that became
  // void meanwhile: the call ended, it was switched off or another start
  // came later, or the person may no longer send.
  const openMic = (deviceId?: string) =>
    starting("mic", async (turn) => {
      const raw = await acquire("microphone", () => microphone(deviceId));
      if (ended || turn !== turns.mic || !view.speaker) {
        raw.stop();
        return false;
      }
      closeMic();
      rawMic = raw;
      raw.addEventListener("ended", () => void micGone(raw).catch(fail));
      const sent = await micTrack(raw);
      if (rawMic !== raw) return false;
      tracks.audio = sent;
      return true;
    });
  const openCamera = (deviceId?: string) =>
    starting("cam", async (turn) => {
      const raw = await acquire("camera", () => camera(view.mode, deviceId));
      if (ended || turn !== turns.cam || !view.speaker || !videoAllowed(view.mode)) {
        raw.stop();
        return false;
      }
      closeCamera();
      rawCamera = raw;
      raw.addEventListener("ended", () => void cameraGone(raw).catch(fail));
      const sent = await cameraTrack(raw);
      if (rawCamera !== raw) return false;
      tracks.camera = sent;
      return true;
    });
  // The microphone or the camera is gone while it runs (unplugged, its
  // permission withdrawn). The microphone goes on with the default one, else
  // it is off; the camera goes off – no other one shows the person unasked.
  // Both say so. The next start does not ask for the missing device again.
  let micGoneAt = 0;
  async function micGone(raw: MediaStreamTrack | null) {
    if (ended || !raw || rawMic !== raw) return;
    const again = Date.now() - micGoneAt < GONE_AGAIN_MS;
    micGoneAt = Date.now();
    stopMic();
    set({ choice: { ...view.choice, audioinput: undefined } });
    try {
      if (again) say("device:mic-gone");
      // Muted meanwhile: that is told already.
      else if (!(await openMic())) return;
      else say("device:mic-default");
    } catch (e) {
      if (/^media:microphone:(denied|busy)/.test((e as Error)?.message)) fail(e);
      else say("device:mic-gone");
    }
    await publishMedia();
    void listDevices().then((devices) => set({ devices }));
  }
  async function cameraGone(raw: MediaStreamTrack | null) {
    if (ended || !raw || rawCamera !== raw) return;
    stopCamera();
    set({ choice: { ...view.choice, videoinput: undefined } });
    say("device:cam-gone");
    await publishMedia();
    void listDevices().then((devices) => set({ devices }));
  }
  const savePrefs = () => writeCallPrefs({ effect: view.effect, noise: view.noise, shareAudio: view.shareAudio });
  const applyEffect = async (effect: VideoEffect, reload = false) => {
    effectNoticed = null;
    set({ effect, blur: effect.kind !== "none", ...(effect.kind === "none" ? { effectNotice: null } : { lastEffect: effect }) });
    savePrefs();
    const raw = rawCamera;
    if (raw) {
      if (reload && effects?.source === raw) effects.setEffect(effect, true);
      const sent = await cameraTrack(raw);
      if (rawCamera === raw) tracks.camera = sent;
    }
    await publishMedia();
  };

  function finish(status: SessionStatus, error: string | null = null) {
    if (ended) return;
    ended = true;
    source?.close();
    source = null;
    transport?.close();
    stopAll();
    releaseSegmenter();
    for (const timer of timers) window.clearTimeout(timer);
    if (statsTimer) window.clearInterval(statsTimer);
    statsTimer = 0;
    window.removeEventListener("pagehide", onPageHide);
    set({ status, error, starting: { mic: false, cam: false, screen: false }, reconnecting: false, mediaLost: false, remote: [], preview: null, screenPreview: null, mic: false, cam: false, screen: false, screenAudio: false, noiseActive: false, effectPipeline: null });
    onEnd();
  }
  // The others see at once that this tab is gone.
  const sayLeft = (id: string) => api(`${base}/leave`, { call: id, client, ...extra }).catch(() => {});
  // Out of the call and its devices off here as well: the browser may keep
  // the page and show it again.
  function onPageHide() {
    if (ended) return;
    if (!callId) {
      if (how && view.status === "joining") keepPlace(place, client);
      return;
    }
    try {
      navigator.sendBeacon(`${base}/leave`, new Blob([JSON.stringify({ call: callId, client, ...extra })], { type: "application/json" }));
    } catch {}
    finish("ended");
  }

  // Into another room of the call (breakout rooms): a LiveKit token for
  // it, or – peer to peer – only the others of the room as peers.
  let moving: Promise<void> | null = null;
  async function moveRoom(room: number) {
    const current = transport;
    if (current?.move && callId) {
      const access = await post<MediaAccess>("token", {});
      if (access.kind === "livekit") await current.move(access).catch(() => void mendMedia(current));
    }
    // The server forgot this person's media state with the move.
    if (callId && !ended) await post("media", { media: media() });
    set({ room });
  }

  async function applyState(call: CallView) {
    const me = call.people.find((p) => p.id === self.id);
    const speaker = !!me?.speaker;
    const room = me?.room ?? 0;
    const mode = callMode(callLoad(call.people), call.media === "livekit");
    const lost = view.speaker && !speaker;
    const modeChanged = mode !== view.mode;
    const roomChanged = room !== view.room;
    // A hand per device.
    const hand = view.added ? !!me?.devices?.find((d) => d.peer === view.peer)?.hand : !!me?.hand;
    owners = new Map(call.people.flatMap((p) => [[p.id, p.id] as const, ...(p.devices ?? []).map((d) => [d.peer, p.id] as const)]));
    set({ call, speaker, mode, hand, moderator: !!me?.moderator });
    // Peer to peer, a breakout room is a mesh of its own: only its people –
    // every device of theirs, the person's own other devices too.
    transport?.setPeers(
      devicePeers(
        call.people.filter((p) => (p.room ?? 0) === room),
        view.peer,
      ).map((d) => ({ id: d.id, speaker: d.person.speaker, camStream: d.media.camStream, screenStream: d.media.screenStream })),
      speaker,
    );
    // (Between two connections it waits for the new one: `renew`.)
    if (roomChanged && !moving && transport)
      moving = moveRoom(room)
        .catch(fail)
        .finally(() => (moving = null));
    if (modeChanged) transport?.setMode(mode);
    // No longer allowed to speak, or the call grew to audio only.
    if (lost) {
      stopAll();
      await publishMedia().catch(() => {});
    } else if (!videoAllowed(mode) && (rawCamera || tracks.screen)) {
      stopCamera();
      stopScreen();
      await publishMedia().catch(() => {});
    } else if (modeChanged && tracks.camera && rawCamera) await fitCamera(rawCamera, mode);
  }

  function onEvent(data: Record<string, unknown>) {
    for (const listener of [...eventListeners])
      try {
        listener(data);
      } catch {}
    switch (data.type) {
      case "state": {
        const call = data.call as CallView;
        if (resync) {
          resync = false;
          caughtUp(call);
        }
        void applyState(call);
        return;
      }
      case "signal": {
        const from = String(data.from);
        const kind = String(data.kind);
        if (kind === "offer" || kind === "answer" || kind === "ice" || kind === "bye") {
          const signal = data as { kind: string; sdp?: string; candidate?: RTCIceCandidateInit | null };
          if (waiting) waiting.push({ from, data: signal });
          else transport?.receive(from, signal);
          return;
        }
        const name = String(data.name || "");
        if (kind === "chat") {
          const line: ChatLine = { id: rid(), from, name, text: String(data.text || ""), at: Number(data.at) || Date.now(), mine: false };
          set({ chat: [...view.chat, line].slice(-CHAT_KEEP), unread: view.unread + 1 });
        } else if (kind === "reaction") {
          const shown: ReactionShown = { id: rid(), from, name, emoji: String(data.emoji), at: Date.now() };
          set({ reactions: [...view.reactions, shown].slice(-20) });
          later(() => set({ reactions: view.reactions.filter((r) => r.id !== shown.id) }), REACTION_MS);
        } else if (kind === "pointer") {
          addPointer({ from, name, x: Number(data.x), y: Number(data.y), at: Date.now(), mark: !!data.mark, ...(typeof data.screen === "string" ? { screen: data.screen } : {}) });
        }
        return;
      }
      case "replaced":
        finish("replaced");
        return;
      // The person's main device left or dropped out: this one takes over.
      case "promoted":
        promote();
        return;
      // Another person's added device took over from their main one: the
      // connection to their main device starts over (it reached the old one).
      case "device-promoted":
        transport?.forget?.(String(data.user));
        return;
      case "ended":
      case "revoked":
        finish("ended");
        return;
      case "removed":
        finish("removed");
        return;
      // A moderator muted everyone: the microphone goes off here (it can be
      // switched on again).
      case "mute":
        if (tracks.audio || view.mic) {
          stopMic();
          void publishMedia().catch(fail);
        } else stopMic();
        notice = { text: `mute:${String(data.by || "")}`, at: Date.now() };
        for (const listener of [...listeners]) listener();
        return;
      case "broadcast": {
        const b: Broadcast = { id: rid(), name: String(data.name || ""), text: String(data.text || ""), at: Number(data.at) || Date.now() };
        set({ broadcasts: [...view.broadcasts, b].slice(-5) });
        return;
      }
      // A recording request ended or a recording started: the state shows it;
      // a "no" or a failure is noted (never who said no).
      case "recording":
        if (data.outcome === "declined" || data.outcome === "expired" || data.outcome === "failed") {
          notice = { text: `recording:${String(data.outcome)}`, at: Date.now() };
          for (const listener of [...listeners]) listener();
        }
        return;
    }
  }

  // The transport for this tab's peer id: LiveKit with the join's (or a
  // fresh) token, or the mesh.
  let iceServers: RTCIceServer[] = [];
  // A connection that fails is reported once per person: without TURN,
  // the administrators get a recommendation to set one up
  // (lib/calls/failures.ts). The person sees the hint in the call.
  const reported = new Set<string>();
  let via: CallTransport["kind"] | null = null;
  async function connect(access: MediaAccess | undefined, peer: string): Promise<CallTransport> {
    let next: CallTransport;
    via = access?.kind === "livekit" ? "livekit" : "mesh";
    if (access?.kind === "livekit") {
      // Loaded only for a call through the media server.
      const { livekitTransport } = await import("./livekit-transport");
      next = await livekitTransport({
        selfId: peer,
        url: access.url,
        token: access.token,
        onServerVersion: (version) => void post("server-info", { version }).catch(() => {}),
        onLost: () => void mendMedia(next),
      });
    } else next = meshTransport({ selfId: peer, iceServers, send });
    next.onChange(() => {
      if (transport !== next) return;
      const remote = next.remote();
      for (const r of remote)
        if (r.state === "failed" && !reported.has(r.userId)) {
          reported.add(r.userId);
          void post("failed", { peer: r.userId }).catch(() => {});
        }
      checkStalled(remote);
      // Who speaks, as people (an added device's microphone is its person's voice).
      set({ remote, speaking: [...new Set((next.speaking?.() ?? []).map((id) => owners.get(id) ?? id))] });
    });
    return next;
  }
  // Connections that do not come about (#1020): shown after STALLED_MS and
  // reported like a failed one. Only the mesh: the media server has its own.
  const stallWatch: StallWatch = new Map();
  function checkStalled(remote = transport?.remote() ?? []) {
    if (ended || transport?.kind !== "mesh") {
      stallWatch.clear();
      if (view.stalled.length) set({ stalled: [] });
      return;
    }
    // Two listeners send each other nothing: their connection is never made.
    const speakers = new Map(devicePeers(view.call?.people ?? [], view.peer).map((d) => [d.id, d.person.speaker]));
    const stalled = stalledPeers(stallWatch, remote, Date.now(), (id) => view.speaker || speakers.get(id) === true);
    for (const id of stalled)
      if (!reported.has(id)) {
        reported.add(id);
        void post("failed", { peer: id }).catch(() => {});
      }
    if (stalled.join() !== view.stalled.join()) set({ stalled });
  }

  // This added device became the main one (lib/calls/store.ts "Promotion"):
  // it takes the account's id and connects again under it – the mesh anew,
  // LiveKit with a fresh token for the main identity. What it sends goes on
  // (the same tracks); microphone and sound stay as they were, the screen
  // asks. Signals that arrive meanwhile wait for the new transport.
  let promoting: Promise<void> | null = null;
  const promote = () => {
    if (view.added && !promoting)
      promoting = promoteHere()
        .catch(fail)
        .finally(() => (promoting = null));
  };
  let waiting: { from: string; data: { kind: string; sdp?: string; candidate?: RTCIceCandidateInit | null } }[] | null = null;
  async function promoteHere() {
    const kind = via;
    if (ended || !callId || !kind) return;
    await renew({ peer: self.id, added: false, handedOver: true, promoted: !view.sound || (view.speaker && !view.mic) }, async () => (kind === "livekit" ? await post<MediaAccess>("token", {}) : { kind: "mesh" }));
  }
  // Another connection to the others in place of the one so far. To the
  // media server until it is made: `access` is asked for a token each time.
  // The newest one counts (promoted while an earlier one is still tried).
  let renewal = 0;
  // Whose cameras the screen shows: it says so only when that changes.
  let watched: [userIds: string[], large: string | null] | null = null;
  async function renew(change: Partial<SessionView>, access: (tries: number) => Promise<MediaAccess | undefined>) {
    const old = transport;
    const turn = ++renewal;
    const over = () => ended || turn !== renewal;
    const buffer: NonNullable<typeof waiting> = [];
    waiting = buffer;
    transport = null;
    set(change);
    hushed = true;
    try {
      old?.close();
    } finally {
      hushed = false;
    }
    try {
      let next: CallTransport | null = null;
      for (let tries = 0; !next; tries++) {
        try {
          const to = await access(tries);
          if (over()) return;
          next = await connect(to, view.peer);
        } catch (e) {
          if (over()) return;
          if (via !== "livekit" || refused(e)) throw e;
          set({ mediaLost: true });
          await pause(tries, 15_000);
          if (over()) return;
        }
      }
      if (over()) return next.close();
      transport = next;
      if (view.mediaLost) set({ mediaLost: false });
      next.setMode(view.mode);
      if (view.audioOnly) next.setReceiveVideo?.(false);
      if (view.lowered) next.setLowered?.(true);
      if (watched) next.setVisible?.(...watched);
      if (view.call) await applyState(view.call);
      waiting = null;
      for (const s of buffer.splice(0)) next.receive(s.from, s.data);
      // The new transport's stream ids go out with the media state.
      await publishMedia();
    } finally {
      if (turn === renewal) {
        waiting = null;
        if (!ended && view.mediaLost && !mending) set({ mediaLost: false });
      }
    }
  }

  // The media server's connection broke off (it restarted, or the network was
  // away for longer than its client tries): a fresh token and a new
  // connection, with growing pauses.
  let mending = false;
  async function mendMedia(lost: CallTransport) {
    if (mending || ended || transport !== lost) return;
    mending = true;
    set({ mediaLost: true });
    try {
      for (let tries = 0; !ended && transport === lost; tries++) {
        await pause(tries, 15_000);
        if (transport !== lost || lost.connected?.()) return;
        // The server first; and a move to another room makes a connection
        // itself. Nothing was asked for: the pauses do not grow.
        if (awaySince || moving) {
          tries = 0;
          continue;
        }
        try {
          const access = await post<MediaAccess>("token", {});
          if (transport !== lost || access.kind !== "livekit") return;
          await lost.move?.(access);
          if (!ended) await revive();
          if (lost.connected?.()) return;
        } catch (e) {
          // Not in the call any more: the event stream tells why.
          if (refused(e)) return;
        }
      }
    } finally {
      mending = false;
      if (!ended) set({ mediaLost: false });
    }
  }
  // A tab the browser froze: the media server's client stopped what it sent.
  async function revive() {
    const over = (track: MediaStreamTrack | null) => track?.readyState === "ended";
    if (over(rawMic) || over(tracks.audio)) await micGone(rawMic);
    if (over(rawCamera) || over(tracks.camera)) await cameraGone(rawCamera);
    if (over(tracks.screen)) {
      stopScreen();
      await publishMedia();
    }
  }

  // ---- The event stream ----
  //
  // "ready", the call as it is, then what happens. When it breaks off, the
  // browser tries again by itself – but gives up for good at any answer that
  // is no stream, such as a proxy's error page while the server restarts.
  // Then it is opened again here with growing pauses; microphone, camera and
  // the connections to the others go on. Only the server's own "no" ends the
  // call, or RECONNECT_MS without it.
  const streamUrl = () => `${base}/stream?call=${encodeURIComponent(callId!)}&client=${encodeURIComponent(client)}${extraQuery}`;
  // Resolves once it stands (true) or was closed for good before (false).
  function openStream(): Promise<boolean> {
    source?.close();
    const s = new EventSource(streamUrl());
    source = s;
    return new Promise((resolve) => {
      s.onmessage = (e) => {
        if (source !== s) return;
        try {
          const data = JSON.parse(e.data) as Record<string, unknown>;
          if (data.type !== "ready") return onEvent(data);
          resolve(true);
          back();
        } catch {}
      };
      s.onerror = () => {
        if (source !== s || ended) return;
        away();
        if (s.readyState !== EventSource.CLOSED) return;
        resolve(false);
        void regain();
      };
    });
  }
  // The last time a timer ran, and the sleep the computer woke up from.
  let lastRun = Date.now();
  let slept: { since: number; until: number } | null = null;
  const awake = () => {
    const now = Date.now();
    if (now - lastRun > ASLEEP_MS) slept = { since: lastRun, until: now };
    lastRun = now;
    return now;
  };
  function away() {
    if (awaySince) return;
    const now = awake();
    awaySince = slept && now - slept.until < RECONNECT_MS ? slept.since : now;
    later(() => {
      if (awaySince && !view.reconnecting) set({ reconnecting: true });
    }, RECONNECTING_SHOWN_MS);
  }
  let resync = false;
  function back() {
    if (!awaySince) return;
    awaySince = 0;
    resync = true;
    if (view.reconnecting) set({ reconnecting: false });
    if (mediaDue) void tellMedia();
  }
  // The first state after a gap: what happened meanwhile and is not in it.
  function caughtUp(call: CallView) {
    // The person's main device left: this one took over.
    const me = call.people.find((p) => p.id === self.id);
    if (view.added && me && !me.devices?.some((d) => d.peer === view.peer)) promote();
    // Somebody came back with another tab: their old connection is dead.
    const before = new Map(devicePeers(view.call?.people ?? [], view.peer).map((d) => [d.id, d]));
    for (const d of devicePeers(call.people, view.peer)) {
      const was = before.get(d.id);
      if (was && (was.person.joinedAt !== d.person.joinedAt || (was.media.camStream && d.media.camStream && was.media.camStream !== d.media.camStream))) transport?.forget?.(d.id);
    }
  }
  const overdue = () => !!awaySince && Date.now() - awaySince > RECONNECT_MS;
  function giveUp() {
    const id = callId;
    finish("ended");
    if (id) void sayLeft(id);
  }
  // Is this tab still in the call? The status of the server's answer (200:
  // yes), or 0 when it was not the server that answered.
  async function ask(): Promise<number> {
    const abort = new AbortController();
    later(() => abort.abort(), 10_000);
    try {
      const r = await fetch(streamUrl(), { cache: "no-store", headers: { Accept: "text/event-stream" }, signal: abort.signal });
      const type = r.headers.get("Content-Type") ?? "";
      if (r.ok) return type.includes("event-stream") ? 200 : 0;
      return type.includes("json") && [401, 403, 404, 409].includes(r.status) ? r.status : 0;
    } catch {
      return 0;
    } finally {
      abort.abort();
    }
  }
  let regaining = false;
  async function regain() {
    if (regaining) return;
    regaining = true;
    try {
      for (let tries = 0; !ended; tries++) {
        if (overdue()) return giveUp();
        const answer = await ask();
        if (ended) return;
        if (answer === 409 ? await rejoin() : answer === 200 && (await openStream())) return;
        if (answer && answer !== 200 && answer !== 409) return finish("ended");
        await pause(tries, 5000);
      }
    } finally {
      regaining = false;
    }
  }
  // The server let this tab go (unseen for too long): back into the same
  // call without asking, once, and what runs here goes on. True when that is
  // settled either way. Who moved the call to another device, was sent out or
  // has a recording to agree to first does not come back by itself.
  let rejoinedAt = 0;
  async function rejoin(): Promise<boolean> {
    if (rejoinedAt && Date.now() - rejoinedAt < RECONNECT_MS) {
      finish("ended");
      return true;
    }
    let joined: Joined;
    try {
      joined = await api<Joined>(`${base}/join`, { kind: context.kind, id: context.id, client, ...extra, call: callId, ...(how ? { device: view.added ? "add" : "ask" } : {}) });
    } catch (e) {
      if (!ended && !refused(e)) return false;
      finish((e as ApiError).data?.code === "already_in_call" ? "replaced" : "ended");
      return true;
    }
    if (ended) {
      void sayLeft(joined.call.id);
      return true;
    }
    rejoinedAt = Date.now();
    iceServers = joined.ice.iceServers as RTCIceServer[];
    const me = joined.call.people.find((p) => p.id === self.id);
    // Settled with the stream; the media server may take longer.
    return await new Promise<boolean>((settled) => {
      const change = { call: joined.call, right: joined.right, peer: joined.me.device ?? self.id, added: !!joined.me.added, room: me?.room ?? 0, turn: joined.ice.turn };
      void renew(change, async (tries) => {
        if (tries) return await post<MediaAccess>("token", {});
        // As on joining: the stream first, then the connections.
        settled(await openStream());
        return joined.media;
      })
        .catch(fail)
        .finally(() => settled(false));
    });
  }

  // The connections' quality, every few seconds (lib/calls/quality.ts):
  // shown per person; on a bad network of this browser its video goes
  // smaller first, then "Nur Ton" is suggested.
  let statsTimer = 0;
  let samples = new Map<string, StatsSample>();
  let adaptState: AdaptState = ADAPT_START;
  // Once per call: whether this browser's connection runs over a TURN relay
  // (a boolean, no address – the administrators' statistics, lib/comms-stats.ts).
  let iceReported = false;
  const STATS_MS = 2000;
  async function measure() {
    const current = transport;
    if (ended || !current?.stats || view.status !== "joined" || document.visibilityState === "hidden") return;
    const stats = await current.stats().catch(() => null);
    if (!stats || ended || transport !== current) return;
    const quality: Record<string, LinkQuality> = {};
    const next = new Map<string, StatsSample>();
    for (const [peer, sample] of Object.entries(stats.peers)) {
      quality[peer] = qualityOf(sample.packetsReceived || sample.rtt != null ? linkStats(samples.get(peer), sample) : null, sample);
      next.set(peer, sample);
    }
    const own = stats.own ? qualityOf(linkStats(null, stats.own), stats.own) : "unknown";
    samples = next;
    if (!iceReported && typeof stats.relay === "boolean" && base === MEMBERS.base) {
      iceReported = true;
      void post("ice", { relay: stats.relay, transport: current.kind }).catch(() => {});
    }
    const step = adapt(adaptState, own, Date.now());
    adaptState = step.state;
    if (step.action === "lower") {
      transport?.setLowered?.(true);
      if (rawCamera) await fitCamera(rawCamera, "reduced");
      set({ lowered: true });
    } else if (step.action === "restore" && view.lowered) {
      transport?.setLowered?.(false);
      if (rawCamera) await fitCamera(rawCamera, view.mode);
      set({ lowered: false });
    }
    if (step.action === "suggest" && !view.audioOnly) set({ suggestAudioOnly: true });
    set({ quality, ownQuality: own });
  }

  async function join(consent = false) {
    window.addEventListener("pagehide", onPageHide);
    try {
      let joined: Joined;
      try {
        joined = await api<Joined>(`${base}/join`, { kind: context.kind, id: context.id, client, ...extra, ...(consent ? { consent: true } : {}), ...(how ? { device: how } : {}) });
      } catch (e) {
        const failed = e as { status?: number; data?: Record<string, unknown> | null };
        // A recording runs: the person decides first (the call screen asks).
        if (failed.status === 428 && !consent) return set({ status: "consent", error: (e as Error).message });
        // In the call on another device already: add this one, or move here.
        if (failed.status === 409 && failed.data?.code === "already_in_call") {
          const options = (Array.isArray(failed.data.options) ? failed.data.options : []).filter((o): o is "add" | "transfer" => o === "add" || o === "transfer");
          return set({ status: "choose", error: (e as Error).message, deviceChoice: { devices: Number(failed.data.devices) || 2, options: options.length ? options : ["transfer"] } });
        }
        throw e;
      }
      // Closed while the answer was on its way: the server has this tab in the call.
      if (ended) return void sayLeft(joined.call.id);
      callId = joined.call.id;
      lastRun = Date.now();
      // The id the others know this tab by (older servers: the account's).
      const peer = joined.me?.device ?? self.id;
      const added = !!joined.me?.added;
      set({ peer, added, sound: !added, deviceChoice: null });
      iceServers = joined.ice.iceServers as RTCIceServer[];
      // A meeting's guest link (#953) answers without `media` when it has none of its own.
      const connected = await connect(joined.media, peer);
      if (ended) return connected.close();
      transport = connected;
      set({ status: "joined", error: null, right: joined.right, speaker: joined.me.speaker, moderator: !!joined.me.moderator, turn: joined.ice.turn, googleStun: joined.media?.kind !== "livekit" && !!joined.ice.googleStun });
      // The stream first, then the connections: an offer the others send
      // to this tab must find it listening (else it is lost and both sides
      // wait for each other).
      await Promise.race([openStream(), new Promise((resolve) => window.setTimeout(resolve, 10_000))]);
      if (ended) return;
      // A state that came over the stream meanwhile is newer than the join's.
      if (!view.call) await applyState(joined.call);
      streaming = true;
      // Known before the stream stood: told now, or the state it brings
      // about (captions become possible) would never reach this tab.
      if (speech) await post("media", { media: media() }).catch(() => {});
      if (ended) return;
      if (!statsTimer)
        statsTimer = window.setInterval(() => {
          awake();
          if (overdue()) return giveUp();
          checkStalled();
          void measure().catch(() => {});
        }, STATS_MS);
      void listDevices().then((devices) => set({ devices }));
      void readOwnBackground().then((own) => !ended && set({ ownBackground: !!own }));
      // The device check's choice: once, after the first join (an added
      // device stays muted, a listener has no microphone).
      const wanted = start;
      start = undefined;
      if (wanted && !added && session) {
        if (wanted.mic && view.speaker) await session.toggleMic();
        if (wanted.cam && view.speaker && videoAllowed(view.mode)) await session.toggleCam();
      }
    } catch (e) {
      const id = ended ? null : callId;
      finish("error", (e as Error).message);
      if (id) void sayLeft(id);
    }
  }
  // Set before the join answers (it is asynchronous).
  let session: CallSession | null = null;
  // Push to talk: Space is held (the microphone goes off when let go).
  let talkWanted = false;
  // "Nur Ton": no video sent (camera and screen stop) or received.
  async function setAudioOnly(on: boolean) {
    if (view.audioOnly === on) return;
    set({ audioOnly: on, suggestAudioOnly: false });
    transport?.setReceiveVideo?.(!on);
    if (on) {
      // Also a camera or a screen that only starts.
      const video = rawCamera || tracks.screen;
      stopCamera();
      stopScreen();
      if (video) await publishMedia();
    }
  }
  void join();

  const guarded = (fn: () => Promise<void>) => async () => {
    if (ended) return;
    try {
      await fn();
    } catch (e) {
      fail(e);
    }
  };
  // The same with arguments.
  const guarded2 =
    <A extends unknown[]>(fn: (...args: A) => Promise<void>) =>
    async (...args: A) => {
      if (ended || !callId) return;
      try {
        await fn(...args);
      } catch (e) {
        fail(e);
      }
    };

  session = {
    snapshot: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async leave() {
      const id = callId;
      finish("ended");
      if (id) await sayLeft(id);
    },
    toggleMic: guarded(async () => {
      if (tracks.audio || view.mic) stopMic();
      else if (comes("mic") || !(await openMic(view.choice.audioinput))) return;
      await publishMedia();
      void listDevices().then((devices) => set({ devices }));
    }),
    toggleCam: guarded(async () => {
      if (tracks.camera || view.cam) stopCamera();
      else {
        if (comes("cam")) return;
        // "Nur Ton" ends with the camera switched on.
        if (view.audioOnly) await setAudioOnly(false);
        if (!(await openCamera(view.choice.videoinput))) return;
      }
      await publishMedia();
      void listDevices().then((devices) => set({ devices }));
    }),
    toggleScreen: guarded(async () => {
      if (tracks.screen) stopScreen();
      else {
        if (comes("screen")) return;
        if (view.audioOnly) await setAudioOnly(false);
        const captured = await starting("screen", async (turn) => {
          const got = await acquire("screen", () => screen(view.mode, view.shareAudio));
          if (!ended && turn === turns.screen && view.speaker && videoAllowed(view.mode)) return got;
          // The picker was open while the call ended, or video was no longer possible.
          got.video.stop();
          got.audio?.stop();
          return null;
        });
        if (!captured) return;
        const track = captured.video;
        // Ended from the browser's own bar.
        track.addEventListener("ended", () => {
          if (tracks.screen !== track) return;
          stopScreen();
          void publishMedia().catch(fail);
        });
        // The sound alone ended (the tab closed its audio): the picture goes on.
        captured.audio?.addEventListener("ended", () => {
          if (tracks.screenAudio !== captured.audio) return;
          tracks.screenAudio = null;
          void publishMedia().catch(fail);
        });
        tracks.screen = track;
        tracks.screenAudio = captured.audio;
        try {
          await publishMedia();
        } catch (e) {
          // Refused (three share already, or the call became audio only): it stops here too.
          stopScreen();
          await publishMedia().catch(() => {});
          throw e;
        }
        return;
      }
      await publishMedia();
    }),
    toggleBlur: guarded(async () => {
      await applyEffect(view.effect.kind === "none" ? view.lastEffect : NO_EFFECT);
    }),
    setEffect: async (effect) => {
      if (ended) return;
      await applyEffect(effect).catch(fail);
    },
    setOwnBackground: async (file) => {
      if (ended) return;
      try {
        await saveOwnBackground(file);
        set({ ownBackground: true });
        await applyEffect({ kind: "image", image: "own" }, true);
      } catch (e) {
        console.warn("Call: own background", (e as Error)?.message || e);
        notice = { text: "effect:picture", at: Date.now() };
        for (const listener of [...listeners]) listener();
      }
    },
    removeOwnBackground: async () => {
      if (ended) return;
      await removeOwnBackground();
      set({ ownBackground: false });
      // In use: a blur takes its place (the room stays out of sight).
      if (view.effect.kind === "image" && view.effect.image === "own") await applyEffect(DEFAULT_BLUR).catch(fail);
      else if (view.lastEffect.kind === "image" && view.lastEffect.image === "own") set({ lastEffect: DEFAULT_BLUR });
    },
    toggleNoise: guarded(async () => {
      set({ noise: !view.noise });
      savePrefs();
      const raw = rawMic;
      if (!raw) return;
      const sent = await micTrack(raw);
      if (rawMic !== raw) return;
      tracks.audio = sent;
      await publishMedia();
    }),
    // For the next share (a running one cannot get its sound afterwards; it can lose it).
    toggleShareAudio: guarded(async () => {
      set({ shareAudio: !view.shareAudio });
      savePrefs();
      if (!view.shareAudio && tracks.screenAudio) {
        tracks.screenAudio.stop();
        tracks.screenAudio = null;
        await publishMedia();
      }
    }),
    toggleHand: guarded(async () => {
      await post("hand", { up: !view.hand });
    }),
    async react(emoji) {
      if (ended) return;
      const shown: ReactionShown = { id: rid(), from: self.id, name: self.name, emoji, at: Date.now() };
      set({ reactions: [...view.reactions, shown].slice(-20) });
      later(() => set({ reactions: view.reactions.filter((r) => r.id !== shown.id) }), REACTION_MS);
      await post("signal", { kind: "reaction", emoji }).catch(fail);
    },
    async say(text) {
      const line = text.trim();
      if (ended || !line) return;
      await post("signal", { kind: "chat", text: line });
      set({ chat: [...view.chat, { id: rid(), from: view.peer, name: self.name, text: line, at: Date.now(), mine: true }].slice(-CHAT_KEEP) });
    },
    // Marks on a shared screen: at most every 80 ms (the relay's budget).
    point: (() => {
      let last = 0;
      return (screenOf: string, x: number, y: number, mark: boolean) => {
        const now = Date.now();
        if (ended || now - last < (mark ? 50 : 80)) return;
        last = now;
        addPointer({ from: view.peer, name: self.name, x, y, at: now, mark, screen: screenOf });
        void post("signal", { kind: "pointer", screen: screenOf, x, y, mark }).catch(() => {});
      };
    })(),
    async allow(userId, allow) {
      await post("speak", { user: userId, allow }).catch(fail);
    },
    async ring(userIds) {
      try {
        return (await post<{ rung: number }>("ring", { users: userIds })).rung;
      } catch (e) {
        fail(e);
        return 0;
      }
    },
    choose: async (kind, id) => {
      const choice = { ...view.choice, [kind]: id || undefined };
      writeDeviceChoice(choice);
      set({ choice });
      try {
        // A microphone or camera that runs or just starts switches at once.
        if (kind === "audioinput" && (tracks.audio || comes("mic"))) {
          if (await openMic(choice.audioinput)) await publishMedia();
        } else if (kind === "videoinput" && (rawCamera || comes("cam"))) {
          if (await openCamera(choice.videoinput)) await publishMedia();
        }
      } catch (e) {
        fail(e);
      }
    },
    readChat: () => set({ unread: 0 }),
    notice: () => notice,
    joinAgreeing: () => {
      if (ended || view.status !== "consent") return;
      set({ status: "joining", error: null });
      void join(true);
    },
    record: guarded2(async (kind: "av" | "audio", transcript: boolean) => void (await post("record", { kind, transcript }))),
    consent: guarded2(async (agree: boolean) => {
      const r = view.call?.recording;
      if (r) await post("consent", { recording: r.id, agree });
    }),
    stopRecording: guarded2(async () => void (await post("record-stop", {}))),
    muteAll: guarded2(async () => void (await post("mute-all", {}))),
    lowerHands: guarded2(async () => void (await post("lower-hands", {}))),
    remove: guarded2(async (userId: string) => void (await post("remove", { user: userId }))),
    setWebinar: guarded2(async (on: boolean) => void (await post("webinar", { on }))),
    openBreakouts: guarded2(async (input: Record<string, unknown>) => void (await post("breakout", input))),
    moveTo: guarded2(async (userId: string, room: number) => void (await post("breakout-move", { user: userId, room }))),
    closeBreakouts: guarded2(async () => void (await post("breakout-close", {}))),
    broadcast: guarded2(async (text: string) => void (await post("broadcast", { text }))),
    ask: guarded2(async (text: string) => void (await post("question", { text }))),
    vote: guarded2(async (questionId: string, on: boolean) => {
      await post("question-vote", { question: questionId, on });
      set({ votes: on ? [...new Set([...view.votes, questionId])] : view.votes.filter((v) => v !== questionId) });
    }),
    answer: guarded2(async (questionId: string, on: boolean) => void (await post("question-answer", { question: questionId, on }))),
    removeQuestion: guarded2(async (questionId: string) => void (await post("question-remove", { question: questionId }))),
    setVisible: (userIds, large) => {
      watched = [userIds, large];
      transport?.setVisible?.(userIds, large);
    },
    dismissBroadcast: (id) => set({ broadcasts: view.broadcasts.filter((b) => b.id !== id) }),
    chooseDevice: (choice) => {
      if (ended || view.status !== "choose") return;
      how = choice;
      set({ status: "joining", error: null });
      void join();
    },
    toggleSound: () => set({ sound: !view.sound, promoted: false }),
    answerPromoted: (soundOn) => set({ promoted: false, ...(soundOn ? { sound: true } : {}) }),
    spotlight: guarded2(async (tile: string | null) => void (await post("spotlight", { tile }))),
    setAudioOnly: guarded2(async (on: boolean) => setAudioOnly(on)),
    dismissAudioOnly: () => set({ suggestAudioOnly: false }),
    talk: guarded2(async (down: boolean) => {
      if (!view.speaker) return;
      if (down) {
        if (tracks.audio || talkWanted || comes("mic")) return;
        talkWanted = true;
        set({ talking: true });
        if (await openMic(view.choice.audioinput)) await publishMedia();
        return;
      }
      if (!talkWanted) return;
      talkWanted = false;
      set({ talking: false });
      // Let go while the microphone was starting: it ends at once.
      const on = !!tracks.audio || view.mic;
      stopMic();
      if (on) await publishMedia();
    }),
    allowPointers: guarded2(async (on: boolean) => {
      set({ pointersAllowed: on && !!tracks.screen });
      await publishMedia();
    }),
    guest: base !== MEMBERS.base,
    client,
    request: <T>(path: string, body: Record<string, unknown>) => {
      if (ended || !callId) return Promise.reject(new Error("ended"));
      // Beside the signalling's queue: a caption's transcription takes seconds.
      return api<T>(`${base}/${path}`, { call: callId, client, ...extra, ...body });
    },
    onEvent(listener) {
      eventListeners.add(listener);
      return () => void eventListeners.delete(listener);
    },
    micTrack: () => (ended ? null : rawMic),
    async setSpeech(on) {
      if (speech === on) return;
      speech = on;
      if (streaming && !ended) await post("media", { media: media() });
    },
  };
  return session;
}
