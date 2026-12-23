import { z } from "zod";

// The workspace's live signal in the browser (#383, modules/workspaces/workspace-live.ts):
// the server says when the tree, the notifications or a page changed, and
// the tab fetches just that instead of everything every 10 s.
//
// One stream per browser, person and workspace: every tab would otherwise
// hold one more connection, and browsers allow only six per server over
// HTTP/1.1 (the editor and boards hold theirs too). The tab holding the Web
// Lock of the workspace opens the stream and passes every message on over a
// BroadcastChannel; the others listen there. When that tab closes, the lock
// goes to the next one, which opens the stream anew. Without Web Locks or
// BroadcastChannel each tab has its own.
//
// `state(live)` says whether signals arrive: while they do, the timed
// refresh is only a safety net; while not (no connection, signed out,
// revoked), the tab refreshes as before.
//
// The same lock and channel carry two more things (#515):
// - the instance's notices ("maintenance": a maintenance announced, a move)
//   for the banners (modules/admin/ui/instance-notices.ts, onInstanceNotices);
// - the activity ping (modules/auth/ui/activity-ping.tsx, joinActivity): the tab
//   holding the stream sends it for the browser, the others tell it over the
//   channel when they were last used.
// "chat" (#951): conversations with new or changed messages (`chats`, only
// those this person may read) – the chat asks for what is new.
export type LivePart = "tree" | "notifications" | "profile" | "pages" | "chat" | "maintenance" | "calls";
// "ring" (#952): someone asks this person to join a call.
export type LiveRing = { type: "ring"; call: string; context: string; by: string; at: number };
// "ring-stop": the person joined that call on one of their devices.
export type LiveRingStop = { type: "ring-stop"; call: string };
// "typing" (#951, modules/chat/chat-typing.ts): someone writes in a conversation (or
// its thread), or stopped.
export type LiveTyping = { type: "typing"; chat: string; thread: string | null; user: string; stop?: boolean };
// "flowlet" (#1318, modules/flowlets/flowlet-live.ts): a message for the frames of one
// block; `data` is the Flowlet's own and never read here.
export type LiveFlowlet = { type: "flowlet"; room: string; from: string; data: unknown };
export type LiveEvent = { type: "ready" } | { type: "changed"; parts: LivePart[]; pages?: string[]; chats?: string[]; calls?: string[] } | LiveRing | LiveRingStop | LiveTyping | LiveFlowlet;
export type LiveHandlers = { message: (event: LiveEvent) => void; state: (live: boolean) => void };
const PARTS = z.enum(["tree", "notifications", "profile", "pages", "chat", "maintenance", "calls"] satisfies LivePart[]);
const text = z.string();
const ring = z.object({ call: text, context: text, by: text });
const flowlet = z.object({ room: text, from: text });
const typing = z.object({ chat: text, thread: text.nullable().catch(null), user: text });

// One tab's last use, as the leading tab hears it (`tab`: a random id per tab).
export type UseReport = { tab: string; at: number; visible: boolean };
// What the activity ping says over the channel: a tab was used, a tab
// closed, the new leading tab asks for the last uses, the leading tab sent
// the ping.
export type ActivityRelay = { kind: "used"; report: UseReport } | { kind: "gone"; tab: string } | { kind: "uses" } | { kind: "pinged" };
type Relay = { kind: "event"; event: LiveEvent } | { kind: "state"; live: boolean } | { kind: "ask" } | ActivityRelay;
type SourceLike = {
  onmessage: ((e: { data: string }) => void) | null;
  onerror: (() => void) | null;
  readyState: number;
  close(): void;
};
export type LiveEnv<Timer = unknown> = {
  source: (url: string) => SourceLike;
  locks?: { request(name: string, options: { signal: AbortSignal }, fn: () => Promise<void>): ReturnType<LockManager["request"]> } | null;
  channel?: ((name: string) => { postMessage(m: Relay): void; onmessage: ((e: { data: Relay }) => void) | null; close(): void }) | null;
  setTimeout: (fn: () => void, ms: number) => Timer;
  clearTimeout: (t: Timer) => void;
  // The tab (tests run several in one process; a browser tab has one).
  scope?: object;
};
// A closed stream (an error answer, revoked) is tried again after this,
// doubling with every failure in a row up to MAX_RETRY_MS: a tab whose
// session ended (signed out on another device, expired) must not knock at
// /api/live every 30 s, which also looked like probing to the security
// monitor (60 × 401 in 10 minutes). A "ready" starts over.
export const RETRY_MS = 30_000;
export const MAX_RETRY_MS = 10 * 60_000;
export const retryDelay = (failures: number) => Math.min(RETRY_MS * 2 ** Math.max(0, failures - 1), MAX_RETRY_MS);
const CLOSED = 2;

