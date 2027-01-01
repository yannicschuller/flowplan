"use client";
// "Olga schreibt …" under a conversation and in a thread (#951,
// lib/chat-typing.ts): the writing tab tells the server (throttled, a stop
// on sending, emptying or leaving the field), the reading tabs hear it over
// the live channel (CHAT_TYPING_EVENT) and show the names they know.
import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { CHAT_TYPING_EVENT } from "../use-workspace-signals";
import type { LiveTyping } from "../workspace-live";
import { applyTyping, typersIn, typingLine, TypingThrottle, type TypingEntry } from "@/lib/chat-typing-client";

// The writing side: call it with whether the field has text after each
// change (true) and on sending or leaving it (false). Sends nothing while
// `enabled` is false (no rights, encrypted space still locked).
export function useTypingSender(channelId: string, threadId: string | null, enabled: boolean) {
  const throttle = useRef(new TypingThrottle());
  const place = useRef({ channelId, threadId, enabled });
  const say = useCallback((on: boolean, where = place.current) => {
    if (!where.enabled) return;
    void fetch("/api/command", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "chat.typing", channelId: where.channelId, threadId: where.threadId, on }),
      keepalive: !on,
    }).catch(() => {});
  }, []);
  useEffect(() => {
    place.current = { channelId, threadId, enabled };
    const here = place.current;
    // Leaving the conversation (or the thread) ends it there.
    return () => {
      if (throttle.current.next(false, Date.now()) === "stop") say(false, here);
    };
  }, [channelId, threadId, enabled, say]);
  return useCallback(
    (active: boolean) => {
      const step = throttle.current.next(active, Date.now());
      if (step) say(step === "start");
    },
    [say],
  );
}

// The reading side: who writes in the conversation (threadId null) or in
// that thread, not oneself.
export function useTypers(channelId: string, threadId: string | null, me: string) {
  const [entries, setEntries] = useState<TypingEntry[]>([]);
  useEffect(() => {
    setEntries([]);
    let alive = true;
    // Someone may be writing already.
    void fetch(`/api/chat/typing?channel=${encodeURIComponent(channelId)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { typing?: { userId: string; threadId: string | null }[] } | null) => {
        if (!alive || !data?.typing) return;
        const now = Date.now();
        setEntries((list) => data.typing!.reduce((acc, t) => applyTyping(acc, { user: t.userId, thread: t.threadId }, now), list));
      })
      .catch(() => {});
    const heard = (e: Event) => {
      const event = (e as CustomEvent<LiveTyping>).detail;
      if (event?.chat !== channelId) return;
      setEntries((list) => applyTyping(list, event, Date.now()));
    };
    window.addEventListener(CHAT_TYPING_EVENT, heard);
    return () => {
      alive = false;
      window.removeEventListener(CHAT_TYPING_EVENT, heard);
    };
  }, [channelId]);
  // The line goes when the last word is too old.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!entries.length) return;
    const next = Math.min(...entries.map((e) => e.until)) - Date.now();
    const timer = window.setTimeout(() => {
      const at = Date.now();
      setNow(at);
      setEntries((list) => list.filter((e) => e.until > at));
    }, Math.max(50, next + 10));
    return () => window.clearTimeout(timer);
  }, [entries]);
  return typersIn(entries, threadId, me, Math.max(now, Date.now()));
}

// The line itself; empty (but in place, for screen readers) while nobody
// writes. Who writes is known here alone: a word of it every few seconds
// does not draw the messages above again.
export function TypingLine({ channelId, threadId, me, people }: { channelId: string; threadId: string | null; me: string; people: ReadonlyMap<string, string> }) {
  const t = useT();
  const ids = useTypers(channelId, threadId, me);
  const names = ids.map((id) => people.get(id) ?? t("Jemand", "Someone"));
  return (
    <p className="chat-typing muted" aria-live="polite" data-chat-typing>
      {typingLine(names, t)}
    </p>
  );
}
