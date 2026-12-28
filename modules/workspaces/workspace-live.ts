// The workspace's live signal (#383): instead of every open tab asking for
// the sidebar and its page every 10 s, the server says when something
// changed and what – the tab then asks for just that (with its ETag, so an
// unchanged part still costs only a 304). The timed refresh stays as a
// safety net at 60 s (modules/app-shell/ui/workspace-app.tsx). Like the document
// channel (modules/document-model/document-live.ts) these are signals, not storage: a missed
// one is caught up by that refresh, by the refresh on reconnect and by the
// refresh when a hidden tab is shown again.
//
// What a signal carries, per listener (one server-sent event stream of one
// person in one workspace, /api/live):
// - "tree": the page tree, the permissions or the people of the workspace
//   changed (the versions of modules/platform/cache-versions.ts moved) – ask for the
//   bootstrap again;
// - "notifications": this person's notifications changed;
// - "profile": this person's own settings changed (#945: their look, the
//   features they hide, shortcuts, notification channels, …) – in another
//   tab or app of theirs; the tab asks for the bootstrap again, so it does
//   not keep (and write back) what it loaded before. Only to that person's
//   tabs, and it says nothing but that;
// - "pages": ids of pages whose content changed (records, comments, …),
//   only those this person may read – nobody learns the id of a page they
//   cannot see. The tab refetches its open page when it is among them.
// - "chat" (#951, modules/chat/chat.ts): ids of chat conversations (channels and
//   direct messages) with new, changed or deleted messages, reactions or
//   members – only those this person may read (readableChats). The tab
//   asks GET /api/chat/messages for what is new.
// - "maintenance": the instance's notices changed – a maintenance was
//   announced or called off (modules/admin/admin-ops.ts), the instance became
//   read-only for a move, moved or was unfrozen (modules/admin/instance-move.ts) – to
//   every listener; the banners ask /api/maintenance again (#515), so open
//   tabs no longer poll it every minute. Older tabs ignore the part.
// - "calls" (#952): a call started, ended or someone joined or left – with
//   the contexts ("page:<id>") of the calls, only those this person may
//   read. The page's "Anruf läuft" asks /api/calls/state again.
// And two messages of their own, not "changed" signals:
// - "ring" (#952): someone asks this person to join a call (direct messages
//   and mentions of the chat, #951; modules/calls/store.ts ringCall): the call's
//   id, its context and who rings – only to that person's tabs;
// - "ring-stop": the person joined that call on one device – the ring stops
//   on their other tabs and devices (only the call's id);
// - "typing" (#951, modules/chat/chat-typing.ts): someone is writing in a chat
//   conversation (or one of its threads), or stopped – the conversation's,
//   the thread's and the writer's ids, only to people who may read the
//   conversation (readableChats), never to the writer. No text, also not in
//   end-to-end encrypted spaces; the tab shows the name it knows;
// - "flowlet" (#1318, modules/flowlets/flowlet-live.ts): a message a Flowlet's frame sent
//   to the others who have the same block open. The only one with content:
//   what the Flowlet wrote, checked, limited and never stored there.
// No titles, no content: the answers come from the usual requests with
// their usual permission checks.
//
// Where changes come from: the versions are compared after writes (every
// write moves modules/platform/db.ts writeGeneration(); a timer looks every TICK_MS
// whether it moved); pages and notifications are named by the code that
// changes them (a command, modules/document-model/document-live.ts documentChanged, every
// INSERT INTO notifications – modules/platform/db.ts finds the recipient). Text comment
// threads have their own signal to the open editors. In cluster mode
// each instance publishes what it saw on the bus (modules/platform/cluster/bus.ts) and
// delivers what the others saw to its own listeners.
import { z } from "zod";
import { onBus, publish } from "@/modules/platform/cluster/bus";
import { hasPeers } from "@/modules/platform/cluster/processes";
import { all, sql, writeGeneration } from "@/modules/platform/db";
import { dbContext } from "@/modules/platform/db-driver/context";
import { orm } from "@/modules/platform/orm";
import { cacheVersionsTable } from "@/modules/platform/db-schema/cache-versions";
import { pageRole } from "@/modules/workspaces/permissions";
import { withReadMemo } from "@/modules/platform/read-memo";
import type { Identity, Page } from "@/modules/shared/types";