function browserEnv(): LiveEnv<number> {
  return {
    source: (url) => {
      const source = new EventSource(url);
      const stream: SourceLike = {
        onmessage: null,
        onerror: null,
        get readyState() { return source.readyState; },
        close: () => source.close(),
      };
      source.onmessage = (event) => stream.onmessage?.(event);
      source.onerror = () => stream.onerror?.();
      return stream;
    },
    locks: globalThis.navigator?.locks ?? null,
    channel: globalThis.BroadcastChannel === undefined ? null : (name) => {
      const channel = new BroadcastChannel(name);
      const relay: ReturnType<NonNullable<LiveEnv["channel"]>> = {
        onmessage: null,
        postMessage: (message) => channel.postMessage(message),
        close: () => channel.close(),
      };
      channel.onmessage = (event) => relay.onmessage?.(event);
      return relay;
    },
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (t) => window.clearTimeout(t),
  };
}

// The stream itself: parsed messages, the live state, reopened after
// RETRY_MS when the browser gave up on it.
export function openLiveSource<Timer>(workspaceId: string, handlers: LiveHandlers, env: LiveEnv<Timer>): () => void {
  let source: SourceLike | null = null,
    retry: Timer | null = null,
    stopped = false,
    live = false,
    failures = 0;
  const setLive = (value: boolean) => {
    if (value === live) return;
    live = value;
    handlers.state(value);
  };
  const again = () => {
    source?.close();
    source = null;
    setLive(false);
    if (!stopped && retry === null) {
      failures++;
      retry = env.setTimeout(() => {
        retry = null;
        open();
      }, retryDelay(failures));
    }
  };
  const open = () => {
    if (stopped) return;
    const s = env.source(`/api/live?workspace=${encodeURIComponent(workspaceId)}`);
    source = s;
    s.onmessage = (e) => {
      let event: { type?: string; parts?: unknown; pages?: unknown; chats?: unknown; calls?: unknown; call?: unknown; context?: unknown; by?: unknown; at?: unknown; room?: unknown; from?: unknown; data?: unknown; chat?: unknown; thread?: unknown; user?: unknown; stop?: unknown };
      try {
        event = JSON.parse(e.data);
      } catch {
        return;
      }
      if (event.type === "revoked") return again();
      if (event.type === "ready") {
        failures = 0;
        setLive(true);
        handlers.message({ type: "ready" });
        return;
      }
      if (event.type === "changed" && Array.isArray(event.parts))
        handlers.message({
          type: "changed",
          parts: event.parts.filter((p): p is LivePart => PARTS.safeParse(p).success),
          ...(Array.isArray(event.pages) && { pages: event.pages.filter((id): id is string => text.safeParse(id).success) }),
          ...(Array.isArray(event.calls) && { calls: event.calls.filter((id): id is string => text.safeParse(id).success) }),
          ...(Array.isArray(event.chats) && { chats: event.chats.filter((id): id is string => text.safeParse(id).success) }),
        });
      if (event.type === "ring") {
        const info = ring.safeParse(event);
        if (info.success) handlers.message({ type: "ring", ...info.data, at: Number(event.at) || Date.now() });
      }
      if (event.type === "ring-stop") {
        const call = text.safeParse(event.call);
        if (call.success) handlers.message({ type: "ring-stop", call: call.data });
      }
      if (event.type === "flowlet") {
        const info = flowlet.safeParse(event);
        if (info.success) handlers.message({ type: "flowlet", ...info.data, data: event.data ?? null });
      }
      if (event.type === "typing") {
        const info = typing.safeParse(event);
        if (info.success) handlers.message({ type: "typing", ...info.data, ...(event.stop === true && { stop: true }) });
      }
    };
    // Reconnecting (the browser does that itself) or given up (CLOSED: an
    // error answer such as 401) – either way no signals for now.
    s.onerror = () => {
      if (s !== source) return;
      if (s.readyState === CLOSED) again();
      else setLive(false);
    };
  };
  open();
  return () => {
    stopped = true;
    if (retry !== null) env.clearTimeout(retry);
    source?.close();
    source = null;
  };
}

