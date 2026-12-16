import { z } from "zod";
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { isStructuralTransaction, ySyncPluginKey } from "@tiptap/y-tiptap";
import * as Y from "yjs";
import {
  cursorColor,
  cursorSchema,
  textCursorSchema,
  HEARTBEAT_ALONE_MS,
  HEARTBEAT_WITH_PEERS_MS,
  POLL_ALONE_WITHOUT_LIVE_MS,
  POLL_WITH_PEERS_MS,
  type Cursor,
  type CursorPeer,
  leaseDeadline,
  type CursorRequest,
} from "@/modules/document-model/cursor-protocol";
import { documentKey } from "@/modules/shared/live-key";
import { followCarets, type Point } from "@/modules/ui/motion";
import { AUDIENCE_EVENT, audienceOthers, CURSOR_EVENT, LIVE_EVENT, liveOpen as isLiveOpen, PRESENCE_EVENT, type LiveCursor, type LiveState } from "./live-state";
import { fromTextPoint, toTextCursor } from "./text-anchors";
import { registerRider, RIDE_FALLBACK_MS, RIDE_WINDOW_MS, savePending, type Ride } from "./cursor-ride";
import { liveBinding, toAbsolute, toRelative } from "./yjs-positions";

// The editor's live channel (modules/editor-kit/live-state.ts) tells whether it is open:
// then the others' cursors arrive with its signals (modules/document-model/document-live.ts
// publishCursor()) and whether anyone else is there at all; the requests
// only need a heartbeat.
// The wait until the next request: with the live channel open a heartbeat
// (alone: a newcomer arrives as a signal; with others: it renews this
// cursor's lease with them), without it asking as before.
export function presenceDelay(liveOpen: boolean, others: boolean) {
  if (others) return liveOpen ? HEARTBEAT_WITH_PEERS_MS : POLL_WITH_PEERS_MS;
  return liveOpen ? HEARTBEAT_ALONE_MS : POLL_ALONE_WITHOUT_LIVE_MS;
}
// Whether a moved cursor goes out: not while the live channel says nobody
// else has the document open (nobody would see it) – it goes out as soon
// as someone arrives.
export function sendsMoves(liveOpen: boolean, audience: boolean, peers: number) {
  return !liveOpen || audience || peers > 0;
}
// The others' cursors after a request's answer: what the live channel
// brought (or took away) since the request started is newer than the
// answer and stays.
export function mergeAnswer(current: Peer[], answer: Peer[], pushedAt: ReadonlyMap<string, number>, started: number) {
  const now = new Map(current.map((p) => [p.id, p]));
  const newer = (id: string) => (pushedAt.get(id) ?? 0) > started;
  const out: Peer[] = [];
  for (const p of answer)
    if (!newer(p.id)) out.push(p);
    else if (now.has(p.id)) out.push(now.get(p.id)!);
  const listed = new Set(answer.map((p) => p.id));
  for (const p of current) if (!listed.has(p.id) && newer(p.id)) out.push(p);
  return out;
}
// A cursor from the live channel into the list (null: it went).
export function mergePushed(current: Peer[], peer: LiveCursor["peer"], now = Date.now()) {
  const rest = current.filter((p) => p.id !== peer.id);
  if (!peer.cursor) return rest;
  const pushed = peer;
  const at = current.findIndex((p) => p.id === peer.id);
  const next = { ...pushed, deadline: leaseDeadline(pushed.expiresInMs, now) };
  if (at < 0) return [...rest, next];
  return [...current.slice(0, at), next, ...current.slice(at + 1)];
}
// What the others see of a peer – a response that changes none of it
// (only the expiry moved on) needs no new decorations.
export const peerSignature = (peers: CursorPeer[]) =>
  JSON.stringify(peers.map((p) => [p.id, p.userId, p.name, p.cursor ?? null, p.text ?? null]));

export type Peer = CursorPeer & { deadline: number };
// #1102: the caret is drawn right after the character before it, ahead of
// every other widget at the same place. Widgets after the text – the
// heading's link symbol (modules/document-model/block-ids-plugin.ts, invisible until hovered,
// 28 px wide), reactions, a comment's count (side -1), link icons – used to
// come first (they have a lower side than the 10 of before), so at the end
// of a heading the caret stood in empty space to the right of the text,
// most of the time while someone typed there. Negative also matches the
// position: a Yjs cursor sticks to the character on its left (assoc -1),
// so text typed here at that place goes after the caret.
export const CARET_SIDE = -100;
type PresenceState = { peers: Peer[]; decorations: DecorationSet };
const key = new PluginKey<PresenceState>("flowplanCursors");