export type LivePart = "tree" | "notifications" | "profile" | "pages" | "chat" | "maintenance" | "calls";
export type LiveSignal = { type: "changed"; parts: LivePart[]; pages?: string[]; chats?: string[]; calls?: string[] };
// A call that rings for someone (#952).
// quiet: the person does not want to be disturbed now (#951,
// modules/chat/chat-presence.ts) – the tab shows the ring without a sound.
// `stop`: the person answered on one device – the ring stops on the others
// (delivered as "ring-stop" with the call's id only).
export type CallRing = { to: string; call: string; context: string; by: string; at: number; quiet?: boolean; stop?: boolean };
// Someone writes in a chat conversation (#951, modules/chat/chat-typing.ts), or
// stopped (`stop`); `thread`: in that message's thread.
export type TypingSignal = { chat: string; thread: string | null; user: string; at: number; stop?: boolean };

export type Listener = { user: Identity; workspaceId: string; send: (event: string) => void };
// What changed since the last delivery: workspaces whose tree changed ("*":
// all), people whose notifications changed, people whose own settings
// changed, changed pages, the instance's notices.
type Changes = { trees: Set<string>; people: Set<string>; profiles: Set<string>; pages: Set<string>; chats: Set<string>; notices: boolean; calls: Set<string>; rings: CallRing[]; typing: TypingSignal[] };
type BusMessage = { trees: string[]; people: string[]; profiles?: string[]; pages: string[]; chats?: string[]; versions?: Record<string, string>; notices?: boolean; calls?: string[]; rings?: CallRing[]; typing?: TypingSignal[] };

const TICK_MS = 250;
const hub: typeof globalThis & {
  flowplanWorkspaceLive?: {
    listeners: Set<Listener>;
    // Found here, to deliver (and, cluster mode: to publish).
    local: Changes;
    // Received from the other instances, to deliver only.
    remote: Changes;
    versions: Map<string, string> | null;
    generation: number;
    timer: ReturnType<typeof setInterval> | null;
    // The round in progress.
    running: Promise<void> | null;
    bus: boolean;
  };
  flowplanTypingHooks?: Set<TypingHook>;
  flowplanCallReaders?: Map<string, CallReaders>;
  flowplanLiveChat?: ChatModules;
  flowplanNotificationHook?: (userId: string) => void;
} = globalThis;
const empty = (): Changes => ({ trees: new Set(), people: new Set(), profiles: new Set(), pages: new Set(), chats: new Set(), notices: false, calls: new Set(), rings: [], typing: [] });
export const state = (hub.flowplanWorkspaceLive ??= {
  listeners: new Set(),
  local: empty(),
  remote: empty(),
  versions: null,
  generation: -1,
  timer: null,
  running: null,
  bus: false,
});

// What else on this server follows the changes: open streams of documents and
// office files, which ask at once whether the person may still read them.
// `trees` has "*" when permissions, memberships or accounts changed.
type Watcher = (changes: { trees: ReadonlySet<string>; pages: ReadonlySet<string> }) => void;
const watcherHub: typeof globalThis & { flowplanChangeWatchers?: Set<Watcher> } = globalThis;
const watchers = (watcherHub.flowplanChangeWatchers ??= new Set());
export function watchChanges(watcher: Watcher) {
  watchers.add(watcher);
  ensureTimer();
  return () => {
    watchers.delete(watcher);
  };
}

// Something to look at: listeners here, or other instances to tell.
const needed = () => state.listeners.size > 0 || watchers.size > 0 || hasPeers();
export function ensureTimer() {
  if (!state.bus) {
    state.bus = true;
    onBus("workspace", received);
  }
  if (state.timer || !needed()) return;
  state.timer = setInterval(() => {
    if (!state.running) tick().catch((error) => console.error("Workspace live tick failed", error));
  }, TICK_MS);
  state.timer.unref?.();
}

