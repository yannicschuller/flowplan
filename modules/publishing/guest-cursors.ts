// Cursors in the guest editor of an edit link: the guest's position goes
// out as text address, members and other guests come back the same way
// (modules/publishing/share-presence.ts). Rendering is shared with collaboration-cursors.
import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { DecorationSet } from "@tiptap/pm/view";
import { decorations, type Peer } from "@/modules/editor-kit/collaboration-cursors";
import { toTextCursor } from "@/modules/editor-kit/text-anchors";
import { followCarets, type Point } from "@/modules/ui/motion";
import { leaseDeadline, type CursorPeer } from "@/modules/document-model/cursor-protocol";
import { guestPresenceKey, PRESENCE_EVENT } from "@/modules/editor-kit/live-state";
import { registerRider, RIDE_FALLBACK_MS, RIDE_WINDOW_MS, savePending } from "@/modules/editor-kit/cursor-ride";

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
              // (modules/editor-kit/cursor-ride.ts), and when the next send is due.
              riding = false,
              due = Infinity,
              last = "";
            const liveKey = guestPresenceKey(scope.pageId, scope.rowId);
            const show = (peers: CursorPeer[]) => {
              if (destroyed || view.isDestroyed) return;
              view.dispatch(
                view.state.tr.setMeta(
                  key,
                  peers.map((p) => ({ ...p, deadline: leaseDeadline(p.expiresInMs) })),
                ),
              );
            };
            const presence = () => ({
              clientId: scope.clientId,
              text: view.hasFocus()
                ? toTextCursor(view.state.doc, view.state.selection.anchor, view.state.selection.head)
                : null,
            });
            const reportSendFailure = () => console.debug("Guest cursor update failed");
            const later = (delay: number, force = false) => {
              clearTimeout(timer);
              due = Date.now() + delay;
              timer = setTimeout(() => send(force).catch(reportSendFailure), delay);
            };
            const finish = () => {
              sending = false;
              if (again) {
                again = false;
                send().catch(reportSendFailure);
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
                if (response.ok) {
                  const data: { peers: CursorPeer[] } = await response.json();
                  show(data.peers);
                }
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
                  send(true).catch(reportSendFailure);
                },
              };
            });
            const ping = (event: Event) => {
              if ("detail" in event && event.detail === liveKey) schedule(0);
            };
            // Heartbeat keeps the cursor alive for the others and expires theirs.
            const heartbeat = setInterval(() => {
              if (!document.hidden) send().catch(reportSendFailure);
            }, 5000);
            window.addEventListener(PRESENCE_EVENT, ping);
            view.dom.addEventListener("focusin", () => schedule(0));
            view.dom.addEventListener("focusout", () => schedule(0));
            schedule(0);
            // Carets of others glide to where they moved (modules/ui/motion.ts).
            const carets = new Map<string, Point>();
            let frame = 0;
            return {
              update() {
                cancelAnimationFrame(frame);
                frame = requestAnimationFrame(() => followCarets(view.dom, carets));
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
                window.removeEventListener(PRESENCE_EVENT, ping);
                fetch(`/api/share/${scope.token}`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ action: "presence", pageId: scope.pageId, rowId: scope.rowId, clientId: scope.clientId, text: null }),
                  keepalive: true,
                }).catch(reportSendFailure);
              },
            };
          },
        }),
      ];
    },
  });
}