export function decorations(state: EditorState, peers: Peer[]) {
  const binding = liveBinding(state);
  if (ySyncPluginKey.getState(state) && !binding) return DecorationSet.empty;
  const marks: Decoration[] = [];
  for (const peer of peers) {
    if (peer.deadline <= Date.now()) continue;
    const resolve = (position: Cursor["anchor"]) => {
      if (!binding) return null;
      try {
        return toAbsolute(binding, Y.createRelativePositionFromJSON(position));
      } catch {
        // An unreadable position from one peer must not hide the other cursors.
        return null;
      }
    };
    // Guests (and members seen by guests) come as text addresses.
    const a = peer.cursor ? resolve(peer.cursor.anchor) : peer.text ? fromTextPoint(state.doc, peer.text.anchor) : null,
      h = peer.cursor ? resolve(peer.cursor.head) : peer.text ? fromTextPoint(state.doc, peer.text.head) : null;
    if (a === null || h === null) continue;
    const max = Math.max(0, state.doc.content.size - 1),
      anchor = Math.min(a, max),
      head = Math.min(h, max);
    const color = cursorColor(peer.userId);
    marks.push(
      Decoration.widget(
        head,
        () => {
          const caret = document.createElement("span");
          caret.className = "collaborator-cursor";
          caret.dataset.peer = peer.id;
          caret.style.setProperty("--cursor-color", color);
          caret.setAttribute("aria-label", `${peer.name}: Cursor`);
          caret.setAttribute("role", "img");
          caret.contentEditable = "false";
          const label = document.createElement("span");
          label.className = "collaborator-name";
          label.textContent = peer.name;
          caret.append(label);
          return caret;
        },
        { key: `${peer.id}:${peer.name}`, side: CARET_SIDE },
      ),
    );
    if (anchor !== head)
      marks.push(
        Decoration.inline(
          Math.min(anchor, head),
          Math.max(anchor, head),
          {
            class: "collaborator-selection",
            style: `background-color:${color}30`,
            "data-peer": peer.id,
          },
          { inclusiveStart: false, inclusiveEnd: true },
        ),
      );
  }
  return DecorationSet.create(state.doc, marks);
}

function localCursor(view: EditorView): Cursor | null {
  const binding = liveBinding(view.state);
  if (!view.hasFocus() || !binding) return null;
  const anchor = toRelative(binding, view.state.selection.anchor),
    head = toRelative(binding, view.state.selection.head);
  return anchor && head ? (cursorSchema.parse({ anchor: Y.relativePositionToJSON(anchor), head: Y.relativePositionToJSON(head) })) : null;
}

