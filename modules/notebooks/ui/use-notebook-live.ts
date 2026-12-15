"use client";
// Presenting a notebook to the others who have it open, over the channel
// of the whiteboards' live cursors (modules/whiteboards/whiteboard-presence.ts: in memory,
// server-sent events, the cluster bus) – no service of its own. The
// presenter sends the sheet shown, the pointer on it (sheet points), whether
// the laser or the fading marker is on, and since when they present; the
// others see "Folgen" and, following, that sheet and that pointer. Readers
// follow too. Only cursors that present are taken; everyone else's pointer
// never leaves their device.
import { useCallback, useMemo, useRef, useState } from "react";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { api } from "@/modules/ui/ui/ui";

export type LivePoint = { x: number; y: number; laser?: boolean; mark?: boolean };
export type Presenter = { userId: string; name: string; sheet: string; since: number; point: LivePoint | null; at: number };
type Cursor = { userId: string; name: string; x: number; y: number; laser?: boolean; mark?: boolean; sheet?: string; present?: number };

// A pointer that does not point (the presenter's hand left the sheet).
const AWAY = -1;

export function useNotebookLive(pageId: string, enabled = true) {
  const session = useMemo(() => ({ pageId, enabled }), [pageId, enabled]);
  const [snapshot, setSnapshot] = useState({ session, presenters: new Array<Presenter>() });
  // Points of the presenters as they come (laser trails, the marker).
  const listeners = useRef(new Set<(p: Presenter) => void>());
  useSubscription(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const known = new Map<string, Presenter>();
    const publish = () => setSnapshot({ session, presenters: [...known.values()].sort((a, b) => b.since - a.since) });
    const take = (c: Cursor) => {
      if (!c.present || !c.sheet) {
        if (known.delete(c.userId)) publish();
        return;
      }
      const away = c.x === AWAY && c.y === AWAY;
      const point = away ? null : { x: c.x, y: c.y, laser: !!c.laser, mark: !!c.mark };
      const before = known.get(c.userId);
      const next = { userId: c.userId, name: c.name, sheet: c.sheet, since: c.present, point, at: Date.now() };
      known.set(c.userId, next);
      for (const l of listeners.current) l(next);
      if (!before || before.sheet !== next.sheet || before.since !== next.since || !!before.point !== !!next.point) publish();
    };
    let source: EventSource | null = null,
      poll: ReturnType<typeof setInterval> | null = null,
      failures = 0;
    const url = `/api/whiteboards/${session.pageId}/cursors`;
    let reading = false;
    const startPolling = () => {
      if (poll || signal.aborted) return;
      poll = setInterval(async () => {
        if (reading || signal.aborted || document.visibilityState !== "visible") return;
        reading = true;
        const refresh = async () => {
          try {
            const list = await api<Cursor[]>(url, undefined, {}, signal);
            if (signal.aborted) return;
            const ids = new Set(list.map((c) => c.userId));
            for (const key of known.keys()) if (!ids.has(key)) known.delete(key);
            list.forEach(take);
            publish();
          } catch {
            if (!signal.aborted) console.warn("Notebook presenters could not be refreshed");
          }
        };
        await refresh().finally(() => {
          reading = false;
        });
      }, 1500);
    };
    if (session.enabled && globalThis.EventSource) {
      source = new EventSource(url);
      source.onmessage = (event) => {
        if (signal.aborted || poll) return;
        failures = 0;
        let data: { type: "snapshot"; cursors: Cursor[] } | ({ type: "cursor" } & Cursor) | { type: "leave"; userId: string };
        try {
          data = JSON.parse(event.data);
        } catch {
          console.warn("Invalid notebook cursor event");
          return;
        }
        if (data.type === "snapshot") {
          known.clear();
          (data.cursors || []).forEach(take);
          publish();
        } else if (data.type === "cursor") take(data);
        else if (data.type === "leave" && data.userId && known.delete(data.userId)) publish();
      };
      source.onerror = () => {
        failures += 1;
        if (failures >= 3) {
          source?.close();
          startPolling();
        }
      };
    } else if (session.enabled) startPolling();
    // A presenter who stopped sending (closed the lid) goes after a while.
    const sweep = session.enabled ? setInterval(() => {
      const now = Date.now();
      let changed = false;
      for (const [key, p] of known)
        if (now - p.at > 20_000) {
          known.delete(key);
          changed = true;
        }
      if (changed) publish();
    }, 5000) : undefined;
    return () => {
      controller.abort();
      source?.close();
      if (poll) clearInterval(poll);
      clearInterval(sweep);
    };
  }, [session]);
  const onPoint = useCallback((listener: (p: Presenter) => void) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);
  return { presenters: snapshot.session === session ? snapshot.presenters : [], onPoint };
}

// The presenter's side: the state goes out up to ~15 times a second, and
// every few seconds while nothing changes (those who open the notebook
// later, the server forgetting quiet cursors after 15 s).
export function usePresenting(pageId: string, state: { sheet: string; since: number } | null) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const last = useRef(0);
  const point = useRef<LivePoint | null>(null);
  const sheet = state?.sheet;
  const since = state?.since;
  const post = useCallback(async (body: (LivePoint & { sheet: string; present: number }) | null) => {
    const response = await fetch(`/api/whiteboards/${pageId}/cursor`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      keepalive: body === null,
    });
    if (!response.ok) console.warn("Notebook cursor update was refused");
  }, [pageId]);
  const sendNow = useCallback(() => {
    if (sheet === undefined || since === undefined || timer.current !== null) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      last.current = Date.now();
      const p = point.current;
      post({
        x: p ? Math.round(p.x) : AWAY,
        y: p ? Math.round(p.y) : AWAY,
        ...(!!p?.laser && { laser: true }),
        ...(!!p?.mark && { mark: true }),
        sheet,
        present: since,
      }).catch(() => console.warn("Notebook pointer could not be sent"));
    }, Math.max(0, 66 - (Date.now() - last.current)));
  }, [post, sheet, since]);
  const send = useRef<(() => void) | null>(null);
  useLayoutSync(() => {
    send.current = sheet === undefined ? null : sendNow;
    return () => {
      send.current = null;
    };
  }, [sendNow, sheet]);
  const move = useCallback((next: LivePoint | null) => {
    if (!send.current) return;
    point.current = next;
    send.current();
  }, []);
  useSubscription(() => {
    sendNow();
    const beat = sheet === undefined ? undefined : setInterval(sendNow, 4000);
    return () => {
      clearInterval(beat);
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [sheet, sendNow]);
  const presenting = !!state;
  useSubscription(() => {
    const leave = () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
      point.current = null;
      last.current = 0;
      post(null).catch(() => console.warn("Notebook presentation could not be ended"));
    };
    if (presenting) window.addEventListener("pagehide", leave);
    return () => {
      if (!presenting) return;
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [presenting, post]);
  return { move };
}