// The content of these pages changed (records, comments, its settings).
export function pagesChanged(pageIds: Iterable<string | null | undefined>) {
  if (!needed()) return;
  for (const id of pageIds) if (id) state.local.pages.add(id);
  ensureTimer();
}
// Messages of these chat conversations changed (#951, modules/chat/chat.ts).
export function chatsChanged(channelIds: Iterable<string | null | undefined>) {
  if (!needed()) return;
  for (const id of channelIds) if (id) state.local.chats.add(id);
  ensureTimer();
}
// The notifications of these people changed (new, read, deleted).
export function notificationsChanged(userIds: Iterable<string | null | undefined>) {
  if (!needed()) return;
  for (const id of userIds) if (id) state.local.people.add(id);
  ensureTimer();
}

// The own settings of these people changed (#945, modules/api/api.ts
// changesOwnSettings): their tabs and apps load the bootstrap again.
export function profileChanged(userIds: Iterable<string | null | undefined>) {
  if (!needed()) return;
  for (const id of userIds) if (id) state.local.profiles.add(id);
  ensureTimer();
}

// Something the sidebar of every member shows changed without moving a
// version (the workspace as a library, #564): their tabs ask for the
// bootstrap again.
export function treeChanged(workspaceId: string) {
  if (!needed()) return;
  state.local.trees.add(workspaceId);
  ensureTimer();
}

