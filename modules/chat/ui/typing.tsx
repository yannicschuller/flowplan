"use client";
// "Olga schreibt …" under a conversation and in a thread (#951,
// modules/chat/chat-typing.ts): the writing tab tells the server (throttled, a stop
// on sending, emptying or leaving the field), the reading tabs hear it over
// the live channel (CHAT_TYPING_EVENT) and show the names they know.
import { useCallback, useRef, useState } from "react";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useSubscription } from "@/modules/ui/ui/effects";
import { isTransient } from "@/modules/ui/ui/ui";
import { useT } from "@/modules/i18n/ui/i18n";
import { CHAT_TYPING_EVENT } from "@/modules/ui/ui/use-workspace-signals";
import type { LiveTyping } from "@/modules/ui/ui/workspace-live";
import { applyTyping, typersIn, typingLine, TypingThrottle, type TypingEntry } from "@/modules/chat/chat-typing-client";

function typingFailed(cause: unknown) {
  if (cause instanceof Error && cause.name === "AbortError") return;
  if (!isTransient(cause)) console.warn("Typing update failed");
}

async function sendTyping(channelId: string, threadId: string | null, on: boolean) {
  const response = await fetch("/api/command", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "chat.typing", channelId, threadId, on }),
    keepalive: !on,
  });
  if (!response.ok) throw new Error(String(response.status));
}

export function useTypingSender(channelId: string, threadId: string | null, enabled: boolean) {
  const sender = useRef<((active: boolean) => void) | null>(null);
  useSubscription(() => {
    const throttle = new TypingThrottle();
    const say = (active: boolean) => {
      if (!enabled) return;
      const step = throttle.next(active, Date.now());
      if (step) sendTyping(channelId, threadId, step === "start").catch(typingFailed);
    };
    sender.current = say;
    return () => {
      sender.current = null;
      say(false);
    };
  }, [channelId, threadId, enabled]);
  return useCallback((active: boolean) => sender.current?.(active), []);
}

type Typers = { channelId: string; me: string; entries: TypingEntry[] };

export function useTypers(channelId: string, threadId: string | null, me: string) {
  const [state, setState] = useState<Typers>({ channelId, me, entries: [] });
  if (state.channelId !== channelId || state.me !== me) setState({ channelId, me, entries: [] });
  const { entries } = state;
  const changed = useRef<Set<string> | null>(null);
  const snapshot = useCallback(async (signal: AbortSignal) => {
    changed.current = new Set();
    const response = await fetch(`/api/chat/typing?channel=${encodeURIComponent(channelId)}`, { cache: "no-store", signal });
    if (!response.ok) return [];
    const data: { typing?: { userId: string; threadId: string | null }[] } = await response.json();
    return data?.typing?.filter((t) => t.userId !== me) ?? [];
  }, [channelId, me]);
  useAbortableTask(snapshot, {
    onSuccess(typing) {
      const initial = typing.filter((t) => !changed.current?.has(`${t.userId}:${t.threadId}`));
      changed.current = null;
      const now = Date.now();
      setState((s) => ({ ...s, entries: initial.reduce((list, t) => applyTyping(list, { user: t.userId, thread: t.threadId }, now), s.entries) }));
    },
    onError(error) {
      changed.current = null;
      typingFailed(error);
    },
  });
  useWindowListener(CHAT_TYPING_EVENT, (e) => {
    const event: LiveTyping | null = e instanceof CustomEvent ? e.detail : null;
    if (event?.chat !== channelId || event.user === me) return;
    changed.current?.add(`${event.user}:${event.thread}`);
    const now = Date.now();
    setState((s) => ({ ...s, entries: applyTyping(s.entries, event, now) }));
  });

  useSubscription(() => {
    const next = Math.min(...entries.map((e) => e.until)) - Date.now();
    const timer = entries.length ? window.setTimeout(() => {
      const at = Date.now();
      setState((s) => ({ ...s, entries: s.entries.filter((e) => e.until > at) }));
    }, Math.max(50, next + 10)) : undefined;
    return () => window.clearTimeout(timer);
  }, [entries]);
  return typersIn(entries, threadId, me, Date.now());
}

// The line itself; empty (but in place, for screen readers) while nobody writes.
export function TypingLine({ ids, people }: { ids: readonly string[]; people: ReadonlyMap<string, string> }) {
  const t = useT();
  const names = ids.map((id) => people.get(id) ?? t("Jemand", "Someone"));
  return (
    <p className="muted m-0 min-h-body-line truncate px-5 py-0 text-xs leading-[1.4]" aria-live="polite" data-chat-typing>
      {typingLine(names, t)}
    </p>
  );
}
