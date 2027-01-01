"use client";
// What the workspace's live signal (components/workspace-live.ts) means for
// an open tab (#383): the bootstrap again when the tree, the permissions,
// the notifications or the person's own settings (#945) changed, the open page again when it changed, both
// after (re)connecting – something may have been missed meanwhile. A tab
// that is hidden only notes what it missed and fetches it when shown.
// Returns whether signals arrive (then the timed refresh is a safety net).
// `notified` hears of every change of the notifications at once, hidden
// or not (the sound for new ones, components/use-notification-sound-alerts.ts).
import { useEffect, useRef, useState, type RefObject } from "react";
import { FLOWLET_LIVE_EVENT } from "./flowlet-live-event";
import { followWorkspace, type LiveEvent, type LiveHandlers } from "./workspace-live";

// The timed refresh with the live signal, and without it (as before).
export const LIVE_REFRESH_MS = 60_000;
export const POLL_REFRESH_MS = 10_000;
// With the live signal the open page alone is asked for this often: it
// keeps the person among those who have the page open (45 s,
// lib/page-presence.ts) and is a kept 304 while nothing changed
// (lib/kept-answers.ts).
export const PRESENCE_REFRESH_MS = 30_000;

export type Wanted = { boot: boolean; page: boolean };
// The chat's signal in the tab: detail is the ids of the conversations that
// changed, null for "maybe all" (after a reconnect), or none at all: signals
// arrive from here on, and what was loaded just before may lack a message.
export const CHAT_CHANGED_EVENT = "flowplan:chat-changed";
// Someone writes in a conversation (#951): detail is the live event
// (components/workspace-live.ts LiveTyping).
export const CHAT_TYPING_EVENT = "flowplan:chat-typing";
// What a message asks this tab to fetch (null: nothing). Exported for tests.
// `linked`: the databases the open page's relations point to – their records
// come with the page (the choice of a relation, titles, rollups).
export function wantedFor(event: LiveEvent, openPageId: string | null, linked: readonly string[] = []): Wanted | null {
  if (event.type === "ready") return { boot: true, page: true };
  if (event.type === "ring" || event.type === "ring-stop" || event.type === "typing" || event.type === "flowlet") return null;
  // "profile" (#945): the person's own settings changed in another tab or
  // app – the bootstrap carries them.
  const boot = event.parts.includes("tree") || event.parts.includes("notifications") || event.parts.includes("profile");
  const page = !!openPageId && event.parts.includes("pages") && !!event.pages?.some((id) => id === openPageId || linked.includes(id));
  return boot || page ? { boot, page } : null;
}
// Many tabs get the same signal at once: the sidebar is fetched after a
// short random wait, so they do not all ask in the same instant; a change
// of the open page comes quicker.
const spread = (wanted: Wanted) => Math.random() * (wanted.boot ? 1000 : 250);
// While a workspace is busy (records edited every second), signals come
// all the time: the bootstrap is fetched at most every BOOT_GAP_MS – never
// more often than the timed refresh did before – and the open page at most
// every PAGE_GAP_MS (half the timed refresh before: a busy database is
// built anew for every viewer). The first change after a quiet time comes
// at once.
export const BOOT_GAP_MS = 10_000;
// A refresh dropped because another page was just being opened is asked for
// again after this long, until it goes through: lost, the page list stayed
// old until the timed refresh.
export const DROPPED_RETRY_MS = 400;
export const PAGE_GAP_MS = 5_000;
// When the first part of `wanted` may be fetched, given when each part was
// fetched last.
export function nextAllowed(wanted: Wanted, last: { boot: number; page: number }) {
  return Math.min(wanted.boot ? last.boot + BOOT_GAP_MS : Infinity, wanted.page ? last.page + PAGE_GAP_MS : Infinity);
}

// A page opened from the offline copy hears from the service worker once the
// server answers (public/sw.js): until then it shows the copy.
function onServerAnswer(run: () => void) {
  const worker = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  const heard = (event: MessageEvent) => {
    if (event.data?.type === "flowplan-answered") run();
  };
  worker?.addEventListener("message", heard);
  worker?.controller?.postMessage({ type: "flowplan-start" });
  return () => worker?.removeEventListener("message", heard);
}