/* ---------- The instance's notices (#515) ---------- */

// What the banners hear: the notices changed, the stream (re)connected
// ("ready": something may have been missed) or whether signals arrive at
// all (while not, the banners poll slowly).
export type NoticeSignal = { type: "changed" } | { type: "ready" } | { type: "state"; live: boolean };
const notices = { listeners: new Set<(signal: NoticeSignal) => void>(), live: new Set<symbol>() };
export function onInstanceNotices(listener: (signal: NoticeSignal) => void): () => void {
  notices.listeners.add(listener);
  return () => notices.listeners.delete(listener);
}
// Whether a stream of this tab gets signals (then the banners need not poll).
export const noticesLive = () => notices.live.size > 0;
const tellNotices = (signal: NoticeSignal) => {
  const listeners = [...notices.listeners];
  for (const listener of listeners) listener(signal);
};
function noticeLive(follower: symbol, live: boolean) {
  const before = noticesLive();
  if (live) notices.live.add(follower);
  else notices.live.delete(follower);
  if (noticesLive() !== before) tellNotices({ type: "state", live: noticesLive() });
}
// The handlers, also passing on what the banners need.
function withNotices(follower: symbol, handlers: LiveHandlers): LiveHandlers {
  return {
    message: (event) => {
      handlers.message(event);
      if (event.type === "ready") tellNotices({ type: "ready" });
      else if (event.type === "changed" && event.parts.includes("maintenance")) tellNotices({ type: "changed" });
    },
    state: (live) => {
      handlers.state(live);
      noticeLive(follower, live);
    },
  };
}

/* ---------- The activity ping's share (#515) ---------- */

// "lead": this tab holds the stream and sends the ping for the browser;
// "follow": another tab does, this one reports its use; "alone": no Web
// Locks or BroadcastChannel – every tab pings for itself, as before.
export type ActivityRole = "lead" | "follow" | "alone";
export type ActivityHooks = { role: (role: ActivityRole) => void; message: (m: ActivityRelay) => void };
type Room = { role: ActivityRole | null; post: ((m: ActivityRelay) => void) | null; hooks: Set<ActivityHooks> };
const thisTab = {};
const tabs = new WeakMap<object, Map<string, Room>>();
const roomName = (userId: string, workspaceId: string, scope: LiveEnv["scope"] = thisTab) => ({ scope, name: `flowplan-live:${userId}:${workspaceId}` });
type RoomKey = ReturnType<typeof roomName>;
const roomsOf = (scope: RoomKey["scope"]) => {
  let rooms = tabs.get(scope);
  if (!rooms) tabs.set(scope, (rooms = new Map()));
  return rooms;
};
const roomOf = ({ scope, name }: RoomKey) => {
  const rooms = roomsOf(scope);
  let room = rooms.get(name);
  if (!room) rooms.set(name, (room = { role: null, post: null, hooks: new Set() }));
  return room;
};
const forget = ({ scope, name }: RoomKey, room: Room) => {
  const rooms = roomsOf(scope);
  if (!room.hooks.size && !room.post && rooms.get(name) === room) rooms.delete(name);
};
function setRole(name: RoomKey, role: ActivityRole | null, post: Room["post"]) {
  const room = roomOf(name);
  room.post = post;
  if (role === room.role) return forget(name, room);
  room.role = role;
  if (role) {
    const subscribers = [...room.hooks];
    for (const hooks of subscribers) hooks.role(role);
  }
  forget(name, room);
}
// The activity ping of this tab joins the stream of the workspace (which
// may start before or after it). `role` is null until the stream says.
export function joinActivity(userId: string, workspaceId: string, hooks: ActivityHooks, scope?: LiveEnv["scope"]) {
  const name = roomName(userId, workspaceId, scope);
  const room = roomOf(name);
  room.hooks.add(hooks);
  return {
    role: () => room.role,
    post: (m: ActivityRelay) => room.post?.(m),
    stop: () => {
      room.hooks.delete(hooks);
      forget(name, room);
    },
  };
}

