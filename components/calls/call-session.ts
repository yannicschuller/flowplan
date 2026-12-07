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
import { callLoad, callMode, videoAllowed, type CallMode } from "@/lib/calls/limits";
import type { CallContext, CallRight } from "@/lib/calls/rights";
import type { CallMedia, CallView, JoinDevice, Joined, MediaAccess, Participant } from "@/lib/calls/store";
import { mediaNoticeCode, type MediaKind } from "@/lib/calls/media-errors";
import { desktopApp } from "@/lib/native-app";
import { api } from "../ui";
import { canvasBlur, camera, fitCamera, listDevices, microphone, nativeBlur, readDeviceChoice, screen, writeDeviceChoice, type Blurred, type Device, type DeviceChoice } from "./media";
import { meshTransport } from "./mesh-transport";
import type { CallTransport, MeshSignal, RemoteMedia } from "./transport";

export type ChatLine = { id: string; from: string; name: string; text: string; at: number; mine: boolean };
export type ReactionShown = { id: string; from: string; name: string; emoji: string; at: number };
export type PointerShown = { from: string; name: string; x: number; y: number; at: number; mark: boolean };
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
  blur: boolean;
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
const POINTER_MS = 2500;
const CHAT_KEEP = 200;
const rid = () => Math.random().toString(36).slice(2, 10);