// Calls in these contexts ("page:<id>") started, ended or changed who is in
// them (#952, modules/calls/store.ts).
export function callsChanged(contexts: Iterable<string>) {
  if (!needed()) return;
  for (const key of contexts) if (/^[a-z]+:[0-9a-f-]{36}$/.test(key)) state.local.calls.add(key);
  ensureTimer();
}
// A call rings for these people (#952): their tabs show it.
export function ringPeople(rings: CallRing[]) {
  if (!needed() || !rings.length) return;
  state.local.rings.push(...rings);
  ensureTimer();
}
// Someone joined a call (on one of their devices): a ring of it stops on
// their other tabs and devices.
export function ringStopped(userId: string, callId: string, at = Date.now()) {
  ringPeople([{ to: userId, call: callId, context: "", by: "", at, stop: true }]);
}
// Someone writes in a chat conversation, or stopped (#951, modules/chat/chat-typing.ts).
export function typingChanged(signals: TypingSignal[]) {
  if (!needed() || !signals.length) return;
  state.local.typing.push(...signals);
  ensureTimer();
}
// What other instances say of typing: modules/chat/chat-typing.ts keeps it too (its
// GET answers on any instance).
type TypingHook = (signal: TypingSignal) => void;
const typingHooks = (hub.flowplanTypingHooks ??= new Set());
export function onRemoteTyping(hook: TypingHook) {
  typingHooks.add(hook);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const typingId = z.string().regex(UUID);
const remoteTyping = z.object({ chat: typingId, user: typingId, thread: typingId.nullable(), at: z.unknown().optional(), stop: z.unknown().optional() });
const remoteRing = z.object({ to: z.string(), call: z.string(), by: z.string(), context: z.string(), at: z.number(), quiet: z.boolean().optional(), stop: z.boolean().optional() });

// Who may hear of a call in a context of a kind other than a page (the
// chat's channels, #951): registered by that feature. Without one, nobody.
type CallReaders = (user: Identity, ids: string[], workspaceId: string) => Promise<string[]>;
const callReaders = (hub.flowplanCallReaders ??= new Map());
export function registerCallReaders(kind: string, readers: CallReaders) {
  callReaders.set(kind, readers);
}
// How to load the chat (#951) when a round needs it: modules/chat/chat.ts
// signals through this module, and the chat sits above it. Named by the
// file that adds listeners (modules/app-shell/watch-workspace.ts), so it is
// there whenever deliver() has someone to deliver to.
type ChatModules = {
  readableChats?: () => Promise<(user: Identity, workspaceId: string, channelIds: string[]) => Promise<string[]>>;
  chatCalls?: () => Promise<object>;
  meetingCalls?: () => Promise<object>;
};
const chatModules = (hub.flowplanLiveChat ??= {});
export function registerChatModules(modules: ChatModules) {
  Object.assign(chatModules, modules);
}
// A round with listeners and no loader would drop chat signals silently:
// it fails instead (round() logs it).
function chatModule<K extends keyof ChatModules>(name: K): NonNullable<ChatModules[K]> {
  const load = chatModules[name];
  if (!load) throw new Error(`workspace-live: ${name} is not registered (modules/app-shell/watch-workspace.ts)`);
  return load;
}

// The maintenance notice or the move state changed (#515): every open tab
// asks for them again.
export function instanceNoticesChanged() {
  if (!needed()) return;
  state.local.notices = true;
  ensureTimer();
}

// Every new notification, wherever it is inserted (modules/platform/db.ts).
hub.flowplanNotificationHook = (userId) => notificationsChanged([userId]);

const remoteItems = z.array(z.unknown()).default([]).catch([]);
const remoteIds = z.array(z.string().nullable().catch(null)).default([]).catch([]);
const remoteChanges = z.object({
  trees: remoteIds, people: remoteIds, profiles: remoteIds, pages: remoteIds, chats: remoteIds, calls: remoteIds,
  notices: z.boolean().optional().catch(false), rings: remoteItems, typing: remoteItems, versions: z.record(z.string(), z.string()).optional().catch(undefined),
});
function received(payload: Parameters<typeof remoteChanges.safeParse>[0]) {
  const message = remoteChanges.safeParse(payload).data;
  if (!message) return;
  for (const part of ["trees", "people", "profiles", "pages", "chats", "calls"] as const)
    for (const id of message[part]) if (id !== null) state.remote[part].add(id);
  if (message.notices) state.remote.notices = true;
  for (const item of message.rings) {
    const ring = remoteRing.safeParse(item).data;
    if (ring) state.remote.rings.push(ring);
  }
  for (const item of message.typing) {
    const t = remoteTyping.safeParse(item).data;
    if (!t) continue;
    const signal: TypingSignal = { chat: t.chat, thread: t.thread, user: t.user, at: Number(t.at) || Date.now(), ...(!!t.stop && { stop: true }) };
    state.remote.typing.push(signal);
    for (const hook of typingHooks) hook(signal);
  }
  // The versions the other instance saw: the next comparison here does not
  // report the same change again.
  if (message.versions && state.versions) for (const [name, version] of Object.entries(message.versions)) state.versions.set(name, version);
}

// The versions of modules/platform/cache-versions.ts: which of them moved since the last
// look. The first look only notes them.
async function versionChanges(changes: Changes): Promise<Record<string, string> | undefined> {
  const rows = await orm.select({ name: cacheVersionsTable.name, version: cacheVersionsTable.version }).from(cacheVersionsTable);
  const now = new Map(rows.map((r) => [r.name, String(r.version)]));
  const before = state.versions;
  state.versions = now;
  if (!before) return undefined;
  const moved: Record<string, string> = {};
  for (const [name, version] of now) {
    if (before.get(name) === version) continue;
    moved[name] = version;
    if (name.startsWith("pages:")) changes.trees.add(name.slice(6));
    // Permissions or people anywhere: every workspace looks again.
    else if (name === "roles" || name === "people") changes.trees.add("*");
  }
  return Object.keys(moved).length ? moved : undefined;
}

// One round (every TICK_MS; the tests call it to deliver what is waiting):
// after the round in progress, if any. False when it had to wait for the
// next one.
export async function tick(): Promise<boolean> {
  while (state.running) await state.running;
  // An asynchronous SQLite transaction holds the connection: what it wrote
  // is not committed yet. The next round looks.
  if (dbContext.sqliteActive) return false;
  const done = round();
  state.running = done;
  try {
    await done;
  } finally {
    if (state.running === done) state.running = null;
  }
  return true;
}
async function round() {
  try {
    const local = state.local;
    state.local = empty();
    let versions: Record<string, string> | undefined;
    const generation = writeGeneration();
    if (generation !== state.generation || !state.versions) {
      state.generation = generation;
      versions = await versionChanges(local);
    }
    const remote = state.remote;
    state.remote = empty();
    if (hasPeers() && (local.trees.size || local.people.size || local.profiles.size || local.pages.size || local.chats.size || versions || local.notices || local.calls.size || local.rings.length || local.typing.length))
      publish("workspace", {
        trees: [...local.trees],
        people: [...local.people],
        ...(!!local.profiles.size && { profiles: [...local.profiles] }),
        pages: [...local.pages],
        ...(!!local.chats.size && { chats: [...local.chats] }),
        versions,
        ...(local.notices && { notices: true }),
        ...(!!local.calls.size && { calls: [...local.calls] }),
        ...(!!local.rings.length && { rings: local.rings }),
        ...(!!local.typing.length && { typing: local.typing }),
      } satisfies BusMessage);
    const merged: Changes = {
      trees: new Set([...local.trees, ...remote.trees]),
      people: new Set([...local.people, ...remote.people]),
      profiles: new Set([...local.profiles, ...remote.profiles]),
      pages: new Set([...local.pages, ...remote.pages]),
      chats: new Set([...local.chats, ...remote.chats]),
      notices: local.notices || remote.notices,
      calls: new Set([...local.calls, ...remote.calls]),
      rings: [...local.rings, ...remote.rings],
      typing: [...local.typing, ...remote.typing],
    };
    if (
      merged.trees.size ||
      merged.people.size ||
      merged.profiles.size ||
      merged.pages.size ||
      merged.chats.size ||
      merged.notices ||
      merged.calls.size ||
      merged.rings.length ||
      merged.typing.length
    )
      await deliver(merged);
  } catch (error) {
    console.error("Workspace live signal failed", error);
  } finally {
    if (!needed() && state.timer) {
      clearInterval(state.timer);
      state.timer = null;
      // Looked at anew when someone follows again (no stale comparison).
      state.versions = null;
    }
  }
}

async function deliver(changes: Changes) {
  if (changes.trees.size || changes.pages.size)
    for (const watcher of watchers)
      try {
        watcher(changes);
      } catch (error) {
        console.error("Workspace live signal failed", error);
      }
  if (!state.listeners.size) return;
  // The changed pages with their workspace (gone ones: the tree signal
  // covers them).
  const pages = changes.pages.size
    ? await all<Page>(`SELECT * FROM pages WHERE id IN ${sql.jsonValues()}`, JSON.stringify([...changes.pages]))
    : [];
  // Loaded when needed (registerChatModules).
  const readableChats = changes.chats.size || changes.typing.length ? await chatModule("readableChats")() : null;
  // Typing (#951): the last word per person and place wins.
  const typing = [...new Map(changes.typing.map((t) => [`${t.chat}|${t.thread ?? ""}|${t.user}`, t])).values()];
  const asked = [...new Set([...changes.chats, ...typing.map((t) => t.chat)])];
  // The pages of calls that changed (#952), and the other kinds' ids.
  const callKeys = [...changes.calls];
  const callPageIds = callKeys.filter((k) => k.startsWith("page:")).map((k) => k.slice(5));
  const callPages = callPageIds.length ? await all<Page>(`SELECT * FROM pages WHERE id IN ${sql.jsonValues()}`, JSON.stringify(callPageIds)) : [];
  const listeners = [...state.listeners];
  for (const listener of listeners) {
    for (const ring of changes.rings)
      if (ring.to === listener.user.id)
        try {
          listener.send(
            `data: ${JSON.stringify(ring.stop ? { type: "ring-stop", call: ring.call } : { type: "ring", call: ring.call, context: ring.context, by: ring.by, at: ring.at, ...(!!ring.quiet && { quiet: true }) })}\n\n`,
          );
        } catch {
          state.listeners.delete(listener);
        }
    const parts: LivePart[] = [];
    if (changes.trees.has("*") || changes.trees.has(listener.workspaceId)) parts.push("tree");
    if (changes.people.has(listener.user.id)) parts.push("notifications");
    if (changes.profiles.has(listener.user.id)) parts.push("profile");
    const mine = pages.filter((p) => p.workspace_id === listener.workspaceId);
    const readable = mine.length ? await readablePages(listener.user, mine) : [];
    if (readable.length) parts.push("pages");
    const readableHere = readableChats ? await withReadMemo(async () => await readableChats(listener.user, listener.workspaceId, asked)) : [];
    const chats = readableHere.filter((c) => changes.chats.has(c));
    if (chats.length) parts.push("chat");
    for (const t of typing)
      if (t.user !== listener.user.id && readableHere.includes(t.chat))
        try {
          listener.send(`data: ${JSON.stringify({ type: "typing", chat: t.chat, thread: t.thread, user: t.user, ...(!!t.stop && { stop: true }) })}\n\n`);
        } catch {
          state.listeners.delete(listener);
        }
    if (changes.notices) parts.push("maintenance");
    const calls = callKeys.length ? await readableCalls(listener, callKeys, callPages) : [];
    if (calls.length) parts.push("calls");
    if (!parts.length) continue;
    const signal: LiveSignal = { type: "changed", parts, ...(!!readable.length && { pages: readable }), ...(!!chats.length && { chats }), ...(!!calls.length && { calls }) };
    try {
      listener.send(`data: ${JSON.stringify(signal)}\n\n`);
    } catch {
      state.listeners.delete(listener);
    }
  }
}
// The ids of `pages` the person may read: from the roles kept for the
// workspace when they are current (modules/workspaces/permissions.ts), else page by page –
// a few changed pages do not need the roles of all of them computed anew
// for every open tab.
async function readablePages(user: Identity, pages: Page[]) {
  return await withReadMemo(async () => {
    const out: string[] = [];
    for (const page of pages) if (!page.deleted_at && (await pageRole(user, page))) out.push(page.id);
    return out;
  });
}

// The call contexts of `keys` this listener may know of: pages of its
// workspace it may read, and what a registered kind allows.
async function readableCalls(listener: Listener, keys: string[], pages: Page[]) {
  const mine = pages.filter((p) => p.workspace_id === listener.workspaceId);
  const out = (mine.length ? await readablePages(listener.user, mine) : []).map((id) => `page:${id}`);
  const byKind = new Map<string, string[]>();
  for (const key of keys) {
    const [kind, id] = key.split(":");
    if (kind !== "page") byKind.set(kind, [...(byKind.get(kind) ?? []), id]);
  }
  // The chat's conversations register their readers when first needed.
  if ((byKind.has("channel") || byKind.has("direct")) && !callReaders.has("channel")) await chatModule("chatCalls")();
  // A meeting's readers (#953), also on an instance that has not loaded them yet.
  if (byKind.has("meeting") && !callReaders.has("meeting")) await chatModule("meetingCalls")();
  for (const [kind, ids] of byKind) {
    const readers = callReaders.get(kind);
    if (readers) for (const id of await readers(listener.user, ids, listener.workspaceId)) out.push(`${kind}:${id}`);
  }
  return out;
}

// A message of a feature of its own to these people's tabs in a workspace,
// at once (a Flowlet's live messages, modules/flowlets/flowlet-live.ts, which checks who
// may get it: `may` is asked once per person). Nothing is kept.
export async function sendInWorkspace<M extends { type: string }>(workspaceId: string, people: ReadonlySet<string>, message: M, may: (user: Identity) => Promise<boolean>) {
  const allowed = new Map<string, Promise<boolean>>();
  const text = `data: ${JSON.stringify(message)}\n\n`;
  const listeners = [...state.listeners];
  for (const listener of listeners) {
    if (listener.workspaceId !== workspaceId || !people.has(listener.user.id) || listener.user.apiScope) continue;
    const asked = allowed.get(listener.user.id) ?? may(listener.user).catch(() => false);
    allowed.set(listener.user.id, asked);
    if (!(await asked) || !state.listeners.has(listener)) continue;
    try {
      listener.send(text);
    } catch {
      state.listeners.delete(listener);
    }
  }
}

// What this hub holds (server metrics, modules/platform/live-counts.ts reads
// `state.listeners` from globalThis): open workspace channels.