// Follows the workspace: one stream per browser, shared between the tabs.
export function followWorkspace<Timer>(userId: string, workspaceId: string, outer: LiveHandlers, env: LiveEnv<Timer> | undefined = undefined): () => void {
  if (env === undefined) return followWorkspace(userId, workspaceId, outer, browserEnv());
  const self = Symbol();
  const handlers = withNotices(self, outer);
  const name = roomName(userId, workspaceId, env.scope);
  if (!env.locks || !env.channel) {
    setRole(name, "alone", null);
    const close = openLiveSource(workspaceId, handlers, env);
    return () => {
      close();
      noticeLive(self, false);
      setRole(name, null, null);
    };
  }
  const channel = env.channel(name.name);
  const abort = new AbortController();
  // Set while this tab holds the stream.
  let leading: { live: boolean; close: () => void } | null = null;
  let stopped = false;
  const hear = (m: ActivityRelay) => {
    const subscribers = [...roomOf(name).hooks];
    for (const hooks of subscribers) hooks.message(m);
  };
  channel.onmessage = (e) => {
    const m = e.data;
    if (m.kind === "event") handlers.message(m.event);
    else if (m.kind === "state") handlers.state(m.live);
    else if (m.kind === "ask") {
      if (leading) channel.postMessage({ kind: "state", live: leading.live });
    } else if (m.kind === "used" || m.kind === "gone" || m.kind === "uses" || m.kind === "pinged") hear(m);
  };
  const post = (m: ActivityRelay) => {
    if (!stopped) channel.postMessage(m);
  };
  // Until the lock comes, another tab leads.
  setRole(name, "follow", post);
  env.locks
    .request(name.name, { signal: abort.signal }, () => {
      if (stopped) return Promise.resolve();
      return new Promise<void>((release) => {
        const lead = { live: false, close: () => {} };
        leading = lead;
        setRole(name, "lead", post);
        const close = openLiveSource(
          workspaceId,
          {
            message: (event) => {
              handlers.message(event);
              channel.postMessage({ kind: "event", event });
            },
            state: (live) => {
              lead.live = live;
              handlers.state(live);
              channel.postMessage({ kind: "state", live });
            },
          },
          env,
        );
        lead.close = () => {
          close();
          // The others fall back to the timed refresh until the next tab leads.
          channel.postMessage({ kind: "state", live: false });
          release();
        };
      });
    })
    .catch(() => {
      if (!abort.signal.aborted) console.warn("Workspace live lock request failed");
    });
  // Whether the tab holding the stream (if any) gets signals.
  channel.postMessage({ kind: "ask" });
  return () => {
    stopped = true;
    abort.abort();
    const lead = leading;
    leading = null;
    lead?.close();
    channel.close();
    noticeLive(self, false);
    setRole(name, null, null);
  };
}