export function useWorkspaceSignals(
  userId: string,
  workspaceId: string,
  openPage: RefObject<string | null>,
  // Answers `false` when the bootstrap was dropped for an opening page.
  refresh: (only: { boot?: boolean; page?: boolean }) => Promise<unknown>,
  notified?: RefObject<() => void>,
  // false while the tab is signed out (the banner): no stream then.
  enabled = true,
  linked?: RefObject<readonly string[]>,
) {
  const [live, setLive] = useState(false);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    if (!enabled) return;
    // What waits: for the timer below, or for the tab to be shown.
    let pending: Wanted | null = null,
      timer: number | null = null,
      running = false,
      stopped = false;
    const last = { boot: -Infinity, page: -Infinity };
    const schedule = (delay: number) => {
      if (timer === null) timer = window.setTimeout(run, Math.max(0, delay));
    };
    const run = () => {
      timer = null;
      if (!pending || document.visibilityState === "hidden") return;
      if (running) return schedule(200);
      const now = Date.now();
      // What may go now; the rest waits for its gap.
      const boot = pending.boot && now >= last.boot + BOOT_GAP_MS,
        page = pending.page && now >= last.page + PAGE_GAP_MS;
      if (!boot && !page) return schedule(nextAllowed(pending, last) - now);
      const wanted = { boot, page };
      pending = pending.boot && !boot ? { boot: true, page: false } : pending.page && !page ? { boot: false, page: true } : null;
      running = true;
      const before = last.boot;
      if (boot) last.boot = now;
      if (page) last.page = now;
      if (pending) schedule(nextAllowed(pending, last) - now);
      void refreshRef
        .current(wanted)
        .catch(() => {})
        .then((done) => {
          running = false;
          if (done !== false || !boot || stopped) return;
          last.boot = before;
          pending = { boot: true, page: pending?.page ?? false };
          schedule(DROPPED_RETRY_MS);
        });
    };
    const want = (wanted: Wanted) => {
      pending = pending ? { boot: pending.boot || wanted.boot, page: pending.page || wanted.page } : wanted;
      if (document.visibilityState === "hidden") return;
      schedule(Math.max(spread(wanted), nextAllowed(pending, last) - Date.now()));
    };
    const shown = () => {
      if (document.visibilityState !== "hidden" && pending && timer === null) run();
    };
    document.addEventListener("visibilitychange", shown);
    let first = true,
      on = false;
    const handlers: LiveHandlers = {
      message: (event) => {
        // The first "ready" is the start: the tab has just loaded everything.
        if (event.type === "ready" && first) {
          first = false;
          return;
        }
        // Calls (#952): the page's "Anruf läuft" asks again; a ring shows.
        if (event.type === "ring") {
          window.dispatchEvent(new CustomEvent("flowplan:call-ring", { detail: event }));
          return;
        }
        // "… schreibt" in the chat (components/chat/typing.tsx).
        if (event.type === "typing") {
          window.dispatchEvent(new CustomEvent(CHAT_TYPING_EVENT, { detail: event }));
          return;
        }
        // A Flowlet's live message (#1318, components/flowlet-live.ts).
        if (event.type === "flowlet") {
          window.dispatchEvent(new CustomEvent(FLOWLET_LIVE_EVENT, { detail: event }));
          return;
        }
        // Answered on another device: the ring stops here.
        if (event.type === "ring-stop") {
          window.dispatchEvent(new CustomEvent("flowplan:call-ring-stop", { detail: event }));
          return;
        }
        if (event.type === "ready" || event.parts.includes("calls"))
          window.dispatchEvent(new CustomEvent("flowplan:calls-changed", { detail: event.type === "changed" ? (event.calls ?? []) : null }));
        if (event.type === "ready" || event.parts.includes("notifications")) notified?.current?.();
        // Pages or the tree changed (or a reconnect may have missed it): the
        // query blocks of the open page refresh (#808, components/query-block-view.tsx).
        // live lists of the open page refresh (the sub-page and "recently
        // updated" blocks, #807, components/page-blocks-view.tsx).
        if (event.type === "ready" || event.parts.includes("tree") || event.parts.includes("pages"))
          window.dispatchEvent(new CustomEvent("flowplan:workspace-changed", { detail: event.type === "changed" ? (event.pages ?? []) : [] }));
        // The chat (#951, components/chat/): the conversations named, or
        // all of them after (re)connecting.
        if (event.type === "ready" || event.parts.includes("chat"))
          window.dispatchEvent(new CustomEvent(CHAT_CHANGED_EVENT, { detail: event.type === "changed" ? (event.chats ?? []) : null }));
        const wanted = wantedFor(event, openPage.current, linked?.current);
        if (wanted) want(wanted);
      },
      state: (arriving) => {
        // Once, a "ready" later on says it itself. A tab that listens to
        // another one's stream hears no "ready" at its start.
        if (arriving && !on && first) window.dispatchEvent(new CustomEvent(CHAT_CHANGED_EVENT, { detail: [] }));
        on = arriving;
        setLive(arriving);
      },
    };
    const stop = followWorkspace(userId, workspaceId, handlers);
    // As after a reconnect.
    const stopAnswer = onServerAnswer(() => {
      first = false;
      handlers.message({ type: "ready" });
    });
    return () => {
      stopped = true;
      stop();
      stopAnswer();
      document.removeEventListener("visibilitychange", shown);
      if (timer !== null) window.clearTimeout(timer);
      setLive(false);
    };
  }, [userId, workspaceId, openPage, notified, enabled, linked]);
  return live;
}
