"use client";
// Presence and status in the chat's views (#951, lib/chat-presence.ts):
// one copy per workspace in this tab, asked for every POLL_MS while a view
// shows it (the sidebar's direct messages, member lists, the mention
// picker) and the tab is visible. Whether this tab is in use (a key, a
// click or a scroll within the last minute) is what makes one "online" for
// the others: the workspace's shell says so whatever it shows
// (components/activity-report.ts, #1103), and these requests carry it too
// (active=1) – one throttle for both. Loaded with the chat and with the
// people picker (components/people-picker.tsx).
import { useEffect, useSyncExternalStore } from "react";
import "@/app/presence.css";
import type { PersonPresence } from "@/lib/chat-presence";
import { activity, reportThroughViews, watchActivity } from "../activity-report";
import { useT } from "../i18n";
import { formatTimeOfDay } from "@/lib/clock";
import { LOCALE_TAG } from "@/lib/locale-tag";

const POLL_MS = 60_000;
// A view that comes up (the chat's screen, a conversation) asks again when
// the copy is older than this – several of them at once ask only once.
const FRESH_MS = 10_000;
// again: asked for while a request was under way – asked once more after it,
// as the answer on its way may predate what the asking view should show.
// ends: a timer for the soonest end of an automatic state ("Im Termin bis
// 15:00"), so it goes when the time is up rather than with the next round.
type Entry = { people: Record<string, PersonPresence>; users: number; timer: number | null; loading: boolean; again: boolean; at: number; ends?: number };
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let revision = 0;
const emit = () => {
  revision++;
  for (const listener of [...listeners]) listener();
};

// This tab in use (components/activity-report.ts): said with the next
// request of a view that follows the workspace, which asks at once.
reportThroughViews((workspaceId) => {
  if ((entries.get(workspaceId)?.users ?? 0) <= 0) return false;
  void load(workspaceId, true);
  return true;
});
let watching = false;
function watchInput() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  watchActivity();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    for (const workspaceId of entries.keys()) void load(workspaceId);
  });
}

async function load(workspaceId: string, now = false) {
  const entry = entries.get(workspaceId);
  if (!entry || document.visibilityState === "hidden") return;
  if (entry.loading) {
    if (now) entry.again = true;
    return;
  }
  entry.loading = true;
  try {
    const active = activity.active() ? "&active=1" : "";
    if (active) activity.sent(workspaceId);
    const response = await fetch(`/api/chat/presence?workspace=${encodeURIComponent(workspaceId)}${active}`, { cache: "no-store" });
    if (response.ok) {
      entry.people = ((await response.json()) as { people: Record<string, PersonPresence> }).people ?? {};
      entry.at = Date.now();
      watchEnds(workspaceId, entry);
      emit();
    }
  } catch {
    // Tried again with the next round.
  } finally {
    entry.loading = false;
    if (entry.again) {
      entry.again = false;
      void load(workspaceId);
    }
  }
}
function watchEnds(workspaceId: string, entry: Entry) {
  if (entry.ends !== undefined) window.clearTimeout(entry.ends);
  entry.ends = undefined;
  const ends = Object.values(entry.people).flatMap((p) => [p.until, p.out].filter((n): n is number => typeof n === "number" && n > entry.at));
  if (!ends.length) return;
  const wait = Math.min(...ends) - entry.at + 1000;
  // Further than the next round: that round sees it.
  if (wait < POLL_MS) entry.ends = window.setTimeout(() => entry.users > 0 && void load(workspaceId), wait);
}
// Asked again at once (one's own status changed).
export const refreshPresence = (workspaceId: string) => void load(workspaceId, true);

