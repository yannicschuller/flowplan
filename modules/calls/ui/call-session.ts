// One call of this tab (#952): the server's state and events
// (/api/calls/*), the local media and the transport (the WebRTC mesh now,
// LiveKit later – modules/calls/ui/transport.ts). The call screen reads the
// snapshot and calls the actions; it never touches the transport itself.
// Loaded with the first call (modules/calls/ui/call-store.ts).
//
// With the media server (#954) the join answers with a LiveKit token: the
// LiveKit transport (modules/calls/ui/livekit-transport.ts) is loaded then,
// and the larger features – recording with everyone's consent, breakout
// rooms, a webinar's Q&A, moderation – are actions here like the rest.
//
// Devices (modules/calls/store.ts "Devices"): when the person is in the call on
// another device already, the join asks ("choose") – add this device beside
// it, or move the call here. An added device starts muted, camera off and
// with the others' sound off (no echo when both are in the same room); the
// others know it by its own peer id, the call screen shows it under its
// person. When the main device leaves, an added one takes over ("promoted",
// promoteHere below).
import { z } from "zod";
import type { ChatLine, ReactionShown, PointerShown, SessionStatus, Broadcast, SessionView, Notice, CallSession } from "@/modules/document-model/call-session-types";
export type { ChatLine, ReactionShown, PointerShown, SessionStatus, Broadcast, SessionView, Notice, CallSession } from "@/modules/document-model/call-session-types";
import { callLoad, callMode, videoAllowed } from "@/modules/shared/limits";
import type { CallContext } from "@/modules/calls/rights";
import type { CallMedia, CallView, JoinDevice, Joined, MediaAccess, Participant } from "@/modules/calls/store";
import { mediaSchema } from "@/modules/calls/media-schema";
import { mediaNoticeCode, type MediaKind } from "@/modules/calls/media-errors";
import { desktopApp } from "@/modules/ui/native-app";
import { api, ApiError, friendlyError } from "@/modules/ui/ui/ui";
import { DEFAULT_BLUR, effectNotice, NO_EFFECT, type EffectNotice, type EffectPipeline, type VideoEffect } from "@/modules/calls/video-effects";
import { camera, fitCamera, listDevices, microphone, nativeBlur, readCallPrefs, readDeviceChoice, readOwnBackground, removeOwnBackground, saveOwnBackground, screen, writeCallPrefs, writeDeviceChoice, type DeviceChoice } from "./media";
import { releaseSegmenter, segmentationState, startEffects, type EffectRenderer } from "./effects";
import type { Denoised } from "./noise";
import { meshTransport } from "./mesh-transport";
import { stalledPeers, type StallWatch } from "@/modules/calls/stalled";
import type { CallTransport, LocalTracks, MeshSignal } from "./transport";
import { ADAPT_START, adapt, linkStats, qualityOf, type AdaptState, type LinkQuality, type StatsSample } from "@/modules/calls/quality";

// A microphone, camera or screen that would not start: its notice code
// (modules/calls/media-errors.ts) as the message, "" when the person cancelled.
class MediaFailure extends Error {}
async function acquire<R>(kind: MediaKind, start: () => Promise<R>): Promise<R> {
  try {
    return await start();
  } catch (e) {
    const app = desktopApp();
    throw new MediaFailure(mediaNoticeCode(kind, e, { desktop: !!app, desktopCalls: z.util.getParsedType(app?.callRing) === "function" }) ?? "");
  }
}

const callEvent = z.looseObject({ type: z.string() });
const peerMedia = mediaSchema.partial();
const stateView = z.object({
  id: z.string(),
  people: z.array(z.object({
    id: z.string(),
    speaker: z.boolean(),
    moderator: z.boolean().optional(),
    hand: z.number().nullish(),
    room: z.number().optional(),
    media: peerMedia,
    devices: z.array(z.object({ peer: z.string(), media: peerMedia, hand: z.number().nullish() })).optional(),
  })),
});
function isStateEvent(event: z.infer<typeof callEvent>): event is { type: "state"; call: CallView } {
  return event.type === "state" && stateView.safeParse(event.call).success;
}
const incomingSignal = z.looseObject({
  kind: z.enum(["offer", "answer", "ice", "bye"]),
  sdp: z.string().optional(),
  candidate: z.looseObject({
    candidate: z.string().optional(),
    sdpMid: z.string().nullish(),
    sdpMLineIndex: z.number().nullish(),
    usernameFragment: z.string().nullish(),
  }).nullish(),
});

