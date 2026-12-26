"use client";
// What the presentation (present.tsx) and the presenter's window
// (presenter.tsx, /presenter?slides=<id>) say to each other over a
// BroadcastChannel of this browser. The presentation says after every change
// what is on the screen; the other window only shows that and asks to go on.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { newId } from "./model";
import type { Deck, Layout, Slide } from "./model";

export type Face = { family: string; src: string; weight?: number; italic?: boolean };
type Page = { slide: Slide; layout?: Layout; number: number };
export type Shown = {
  deck: Pick<Deck, "w" | "h">;
  pt: number;
  // The place among the slides that are shown, from 0.
  at: number;
  count: number;
  now: Page;
  next: Page | null;
  ended: boolean;
  // Whether the presentation fills its screen.
  full: boolean;
  startedAt: number;
  // The pictures of both slides by the name the deck uses for them.
  pictures: Record<string, string>;
};
type Said = { type: "hello" } | { type: "show"; shown: Shown } | { type: "fonts"; fonts: Face[] } | { type: "bye" } | { type: "gone" } | { type: "ask"; ask: Ask };
export type Ask = "next" | "back" | "first" | "last" | "end" | "reset";
export type PresenterMessage = Said;
export const presenterChannel = (id: string) => `flowplan-slides-${id}`;

// Has to happen in the click itself, or the browser refuses it. The answer
// is no proof: Flowplan's desktop app opens the window but gives no handle.
export function openPresenter(id: string): boolean {
  try {
    const view = window.open(`/presenter?slides=${encodeURIComponent(id)}`, "flowplan-presenter", "popup,width=1100,height=720");
    return !!view && !view.closed;
  } catch {
    return false;
  }
}
export const presenterId = newId;

// The pictures a slide with its layout shows.
export function picturesOf(pages: (Page | null)[], url: (key: string) => string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const page of pages)
    for (const m of JSON.stringify(page && [page.slide, page.layout?.bg, page.layout?.back]).matchAll(/"src2":"((?:[^"\\]|\\.)*)"|url\((b:[^)"\\]*)\)/g)) {
      const key = m[1] ?? m[2],
        found = url(key);
      if (found) out[key] = found;
    }
  return out;
}

// "opening" until the window answers; "refused" when there was no window and
// no answer came.
export type LinkState = "off" | "opening" | "open" | "refused";
const PATIENCE = 4000;
export function usePresenterLink(started: { id: string; opened: boolean } | null, shown: Shown, fonts: Face[], onAsk: (ask: Ask) => void) {
  const [id] = useState(() => started?.id ?? presenterId());
  const [state, setState] = useState<LinkState>(started ? "opening" : "off");
  const [opened, setOpened] = useState(!!started?.opened);
  const channel = useRef<BroadcastChannel | null>(null),
    now = useRef({ shown, fonts, onAsk });
  useLayoutEffect(() => {
    now.current = { shown, fonts, onAsk };
  });
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const bc = new BroadcastChannel(presenterChannel(id));
    const say = (said: Said) => bc.postMessage(said);
    channel.current = bc;
    bc.onmessage = ({ data }: MessageEvent<Said>) => {
      if (data.type === "hello") {
        say({ type: "fonts", fonts: now.current.fonts });
        say({ type: "show", shown: now.current.shown });
        setState("open");
      } else if (data.type === "gone") setState("off");
      else if (data.type === "ask") now.current.onAsk(data.ask);
    };
    const bye = () => say({ type: "bye" });
    window.addEventListener("pagehide", bye);
    return () => {
      window.removeEventListener("pagehide", bye);
      bye();
      bc.close();
      channel.current = null;
    };
  }, [id]);
  useEffect(() => {
    if (state === "open") channel.current?.postMessage({ type: "show", shown } satisfies Said);
  }, [state, shown]);
  useEffect(() => {
    if (state !== "opening" || opened) return;
    const timer = setTimeout(() => setState("refused"), PATIENCE);
    return () => clearTimeout(timer);
  }, [state, opened]);
  const open = useCallback(() => {
    setOpened(openPresenter(id));
    setState((s) => (s === "open" ? s : "opening"));
  }, [id]);
  return { state, open, dismiss: useCallback(() => setState((s) => (s === "refused" ? "off" : s)), []) };
}