export type CallSession = {
  snapshot: () => SessionView;
  subscribe: (listener: () => void) => () => void;
  leave: () => Promise<void>;
  toggleMic: () => Promise<void>;
  toggleCam: () => Promise<void>;
  toggleScreen: () => Promise<void>;
  toggleBlur: () => Promise<void>;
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
};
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
  const client = crypto.randomUUID();
  const listeners = new Set<() => void>();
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
    blur: false,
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
  };
  let notice: Notice | null = null;
  // Peer id → the person (an added device speaks for its person).
  let owners = new Map<string, string>();
  let transport: CallTransport | null = null;
  let source: EventSource | null = null;
  let callId: string | null = null;
  let tracks: { audio: MediaStreamTrack | null; camera: MediaStreamTrack | null; screen: MediaStreamTrack | null } = { audio: null, camera: null, screen: null };
  let rawCamera: MediaStreamTrack | null = null;
  let blurred: Blurred | null = null;
  let ended = false;
  const timers = new Set<number>();

  const set = (change: Partial<SessionView>) => {
    view = { ...view, ...change };
    for (const listener of [...listeners]) listener();
  };
  const fail = (error: unknown) => {
    if (error instanceof MediaFailure && !error.message) return;
    notice = { text: (error as Error)?.message || String(error), at: Date.now() };
    for (const listener of [...listeners]) listener();
  };
  // Pointers on a shared screen: a person's latest point, and the dots of
  // their marks (a stroke) – all fading after POINTER_MS.
  const addPointer = (p: PointerShown) => {
    const now = Date.now();
    set({ pointers: [...view.pointers.filter((q) => q.at > now - POINTER_MS && (p.mark || q.mark || q.from !== p.from)), p].slice(-200) });
    later(() => set({ pointers: view.pointers.filter((q) => q.at > Date.now() - POINTER_MS) }), POINTER_MS + 50);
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
    ...(transport ? { camStream: transport.streamIds.camera, screenStream: transport.streamIds.screen } : {}),
  });
  const publishMedia = async () => {
    set({ mic: !!tracks.audio, cam: !!tracks.camera, screen: !!tracks.screen, preview: tracks.camera ? new MediaStream([tracks.camera]) : null, screenPreview: tracks.screen ? new MediaStream([tracks.screen]) : null });
    await transport?.setLocal(tracks);
    if (callId && !ended) await post("media", { media: media() });
  };
  const stopCamera = () => {
    blurred?.stop();
    blurred = null;
    rawCamera?.stop();
    rawCamera = null;
    tracks.camera = null;
  };
  const stopAll = () => {
    tracks.audio?.stop();
    tracks.screen?.stop();
    stopCamera();
    tracks = { audio: null, camera: null, screen: null };
  };
  // The camera track sent: the raw one, or blurred.
  const cameraTrack = async (raw: MediaStreamTrack) => {
    blurred?.stop();
    blurred = null;
    if (!view.blur) {
      await nativeBlur(raw, false);
      return raw;
    }
    if (await nativeBlur(raw, true)) return raw;
    blurred = canvasBlur(raw);
    return blurred?.track ?? raw;
  };

  function finish(status: SessionStatus, error: string | null = null) {
    if (ended) return;
    ended = true;
    source?.close();
    source = null;
    transport?.close();
    stopAll();
    for (const timer of timers) window.clearTimeout(timer);
    window.removeEventListener("pagehide", onPageHide);
    set({ status, error, remote: [], preview: null, screenPreview: null, mic: false, cam: false, screen: false });
    onEnd();
  }
  function onPageHide() {
    if (!callId || ended) return;
    try {
      navigator.sendBeacon(`${base}/leave`, new Blob([JSON.stringify({ call: callId, client, ...extra })], { type: "application/json" }));
    } catch {}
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
      await publishMedia().catch(() => {});
    } else if (!videoAllowed(mode) && (tracks.camera || tracks.screen)) {
      stopCamera();
      tracks.screen?.stop();
      tracks.screen = null;
      await publishMedia().catch(() => {});
    } else if (modeChanged && tracks.camera && rawCamera) await fitCamera(rawCamera, mode);
  }

  function onEvent(data: Record<string, unknown>) {
    switch (data.type) {
      case "state":
        void applyState(data.call as CallView);
        return;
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
          addPointer({ from, name, x: Number(data.x), y: Number(data.y), at: Date.now(), mark: !!data.mark });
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
          tracks.audio.stop();
          tracks.audio = null;
          void publishMedia().catch(fail);
        }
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
  async function connect(access: MediaAccess | undefined, peer: string): Promise<CallTransport> {
    let next: CallTransport;
    if (access?.kind === "livekit") {
      // Loaded only for a call through the media server.
      const { livekitTransport } = await import("./livekit-transport");
      next = await livekitTransport({
        selfId: peer,
        url: access.url,
        token: access.token,
        onServerVersion: (version) => void post("server-info", { version }).catch(() => {}),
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
      // Who speaks, as people (an added device's microphone is its person's voice).
      set({ remote, speaking: [...new Set((next.speaking?.() ?? []).map((id) => owners.get(id) ?? id))] });
    });
    return next;
  }

  // This added device became the main one (lib/calls/store.ts "Promotion"):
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

  async function join(consent = false) {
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
      if (ended) return;
      callId = joined.call.id;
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
      const s = new EventSource(`${base}/stream?call=${encodeURIComponent(callId)}&client=${encodeURIComponent(client)}${extraQuery}`);
      source = s;
      let ready: () => void = () => {};
      const listening = new Promise<void>((resolve) => (ready = resolve));
      let fresher = false;
      s.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data) as Record<string, unknown>;
          if (data.type === "ready") return ready();
          if (data.type === "state") fresher = true;
          onEvent(data);
        } catch {}
      };
      await Promise.race([listening, new Promise((resolve) => window.setTimeout(resolve, 10_000))]);
      if (ended) return;
      // A state that came over the stream meanwhile is newer than the join's.
      if (!fresher) await applyState(joined.call);
      // Closed for good (not in the call any more): the call is over here.
      s.onerror = () => {
        if (s.readyState === EventSource.CLOSED && !ended) finish("ended");
      };
      window.addEventListener("pagehide", onPageHide);
      void listDevices().then((devices) => set({ devices }));
      // The device check's choice: once, after the first join (an added
      // device stays muted, a listener has no microphone).
      const wanted = start;
      start = undefined;
      if (wanted && !added && session) {
        if (wanted.mic && view.speaker) await session.toggleMic();
        if (wanted.cam && view.speaker && videoAllowed(view.mode)) await session.toggleCam();
      }
    } catch (e) {
      finish("error", (e as Error).message);
    }
  }
  // Set before the join answers (it is asynchronous).
  let session: CallSession | null = null;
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
      if (id) await api(`${base}/leave`, { call: id, client, ...extra }).catch(() => {});
    },
    toggleMic: guarded(async () => {
      if (tracks.audio) {
        tracks.audio.stop();
        tracks.audio = null;
      } else tracks.audio = await acquire("microphone", () => microphone(view.choice.audioinput));
      await publishMedia();
      void listDevices().then((devices) => set({ devices }));
    }),
    toggleCam: guarded(async () => {
      if (tracks.camera) stopCamera();
      else {
        rawCamera = await acquire("camera", () => camera(view.mode, view.choice.videoinput));
        tracks.camera = await cameraTrack(rawCamera);
      }
      await publishMedia();
      void listDevices().then((devices) => set({ devices }));
    }),
    toggleScreen: guarded(async () => {
      if (tracks.screen) {
        tracks.screen.stop();
        tracks.screen = null;
      } else {
        const track = await acquire("screen", () => screen(view.mode));
        // Ended from the browser's own bar.
        track.addEventListener("ended", () => {
          if (tracks.screen !== track) return;
          tracks.screen = null;
          void publishMedia().catch(fail);
        });
        tracks.screen = track;
      }
      await publishMedia();
    }),
    toggleBlur: guarded(async () => {
      set({ blur: !view.blur });
      if (rawCamera) {
        const next = await cameraTrack(rawCamera);
        if (tracks.camera !== next) {
          tracks.camera = next;
        }
      }
      await publishMedia();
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
        addPointer({ from: view.peer, name: self.name, x, y, at: now, mark });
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
        // A running microphone or camera switches at once.
        if (kind === "audioinput" && tracks.audio) {
          const next = await acquire("microphone", () => microphone(choice.audioinput));
          tracks.audio.stop();
          tracks.audio = next;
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
    setVisible: (userIds, large) => transport?.setVisible?.(userIds, large),
    dismissBroadcast: (id) => set({ broadcasts: view.broadcasts.filter((b) => b.id !== id) }),
    chooseDevice: (choice) => {
      if (ended || view.status !== "choose") return;
      how = choice;
      set({ status: "joining", error: null });
      void join();
    },
    toggleSound: () => set({ sound: !view.sound, promoted: false }),
    answerPromoted: (soundOn) => set({ promoted: false, ...(soundOn ? { sound: true } : {}) }),
  };
  return session;
}