const REACTION_MS = 4000;
const POINTER_MS = 2500;
// A stroke drawn on a shared screen stays a little longer, fading.
const MARK_MS = 4000;
const CHAT_KEEP = 200;
const rid = () => Math.random().toString(36).slice(2, 10);

// The screens shared in this tab's room – several at once (at most
// CALL_MAX_SCREENS, modules/shared/limits.ts): this tab's own first, then the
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

// Where the session talks to: the members' /api/calls, or a meeting's guest
// link (#953, /api/meet/guest/call) with the guest's credentials in every
// request (`extra`: in the bodies and the stream's address).
export type CallEndpoint = { base: string; extra: Record<string, string> };
const MEMBERS: CallEndpoint = { base: "/api/calls", extra: {} };

// `device`: "transfer" takes the call over from the person's other device
// at once ("Hierher zurückholen"); otherwise the members' join asks.
// `start`: what the device check before joining chose (modules/calls/ui/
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
  const client = crypto.randomUUID();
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
  };
  let notice: Notice | null = null;
  // Listeners of the events this module leaves to others (captions, requests).
  const eventListeners = new Set<Parameters<CallSession["onEvent"]>[0]>();
  // Peer id → the person (an added device speaks for its person).
  let owners = new Map<string, string>();
  let transport: CallTransport | null = null;
  let source: EventSource | null = null;
  let callId: string | null = null;
  let tracks: Required<LocalTracks> = { audio: null, camera: null, screen: null, screenAudio: null };
  // The camera and microphone as they come; what is sent may be drawn
  // (effects) or cleaned (RNNoise) from them.
  let rawCamera: MediaStreamTrack | null = null;
  let effects: EffectRenderer | null = null;
  let rawMic: MediaStreamTrack | null = null;
  let denoised: Denoised | null = null;
  // The effect's notice is said once per effect.
  let effectNoticed: EffectNotice = null;
  let ended = false;
  let speech = false;
  // The event stream stands: what this tab tells the call comes back to it.
  let streaming = false;
  const timers = new Set<number>();

  const notify = () => {
    const current = Array.from(listeners);
    for (const listener of current) listener();
  };
  const set = (change: Partial<SessionView>) => {
    view = { ...view, ...change };
    notify();
  };
  const fail = (cause: unknown) => {
    if (cause instanceof MediaFailure && !cause.message) return;
    notice = { text: cause instanceof Error && cause.message ? cause.message : friendlyError(cause), at: Date.now() };
    notify();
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

  // Outgoing messages one after another: an offer before its candidates.
  let queue: Promise<unknown> = Promise.resolve();
  const post = <T>(path: string, body: Parameters<CallSession["request"]>[1]) => {
    const dispatch = () => api<T>(`${base}/${path}`, { call: callId, client, ...extra, ...body });
    const next = queue.then(dispatch, dispatch);
    queue = next;
    return next;
  };
  // A transport closing for a new one (promotion): its goodbyes would go out
  // under this tab's new id and end the others' fresh connection to it.
  let hushed = false;
  const warnings = new Set<string>();
  const warnOnce = (message: string) => {
    if (warnings.has(message)) return;
    warnings.add(message);
    console.warn(message);
  };
  const send = (signal: MeshSignal) => {
    if (ended || !callId || hushed) return;
    post("signal", signal).catch((e) => {
      // A peer that left meanwhile is no error worth showing.
      if (e instanceof Error && /nicht mehr im Anruf|no longer in the call/i.test(e.message)) return;
      warnOnce("Call signalling failed");
    });
  };

  const media = (): CallMedia => ({
    mic: !!tracks.audio,
    cam: !!tracks.camera,
    screen: !!tracks.screen,
    blur: view.blur,
    ...(!!tracks.screen && !!tracks.screenAudio && { screenAudio: true }),
    ...(!!tracks.screen && view.pointersAllowed && { pointers: true }),
    ...(speech && { speech: true }),
    ...(!!transport && { camStream: transport.streamIds.camera, screenStream: transport.streamIds.screen }),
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
    if (callId && !ended) await post("media", { media: media() });
  };
  const stopEffects = () => {
    effects?.stop();
    effects = null;
  };
  const stopCamera = () => {
    stopEffects();
    rawCamera?.stop();
    rawCamera = null;
    tracks.camera = null;
  };
  const stopMic = () => {
    denoised?.stop();
    denoised = null;
    rawMic?.stop();
    rawMic = null;
    tracks.audio = null;
  };
  const stopScreen = () => {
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
      notify();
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
      if (ended || rawMic !== raw) {
        next.stop();
        return raw;
      }
      denoised = next;
      return next.track;
    } catch {
      warnOnce("Call noise suppression failed");
      notice = { text: "noise:failed", at: Date.now() };
      notify();
      return raw;
    }
  };
  const savePrefs = () => writeCallPrefs({ effect: view.effect, noise: view.noise, shareAudio: view.shareAudio });
  const applyEffect = async (effect: VideoEffect, reload = false) => {
    effectNoticed = null;
    set({ effect, blur: effect.kind !== "none", ...(effect.kind === "none" ? { effectNotice: null } : { lastEffect: effect }) });
    savePrefs();
    if (rawCamera) {
      if (reload && effects?.source === rawCamera) effects.setEffect(effect, true);
      tracks.camera = await cameraTrack(rawCamera);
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
    set({ status, error, remote: [], preview: null, screenPreview: null, mic: false, cam: false, screen: false, screenAudio: false, noiseActive: false, effectPipeline: null });
    onEnd();
  }
  function onPageHide() {
    if (!callId || ended) return;
    try {
      const queued = navigator.sendBeacon(`${base}/leave`, new Blob([JSON.stringify({ call: callId, client, ...extra })], { type: "application/json" }));
      if (!queued) warnOnce("Call leave beacon was not queued");
    } catch {
      warnOnce("Call leave beacon failed");
    }
  }

  // Into another room of the call (breakout rooms): a LiveKit token for
  // it, or – peer to peer – only the others of the room as peers.
  let moving: Promise<void> | null = null;
  async function moveRoom(room: number) {
    if (transport?.move && callId) {
      const access = await post<MediaAccess>("token", {});
      if (access.kind === "livekit") await transport.move(access);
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
    if (roomChanged && !moving)
      moving = moveRoom(room)
        .catch(fail)
        .finally(() => (moving = null));
    if (modeChanged) transport?.setMode(mode);
    // No longer allowed to speak, or the call grew to audio only.
    if (lost) {
      stopAll();
      await publishMedia().catch(() => warnOnce("Call media update failed after stopping capture"));
    } else if (!videoAllowed(mode) && (tracks.camera || tracks.screen)) {
      stopCamera();
      stopScreen();
      await publishMedia().catch(() => warnOnce("Call media update failed after stopping capture"));
    } else if (modeChanged && tracks.camera && rawCamera) await fitCamera(rawCamera, mode);
  }

  function onEvent(data: z.infer<typeof callEvent>) {
    for (const listener of Array.from(eventListeners))
      try {
        listener(data);
      } catch {
        warnOnce("Call event listener failed");
      }
    switch (data.type) {
      case "state":
        if (isStateEvent(data)) applyState(data.call).catch(fail);
        else warnOnce("Call event could not be processed");
        return;
      case "signal": {
        const from = String(data.from);
        const kind = String(data.kind);
        if (kind === "offer" || kind === "answer" || kind === "ice" || kind === "bye") {
          const signal = incomingSignal.parse(data);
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
          const screen = z.string().safeParse(data.screen);
          addPointer({ from, name, x: Number(data.x), y: Number(data.y), at: Date.now(), mark: !!data.mark, ...(screen.success && { screen: screen.data }) });
        }
        return;
      }
      case "replaced":
        finish("replaced");
        return;
      // The person's main device left or dropped out: this one takes over.
      case "promoted":
        if (view.added && !promoting)
          promoting = promoteHere()
            .catch(fail)
            .finally(() => (promoting = null));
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
        if (tracks.audio) {
          stopMic();
          publishMedia().catch(fail);
        }
        notice = { text: `mute:${String(data.by || "")}`, at: Date.now() };
        notify();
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
          notify();
        }
        return;
    }
  }

  // The transport for this tab's peer id: LiveKit with the join's (or a
  // fresh) token, or the mesh.
  let iceServers: RTCIceServer[] = [];
  // A connection that fails is reported once per person: without TURN,
  // the administrators get a recommendation to set one up
  // (modules/calls/failures.ts). The person sees the hint in the call.
  const reported = new Set<string>();
  function reportFailure(peer: string) {
    if (reported.has(peer)) return;
    reported.add(peer);
    post("failed", { peer }).catch(() => warnOnce("Call connection failure report failed"));
  }
  async function connect(access: MediaAccess | undefined, peer: string): Promise<CallTransport> {
    let next: CallTransport;
    if (access?.kind === "livekit") {
      // Loaded only for a call through the media server.
      const { livekitTransport } = await import("./livekit-transport");
      next = await livekitTransport({
        selfId: peer,
        url: access.url,
        token: access.token,
        onServerVersion: (version) => {
          post("server-info", { version }).catch(() => warnOnce("Call server version report failed"));
        },
      });
    } else next = meshTransport({ selfId: peer, iceServers, send });
    next.onChange(() => {
      if (transport !== next) return;
      const remote = next.remote();
      for (const r of remote) if (r.state === "failed") reportFailure(r.userId);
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
    for (const id of stalled) reportFailure(id);
    if (stalled.join() !== view.stalled.join()) set({ stalled });
  }

  // This added device became the main one (modules/calls/store.ts "Promotion"):
  // it takes the account's id and connects again under it – the mesh anew,
  // LiveKit with a fresh token for the main identity. What it sends goes on
  // (the same tracks); microphone and sound stay as they were, the screen
  // asks. Signals that arrive meanwhile wait for the new transport.
  let promoting: Promise<void> | null = null;
  let waiting: { from: string; data: { kind: string; sdp?: string; candidate?: RTCIceCandidateInit | null } }[] | null = null;
  async function promoteHere() {
    const old = transport;
    if (ended || !callId || !old) return;
    const buffer: NonNullable<typeof waiting> = [];
    waiting = buffer;
    transport = null;
    set({ peer: self.id, added: false, handedOver: true, promoted: !view.sound || (view.speaker && !view.mic) });
    hushed = true;
    try {
      old.close();
    } finally {
      hushed = false;
    }
    try {
      const access: MediaAccess = old.kind === "livekit" ? await post<MediaAccess>("token", {}) : { kind: "mesh" };
      if (ended) return;
      const next = await connect(access, self.id);
      if (ended) return next.close();
      transport = next;
      next.setMode(view.mode);
      if (view.call) await applyState(view.call);
      for (const s of buffer.splice(0)) next.receive(s.from, s.data);
      // The new transport's stream ids go out with the media state.
      await publishMedia();
    } finally {
      waiting = null;
    }
  }

  // The connections' quality, every few seconds (modules/calls/quality.ts):
  // shown per person; on a bad network of this browser its video goes
  // smaller first, then "Nur Ton" is suggested.
  let statsTimer = 0;
  let samples = new Map<string, StatsSample>();
  let adaptState: AdaptState = ADAPT_START;
  // Once per call: whether this browser's connection runs over a TURN relay
  // (a boolean, no address – the administrators' statistics, modules/admin/comms-stats.ts).
  let iceReported = false;
  const STATS_MS = 2000;
  async function measure() {
    const current = transport;
    if (ended || !current?.stats || view.status !== "joined" || document.visibilityState === "hidden") return;
    const stats = await current.stats();
    if (!stats || ended || transport !== current) return;
    const quality: Record<string, LinkQuality> = {};
    const next = new Map<string, StatsSample>();
    for (const [peer, sample] of Object.entries(stats.peers)) {
      quality[peer] = qualityOf(sample.packetsReceived || sample.rtt != null ? linkStats(samples.get(peer), sample) : null, sample);
      next.set(peer, sample);
    }
    const own = stats.own ? qualityOf(linkStats(null, stats.own), stats.own) : "unknown";
    samples = next;
    if (!iceReported && (stats.relay === true || stats.relay === false) && base === MEMBERS.base) {
      iceReported = true;
      post("ice", { relay: stats.relay, transport: current.kind }).catch(() => warnOnce("Call relay report failed"));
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

  function refreshDevices() {
    listDevices()
      .then((devices) => {
        if (!ended) set({ devices });
      })
      .catch(() => warnOnce("Call device list unavailable"));
  }

  async function join(consent = false) {
    let joined: Joined;
    try {
      joined = await api<Joined>(`${base}/join`, { kind: context.kind, id: context.id, client, ...extra, ...(consent && { consent: true }), ...(!!how && { device: how }) });
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      // A recording runs: the person decides first (the call screen asks).
      if (e.status === 428 && !consent) return set({ status: "consent", error: e.message });
      // In the call on another device already: add this one, or move here.
      if (e.status === 409 && e.data?.code === "already_in_call") {
        const options = (Array.isArray(e.data.options) ? e.data.options : []).filter((o): o is "add" | "transfer" => o === "add" || o === "transfer");
        return set({ status: "choose", error: e.message, deviceChoice: { devices: Number(e.data.devices) || 2, options: options.length ? options : ["transfer"] } });
      }
      throw e;
    }
    if (ended) return;
    callId = joined.call.id;
    // The id the others know this tab by (older servers: the account's).
    const peer = joined.me?.device ?? self.id;
    const added = !!joined.me?.added;
    set({ peer, added, sound: !added, deviceChoice: null });
    iceServers = joined.ice.iceServers;
    // A meeting's guest link (#953) answers without `media` when it has none of its own.
    const connected = await connect(joined.media, peer);
    if (ended) return connected.close();
    transport = connected;
    set({ status: "joined", error: null, right: joined.right, speaker: joined.me.speaker, moderator: !!joined.me.moderator, turn: joined.ice.turn, googleStun: joined.media?.kind !== "livekit" && !!joined.ice.googleStun });
    // The stream first, then the connections: an offer the others send
    // to this tab must find it listening (else it is lost and both sides
    // wait for each other).
    const s = new EventSource(`${base}/stream?call=${encodeURIComponent(callId)}&client=${encodeURIComponent(client)}${extraQuery}`);
    source = s;
    let ready: () => void = () => {};
    const listening = new Promise<void>((resolve) => (ready = resolve));
    let fresher = false;
    s.onmessage = (e) => {
      try {
        const data = callEvent.parse(JSON.parse(e.data));
        if (data.type === "ready") return ready();
        if (data.type === "state") fresher = true;
        onEvent(data);
      } catch {
        warnOnce("Call event could not be processed");
      }
    };
    await Promise.race([listening, new Promise((resolve) => window.setTimeout(resolve, 10_000))]);
    if (ended) return;
    // A state that came over the stream meanwhile is newer than the join's.
    if (!fresher) await applyState(joined.call);
    streaming = true;
    // Known before the stream stood: told now, or the state it brings
    // about (captions become possible) would never reach this tab.
    if (speech) await post("media", { media: media() }).catch(() => warnOnce("Call media state could not be sent"));
    if (ended) return;
    // Closed for good (not in the call any more): the call is over here.
    s.onerror = () => {
      if (s.readyState === EventSource.CLOSED && !ended) finish("ended");
    };
    window.addEventListener("pagehide", onPageHide);
    if (!statsTimer)
      statsTimer = window.setInterval(() => {
        checkStalled();
        measure().catch(() => warnOnce("Call quality measurement failed"));
      }, STATS_MS);
    refreshDevices();
    readOwnBackground()
      .then((own) => {
        if (!ended) set({ ownBackground: !!own });
      })
      .catch(() => warnOnce("Call background unavailable"));
    // The device check's choice: once, after the first join (an added
    // device stays muted, a listener has no microphone).
    const wanted = start;
    start = undefined;
    if (wanted && !added && session) {
      if (wanted.mic && view.speaker) await session.toggleMic();
      if (wanted.cam && view.speaker && videoAllowed(view.mode)) await session.toggleCam();
    }
  }
  const joinFailed = (cause: unknown) => finish("error", cause instanceof Error ? cause.message : friendlyError(cause));
  // Set before the join answers (it is asynchronous).
  let session: CallSession | null = null;
  // Push to talk: Space is held (the microphone goes off when let go).
  let talkWanted = false;
  // "Nur Ton": no video sent (camera and screen stop) or received.
  async function setAudioOnly(on: boolean) {
    if (view.audioOnly === on) return;
    set({ audioOnly: on, suggestAudioOnly: false });
    transport?.setReceiveVideo?.(!on);
    if (on && (tracks.camera || tracks.screen)) {
      stopCamera();
      stopScreen();
      await publishMedia();
    }
  }
  join().catch(joinFailed);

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
    <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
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
      return () => {
        listeners.delete(listener);
      };
    },
    async leave() {
      const id = callId;
      finish("ended");
      if (id) await api(`${base}/leave`, { call: id, client, ...extra }).catch(() => warnOnce("Call leave request failed"));
    },
    toggleMic: guarded(async () => {
      if (tracks.audio) stopMic();
      else {
        const raw = await acquire("microphone", () => microphone(view.choice.audioinput));
        rawMic = raw;
        tracks.audio = await micTrack(raw);
      }
      await publishMedia();
      refreshDevices();
    }),
    toggleCam: guarded(async () => {
      if (tracks.camera) stopCamera();
      else {
        // "Nur Ton" ends with the camera switched on.
        if (view.audioOnly) await setAudioOnly(false);
        rawCamera = await acquire("camera", () => camera(view.mode, view.choice.videoinput));
        tracks.camera = await cameraTrack(rawCamera);
      }
      await publishMedia();
      refreshDevices();
    }),
    toggleScreen: guarded(async () => {
      if (tracks.screen) stopScreen();
      else {
        if (view.audioOnly) await setAudioOnly(false);
        const captured = await acquire("screen", () => screen(view.mode, view.shareAudio));
        const track = captured.video;
        // Ended from the browser's own bar.
        track.addEventListener("ended", () => {
          if (tracks.screen !== track) return;
          stopScreen();
          publishMedia().catch(fail);
        });
        // The sound alone ended (the tab closed its audio): the picture goes on.
        captured.audio?.addEventListener("ended", () => {
          if (tracks.screenAudio !== captured.audio) return;
          tracks.screenAudio = null;
          publishMedia().catch(fail);
        });
        tracks.screen = track;
        tracks.screenAudio = captured.audio;
        try {
          await publishMedia();
        } catch (e) {
          // Refused (three share already, or the call became audio only): it stops here too.
          stopScreen();
          await publishMedia().catch(() => warnOnce("Call media update failed after stopping capture"));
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
      } catch {
        warnOnce("Call background update failed");
        notice = { text: "effect:picture", at: Date.now() };
        notify();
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
      if (rawMic) {
        tracks.audio = await micTrack(rawMic);
        await publishMedia();
      }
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
        post("signal", { kind: "pointer", screen: screenOf, x, y, mark }).catch(() => warnOnce("Call pointer delivery failed"));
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
        // A running microphone or camera switches at once.
        if (kind === "audioinput" && tracks.audio) {
          const next = await acquire("microphone", () => microphone(choice.audioinput));
          stopMic();
          rawMic = next;
          tracks.audio = await micTrack(next);
          await publishMedia();
        } else if (kind === "videoinput" && rawCamera) {
          const raw = await acquire("camera", () => camera(view.mode, choice.videoinput));
          stopCamera();
          rawCamera = raw;
          tracks.camera = await cameraTrack(raw);
          await publishMedia();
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
      join(true).catch(joinFailed);
    },
    record: guarded2((kind: "av" | "audio", transcript: boolean) => post("record", { kind, transcript })),
    consent: guarded2(async (agree: boolean) => {
      const r = view.call?.recording;
      if (r) await post("consent", { recording: r.id, agree });
    }),
    stopRecording: guarded2(() => post("record-stop", {})),
    muteAll: guarded2(() => post("mute-all", {})),
    lowerHands: guarded2(() => post("lower-hands", {})),
    remove: guarded2((userId: string) => post("remove", { user: userId })),
    setWebinar: guarded2((on: boolean) => post("webinar", { on })),
    openBreakouts: guarded2((input: Parameters<CallSession["openBreakouts"]>[0]) => post("breakout", input)),
    moveTo: guarded2((userId: string, room: number) => post("breakout-move", { user: userId, room })),
    closeBreakouts: guarded2(() => post("breakout-close", {})),
    broadcast: guarded2((text: string) => post("broadcast", { text })),
    ask: guarded2((text: string) => post("question", { text })),
    vote: guarded2(async (questionId: string, on: boolean) => {
      await post("question-vote", { question: questionId, on });
      set({ votes: on ? [...new Set([...view.votes, questionId])] : view.votes.filter((v) => v !== questionId) });
    }),
    answer: guarded2((questionId: string, on: boolean) => post("question-answer", { question: questionId, on })),
    removeQuestion: guarded2((questionId: string) => post("question-remove", { question: questionId })),
    setVisible: (userIds, large) => transport?.setVisible?.(userIds, large),
    dismissBroadcast: (id) => set({ broadcasts: view.broadcasts.filter((b) => b.id !== id) }),
    chooseDevice: (choice) => {
      if (ended || view.status !== "choose") return;
      how = choice;
      set({ status: "joining", error: null });
      join().catch(joinFailed);
    },
    toggleSound: () => set({ sound: !view.sound, promoted: false }),
    answerPromoted: (soundOn) => set({ promoted: false, ...(soundOn && { sound: true }) }),
    spotlight: guarded2((tile: string | null) => post("spotlight", { tile })),
    setAudioOnly: guarded2(async (on: boolean) => setAudioOnly(on)),
    dismissAudioOnly: () => set({ suggestAudioOnly: false }),
    talk: guarded2(async (down: boolean) => {
      if (!view.speaker) return;
      if (down) {
        if (tracks.audio || talkWanted) return;
        talkWanted = true;
        set({ talking: true });
        const raw = await acquire("microphone", () => microphone(view.choice.audioinput));
        // Let go while the microphone was starting: it ends at once.
        if (!talkWanted || ended || tracks.audio) {
          raw.stop();
          return;
        }
        rawMic = raw;
        tracks.audio = await micTrack(raw);
        await publishMedia();
        return;
      }
      if (!talkWanted) return;
      talkWanted = false;
      set({ talking: false });
      if (tracks.audio) {
        stopMic();
        await publishMedia();
      }
    }),
    allowPointers: guarded2(async (on: boolean) => {
      set({ pointersAllowed: on && !!tracks.screen });
      await publishMedia();
    }),
    guest: base !== MEMBERS.base,
    client,
    request: <T>(path: string, body: Parameters<CallSession["request"]>[1]) => {
      if (ended || !callId) return Promise.reject(new Error("ended"));
      // Beside the signalling's queue: a caption's transcription takes seconds.
      return api<T>(`${base}/${path}`, { call: callId, client, ...extra, ...body });
    },
    onEvent(listener) {
      eventListeners.add(listener);
      return () => {
        eventListeners.delete(listener);
      };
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
