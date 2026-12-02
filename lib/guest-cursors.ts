// Cursors in the guest editor of an edit link: the guest's position goes
// out as text address, members and other guests come back the same way
// (lib/share-presence.ts). Rendering is shared with collaboration-cursors.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { DecorationSet } from "@tiptap/pm/view";
import { decorations, type Peer } from "./collaboration-cursors";
import { toTextCursor } from "./text-anchors";
import { followCarets, type Point } from "./motion";
import { CURSOR_LEASE_MS, type CursorPeer } from "./cursor-protocol";
import { registerRider, RIDE_FALLBACK_MS, RIDE_WINDOW_MS, savePending } from "./cursor-ride";

type State = { peers: Peer[]; decorations: DecorationSet };
const key = new PluginKey<State>("flowplanGuestCursors");

export function guestCursors(scope: { token: string; pageId: string; rowId?: string; clientId: string }) {
  return Extension.create({
    name: "flowplanGuestCursors",
    addProseMirrorPlugins() {
      return [
        new Plugin<State>({
          key,
          state: {
            init: () => ({ peers: [], decorations: DecorationSet.empty }),
            apply(tr, previous, _old, next) {
              const peers: Peer[] = tr.getMeta(key) ?? previous.peers;
              return {
                peers,
                decorations: tr.getMeta(key) || tr.docChanged ? decorations(next, peers) : previous.decorations,
              };
            },
          },
          props: { decorations: (state) => key.getState(state)?.decorations },
          view(view) {
            let timer: ReturnType<typeof setTimeout> | undefined,
              sending = false,
              again = false,
              destroyed = false,
              // Waiting for the live save to take this cursor along
              // (lib/cursor-ride.ts), and when the next send is due.
              riding = false,
              due = Infinity,
              last = "";
            const liveKey = `guest:${scope.pageId}:${scope.rowId || ""}`;
            const show = (peers: CursorPeer[]) => {
              if (destroyed || view.isDestroyed) return;
              view.dispatch(
                view.state.tr.setMeta(
                  key,
                  peers.map((p) => ({ ...p, deadline: Date.now() + Math.min(CURSOR_LEASE_MS, p.expiresInMs) })),
                ),
              );
            };
            const presence = () => ({
              clientId: scope.clientId,
              text: view.hasFocus()
                ? toTextCursor(view.state.doc, view.state.selection.anchor, view.state.selection.head)
                : null,
            });
            const later = (delay: number, force = false) => {
              clearTimeout(timer);
              due = Date.now() + delay;
              timer = setTimeout(() => void send(force), delay);
            };
            const finish = () => {
              sending = false;
              if (again) {
                again = false;
                void send();
              }
            };
            const send = async (force = false) => {
              due = Infinity;
              if (sending) {
                again = true;
                return;
              }
              // A save is about to go out: the cursor goes along with it,
              // alone only if that save does not take it.
              riding = !force && savePending(scope.clientId);
              if (riding) return later(RIDE_FALLBACK_MS, true);
              sending = true;
              try {
                const response = await fetch(`/api/share/${scope.token}`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "presence", pageId: scope.pageId, rowId: scope.rowId, ...presence() }),
                });
                if (response.ok) show(((await response.json()) as { peers: CursorPeer[] }).peers);
              } catch {
                /* The next move or heartbeat tries again. */
              } finally {
                finish();
              }
            };
            const schedule = (delay = 60) => later(delay);
            const unride = registerRider(scope.clientId, () => {
              if (destroyed || sending || !(riding || due <= Date.now() + RIDE_WINDOW_MS)) return null;
              clearTimeout(timer);
              due = Infinity;
              riding = false;
              sending = true;
              return {
                presence: presence(),
                done(peers) {
                  if (destroyed) return;
                  if (peers) return (show(peers), finish());
                  // Not taken by the server: it goes alone at once.
                  sending = again = false;
                  void send(true);
                },
              };
            });
            const ping = (event: Event) => {
              if ((event as CustomEvent<string>).detail === liveKey) schedule(0);
            };
            // Heartbeat keeps the cursor alive for the others and expires theirs.
            const heartbeat = setInterval(() => {
              if (!document.hidden) void send();
            }, 5000);
            window.addEventListener("flowplan:presence", ping);
            view.dom.addEventListener("focusin", () => schedule(0));
            view.dom.addEventListener("focusout", () => schedule(0));
            schedule(0);
            // Carets of others glide to where they moved (lib/motion.ts).
            const carets = new Map<string, Point>();
            let frame = 0;
            return {
              update() {
                cancelAnimationFrame(frame);
                frame = requestAnimationFrame(() => followCarets(view.dom as HTMLElement, carets));
                const next = JSON.stringify([view.state.selection.anchor, view.state.selection.head, view.hasFocus()]);
                if (next !== last) {
                  last = next;
                  schedule();
                }
              },
              destroy() {
                destroyed = true;
                unride();
                cancelAnimationFrame(frame);
                clearTimeout(timer);
                clearInterval(heartbeat);
                window.removeEventListener("flowplan:presence", ping);
                void fetch(`/api/share/${scope.token}`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "presence", pageId: scope.pageId, rowId: scope.rowId, clientId: scope.clientId, text: null }),
                  keepalive: true,
                }).catch(() => {});
              },
            };
          },
        }),
      ];
    },
  });
}
