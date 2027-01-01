"use client";
// A thread's messages: opened at the newest reply (or the linked one), and
// the end stays in view while one is there – with a reply that comes, a
// picture that gets its height, the on-screen keyboard.
import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { scrollToMessage } from "@/lib/chat-client";
import { useMessageKeys } from "./message-keys";

export function ThreadMessages({ label, live, last, writing, goal, children }: {
  label: string;
  // Off while the thread fills up: only replies that come are read out.
  live: "polite" | "off";
  // The newest reply once the thread is loaded; `writing`: one's own, just sent.
  last: string | null;
  writing: boolean;
  goal: string | null;
  children: ReactNode;
}) {
  const list = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const lastTop = useRef(0);
  const placed = useRef(false);
  const { ref: keys, onKeyDown } = useMessageKeys();
  const hold = useCallback(
    (box: HTMLDivElement) => {
      list.current = box;
      const stop = keys(box);
      return () => {
        list.current = null;
        stop?.();
      };
    },
    [keys],
  );
  useLayoutEffect(() => {
    const box = list.current;
    if (!box || !last) return;
    const linked = !placed.current && goal ? box.querySelector<HTMLElement>(`[data-chat-message="${goal}"]`) : null;
    placed.current = true;
    if (linked) {
      box.scrollTop += scrollToMessage(box.getBoundingClientRect(), linked.getBoundingClientRect(), null, true);
      atEnd.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
    } else {
      if (writing) atEnd.current = true;
      if (atEnd.current) box.scrollTop = box.scrollHeight;
    }
    lastTop.current = box.scrollTop;
  }, [last, writing, goal]);
  useEffect(() => {
    const box = list.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (!atEnd.current) return;
      box.scrollTop = box.scrollHeight;
      lastTop.current = box.scrollTop;
    });
    observer.observe(box);
    for (const child of box.children) observer.observe(child);
    return () => observer.disconnect();
  }, [last]);
  return (
    <div
      className="chat-messages chat-thread-messages"
      ref={hold}
      role="log"
      aria-live={live}
      aria-relevant="additions"
      aria-label={label}
      onKeyDown={onKeyDown}
      onScroll={(e) => {
        const box = e.currentTarget;
        const near = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
        // Only scrolling up leaves the end, as in the conversation.
        if (!near && atEnd.current && box.scrollTop >= lastTop.current) box.scrollTop = box.scrollHeight;
        else atEnd.current = near;
        lastTop.current = box.scrollTop;
      }}
    >
      {children}
    </div>
  );
}