// now: the view was just opened by the person (a picker of people) and
// shows what holds now – someone's status set a moment ago included –
// rather than a copy that is only a few seconds old.
function follow(workspaceId: string, now: boolean) {
  watchInput();
  let entry = entries.get(workspaceId);
  if (!entry) entries.set(workspaceId, (entry = { people: {}, users: 0, timer: null, loading: false, again: false, at: 0 }));
  entry.users++;
  if (entry.users === 1) entry.timer = window.setInterval(() => void load(workspaceId), POLL_MS);
  if (now || Date.now() - entry.at > FRESH_MS) void load(workspaceId, now);
  return () => {
    entry.users--;
    if (entry.users <= 0 && entry.timer !== null) {
      window.clearInterval(entry.timer);
      entry.timer = null;
    }
  };
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const snapshot = () => revision;

// The people's presence in this workspace (an empty map until loaded).
// null: nothing to follow. `fresh`: asked anew when the view mounts (see
// follow).
export function usePresence(workspaceId: string | null, { fresh = false }: { fresh?: boolean } = {}): Readonly<Record<string, PersonPresence>> {
  useSyncExternalStore(subscribe, snapshot, () => 0);
  useEffect(() => (workspaceId ? follow(workspaceId, fresh) : undefined), [workspaceId, fresh]);
  return (workspaceId && entries.get(workspaceId)?.people) || NONE;
}
const NONE: Readonly<Record<string, PersonPresence>> = {};

// When an automatic state ends: a time today, else the day (and the time
// unless it ends at midnight – an all-day absence: its last day).
export function endText(until: number, now = Date.now(), tag = LOCALE_TAG) {
  const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
  if (sameDay(until, now)) return formatTimeOfDay(until, tag);
  const end = new Date(until);
  const midnight = end.getHours() === 0 && end.getMinutes() === 0;
  const day = new Intl.DateTimeFormat(tag, { weekday: "short", day: "numeric", month: "short" }).format(midnight ? until - 1 : until);
  return midnight ? day : `${day}, ${formatTimeOfDay(until, tag)}`;
}

// What a person's dot says, in words.
export function usePresenceWords() {
  const t = useT();
  return (p: PersonPresence | undefined) => {
    if (!p) return t("Offline", "Offline");
    const parts = [
      p.call
        ? t("Im Anruf", "In a call")
        : p.out
          ? t(`Abwesend bis ${endText(p.out)}`, `Away until ${endText(p.out)}`)
          : p.meeting
            ? p.until
              ? t(`Im Termin bis ${endText(p.until)}`, `In a meeting until ${endText(p.until)}`)
              : t("Im Meeting", "In a meeting")
            : p.state === "online"
              ? t("Online", "Online")
              : p.state === "away"
                ? t("Abwesend", "Away")
                : t("Offline", "Offline"),
    ];
    if (p.dnd) parts.push(t("Bitte nicht stören", "Do not disturb"));
    if (p.status?.text || p.status?.emoji) parts.push([p.status.emoji, p.status.text].filter(Boolean).join(" "));
    return parts.join(" · ");
  };
}

// One person's dot and words in a header: they follow the presence
// themselves, so a round of it does not draw the view around them again.
export function PersonDot({ workspaceId, userId }: { workspaceId: string; userId: string }) {
  return <PresenceDot presence={usePresence(workspaceId)[userId]} />;
}
export function PersonPresenceLine({ workspaceId, userId, className }: { workspaceId: string; userId: string; className: string }) {
  const presence = usePresence(workspaceId)[userId];
  const words = usePresenceWords();
  return presence ? <p className={className}>{words(presence)}</p> : null;
}

// The dot next to a name (and the status's emoji, when there is one).
export function PresenceDot({ presence, withStatus = false }: { presence: PersonPresence | undefined; withStatus?: boolean }) {
  const words = usePresenceWords();
  const state = presence?.call || (presence?.meeting && !presence.out) ? "busy" : presence?.out ? "out" : (presence?.state ?? "offline");
  const label = words(presence);
  return (
    <>
      <span className={`chat-presence ${state}${presence?.dnd ? " dnd" : ""}`} role="img" aria-label={label} title={label} />
      {withStatus && presence?.status?.emoji && (
        <span className="chat-status-emoji" title={label} aria-hidden="true">
          {presence.status.emoji}
        </span>
      )}
    </>
  );
}