// Presence is intentionally separate from Y.Doc: no cursor data enters content,
// IndexedDB, undo history or exports. Relative positions share the existing binding.
export function collaborationCursors(
  scope: Pick<CursorRequest, "pageId" | "rowId" | "generation">,
  // The editor's live channel id, so its own cursor moves are not echoed.
  liveClientId?: string,
) {
  return Extension.create({
    name: "flowplanCursors",
    addProseMirrorPlugins() {
      return [
        new Plugin<PresenceState>({
          key,
          state: {
            init: () => ({ peers: [], decorations: DecorationSet.empty }),
            apply(tr, previous, oldState, newState) {
              const peers: Peer[] = tr.getMeta(key) ?? previous.peers;
              const remote = ySyncPluginKey.getState(newState)?.isChangeOrigin;
              // The Yjs mapping is not current during a local structural move.
              if (
                tr.docChanged &&
                !remote &&
                isStructuralTransaction(tr, oldState.doc)
              )
                return { peers, decorations: DecorationSet.empty };
              return {
                peers,
                decorations:
                  tr.getMeta(key) || remote
                    ? decorations(newState, peers)
                    : previous.decorations.map(tr.mapping, tr.doc),
              };
            },
          },
          props: { decorations: (state) => key.getState(state)?.decorations },
          view(view) {
            const clientId = liveClientId || crypto.randomUUID();
            let layoutFrame = 0;
            const carets = new Map<string, Point>();
            function alignLabels() {
              cancelAnimationFrame(layoutFrame);
              layoutFrame = requestAnimationFrame(() => {
                // Carets of others glide to where they moved.
                followCarets(view.dom, carets);
                for (const caret of view.dom.querySelectorAll<HTMLElement>(
                  ".collaborator-cursor",
                )) {
                  const label = caret.firstElementChild;
                  if (!(label instanceof HTMLElement)) continue;
                  const right =
                    caret.getBoundingClientRect().left >
                    window.innerWidth - 160;
                  label.style.left = right ? "auto" : "-2px";
                  label.style.right = right ? "0" : "auto";
                }
              });
            }
            let sequence = 0,
              destroyed = false,
              stopped = false,
              pending = false,
              // Waiting for a save to take this cursor along (modules/editor-kit/cursor-ride.ts).
              riding = false;
            let controller: AbortController | null = null;
            let timer: ReturnType<typeof setTimeout> | undefined;
            let scheduledAt = Infinity;
            const liveKey = documentKey(scope.pageId, scope.rowId, scope.generation);
            let lastCursor = "",
              nextSend = 0,
              liveOpen = isLiveOpen(liveKey),
              shown = peerSignature([]);
            // When the live channel last brought or took away a cursor.
            const pushedAt = new Map<string, number>();
            const peersNow = () => key.getState(view.state)?.peers || [];
            const wanted = () => sendsMoves(liveOpen, audienceOthers(liveKey), peersNow().length);
            const active = () =>
              !destroyed && !stopped && !document.hidden && navigator.onLine;
            const show = (peers: Peer[]) => {
              if (destroyed || view.isDestroyed) return;
              const signature = peerSignature(peers);
              const current = key.getState(view.state)?.peers || [];
              // The same cursors: only their expiry moves (no transaction,
              // so the toolbar and menus do not render again).
              if (signature === shown && current.length === peers.length) {
                current.forEach((p, i) => (p.deadline = peers[i].deadline));
                return;
              }
              shown = signature;
              view.dispatch(view.state.tr.setMeta(key, peers));
            };
            const idleDelay = () => presenceDelay(liveOpen, peersNow().length > 0);
            const request = (cursor: Cursor | null): CursorRequest => ({
              ...scope,
              clientId,
              sequence: ++sequence,
              cursor,
            });
            const body = () => ({
              ...request(localCursor(view)),
              // Also as text address, so guests on share links see it.
              text: view.hasFocus()
                ? toTextCursor(view.state.doc, view.state.selection.anchor, view.state.selection.head)
                : null,
            });
            const answered = (peers: CursorPeer[], started: number) =>
              show(
                mergeAnswer(
                  peersNow(),
                  peers.map((p) => ({
                    ...p,
                    deadline: leaseDeadline(p.expiresInMs),
                  })),
                  pushedAt,
                  started,
                ),
              );
            function later(wait: number, force: boolean) {
              clearTimeout(timer);
              scheduledAt = Date.now() + wait;
              timer = setTimeout(async () => { await send(force); }, wait);
            }
            function schedule(delay = 40) {
              if (!active()) return;
              if (controller) {
                pending = true;
                return;
              }
              const wait = Math.max(delay, nextSend - Date.now());
              if (scheduledAt <= Date.now() + wait) return;
              clearTimeout(timer);
              scheduledAt = Date.now() + wait;
              timer = setTimeout(async () => { await send(); }, wait);
            }
            async function send(force = false) {
              scheduledAt = Infinity;
              if (!active() || controller) return;
              // A save is about to go out: the cursor goes along with it,
              // alone only if that save does not take it.
              riding = !force && savePending(clientId);
              if (riding) return later(RIDE_FALLBACK_MS, true);
              const ownController = new AbortController();
              controller = ownController;
              pending = false;
              const timeout = setTimeout(() => ownController.abort(), 8000);
              nextSend = Date.now() + 80;
              const started = Date.now();
              let delay = 0;
              try {
                const response = await fetch("/api/presence", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  cache: "no-store",
                  body: JSON.stringify(body()),
                  signal: ownController.signal,
                });
                if (!response.ok) {
                  if ([401, 403, 404, 409].includes(response.status))
                    stopped = true;
                  throw new Error("Presence unavailable");
                }
                const result = z.object({ peers: z.array(z.object({ id: z.string(), name: z.string(), userId: z.string(), cursor: cursorSchema.optional(), text: textCursorSchema.optional(), expiresInMs: z.number() })) }).parse(await response.json());
                if (controller === ownController && active())
                  answered(result.peers, started);
              } catch {
                if (controller === ownController) show([]);
                delay = 3000;
              } finally {
                clearTimeout(timeout);
                if (controller === ownController) {
                  controller = null;
                  schedule(pending ? 40 : delay || idleDelay());
                }
              }
            }
            // The save takes the cursor when one waits for it or is about
            // to go; until its answer this counts as a request in flight.
            const unride = registerRider(clientId, (): Ride | null => {
              if (!active() || controller || !(riding || scheduledAt <= Date.now() + RIDE_WINDOW_MS)) return null;
              clearTimeout(timer);
              scheduledAt = Infinity;
              riding = pending = false;
              const own = new AbortController(),
                started = Date.now();
              controller = own;
              nextSend = started + 80;
              return {
                presence: body(),
                done(peers) {
                  if (controller !== own) return;
                  controller = null;
                  // Not taken by the server: it goes alone at once.
                  if (!peers) return later(0, true);
                  if (active()) answered(peers, started);
                  schedule(pending ? 40 : idleDelay());
                },
              };
            });
            function leave() {
              clearTimeout(timer);
              scheduledAt = Infinity;
              controller?.abort();
              controller = null;
              show([]);
              // A higher sequence tombstone also defeats an older in-flight update.
              if (!stopped)
                fetch("/api/presence", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify(request(null)),
                  keepalive: true,
                }).catch((error) => {
                  if (error instanceof TypeError || error?.name === "AbortError") return;
                  console.debug("Presence cleanup failed");
                });
            }
            function environment() {
              if (active()) schedule(0);
              else leave();
            }
            function changed() {
              alignLabels();
              const next = JSON.stringify(localCursor(view));
              if (next !== lastCursor) {
                lastCursor = next;
                // Alone: the move stays here (the heartbeat or someone's
                // arrival sends the cursor as it then is).
                if (wanted()) schedule();
              }
            }
            // A guest moved (guests come as text addresses, only by asking):
            // ask for the current cursors now.
            const ping = (event: Event) => {
              if ((event instanceof CustomEvent ? event.detail : undefined) === liveKey) schedule(0);
            };
            // Someone else's cursor from the live channel: drawn without a
            // request. A newcomer gets this cursor in return.
            const pushed = (event: CustomEvent<LiveCursor>) => {
              const detail = event.detail;
              if (detail?.key !== liveKey || !active()) return;
              const current = peersNow();
              const known = current.some((p) => p.id === detail.peer.id);
              pushedAt.set(detail.peer.id, Date.now());
              show(mergePushed(current, detail.peer));
              if (!known && detail.peer.cursor) schedule(0);
            };
            // Someone else opened the document: this cursor goes to them.
            const audience = (event: CustomEvent<LiveState>) => {
              const state = event.detail;
              if (state?.key === liveKey && state.open) schedule(0);
            };
            const liveState = (event: CustomEvent<LiveState>) => {
              const state = event.detail;
              if (state?.key !== liveKey || state.open === liveOpen) return;
              liveOpen = state.open;
              // Opened: one request now (what was missed); closed: back to asking.
              schedule(liveOpen ? 0 : POLL_ALONE_WITHOUT_LIVE_MS);
            };
            window.addEventListener(PRESENCE_EVENT, ping);
            window.addEventListener(CURSOR_EVENT, pushed);
            window.addEventListener(AUDIENCE_EVENT, audience);
            window.addEventListener(LIVE_EVENT, liveState);
            view.dom.addEventListener("focusin", changed);
            view.dom.addEventListener("focusout", changed);
            document.addEventListener("visibilitychange", environment);
            window.addEventListener("online", environment);
            window.addEventListener("offline", environment);
            window.addEventListener("pagehide", leave);
            window.addEventListener("resize", alignLabels);
            const expiry = setInterval(() => {
              for (const [id, at] of pushedAt) if (at < Date.now() - 60_000) pushedAt.delete(id);
              const peers = key.getState(view.state)?.peers || [];
              if (peers.some((p) => p.deadline <= Date.now()))
                show(peers.filter((p) => p.deadline > Date.now()));
            }, 1000);
            schedule(0);
            return {
              update: changed,
              destroy() {
                destroyed = true;
                unride();
                leave();
                clearInterval(expiry);
                cancelAnimationFrame(layoutFrame);
                window.removeEventListener(PRESENCE_EVENT, ping);
                window.removeEventListener(CURSOR_EVENT, pushed);
                window.removeEventListener(AUDIENCE_EVENT, audience);
                window.removeEventListener(LIVE_EVENT, liveState);
                view.dom.removeEventListener("focusin", changed);
                view.dom.removeEventListener("focusout", changed);
                document.removeEventListener("visibilitychange", environment);
                window.removeEventListener("online", environment);
                window.removeEventListener("offline", environment);
                window.removeEventListener("pagehide", leave);
                window.removeEventListener("resize", alignLabels);
              },
            };
          },
        }),
      ];
    },
  });
}
