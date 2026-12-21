"use client";
// Presence and status in the chat's views (#951, modules/chat/chat-presence.ts):
// one copy per workspace in this tab, asked for every POLL_MS while a view
// shows it (the sidebar's direct messages, member lists, the mention
// picker) and the tab is visible. Whether this tab is in use (a key, a
// click or a scroll within the last minute) is what makes one "online" for
// the others: the workspace's shell says so whatever it shows
// (modules/chat/ui/activity-report.ts, #1103), and these requests carry it too
// (active=1) – one throttle for both. Loaded with the chat and with the
// people picker (modules/chat/ui/people-picker.tsx).
import { useCallback, useSyncExternalStore } from "react";
import type { PersonPresence } from "@/modules/chat/chat-presence";
import { activity, reportThroughViews, watchActivity } from "./activity-report";
import { displayWeekdayDate } from "@/modules/shared/display-date";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { STATUS_EMOJI } from "./chat-classes";
import { formatTimeOfDay } from "@/modules/ui/clock";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";

const POLL_MS = 60_000;
// A view that comes up (the chat's screen, a conversation) asks again when
// the copy is older than this – several of them at once ask only once.
const FRESH_MS = 10_000;
// again: asked for while a request was under way – asked once more after it,
// as the answer on its way may predate what the asking view should show.
// ends: a timer for the soonest end of an automatic state ("Im Termin bis
// 15:00"), so it goes when the time is up rather than with the next round.
type Entry = { viewer?: string; people: Readonly<Record<string, PersonPresence>>; users: number; timer: number | null; loading: AbortController | null; again: boolean; at: number; ends?: number };
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let revision = 0;
const emit = () => {
  revision++;
  for (const listener of Array.from(listeners)) listener();
};

// This tab in use (modules/chat/ui/activity-report.ts): said with the next
// request of a view that follows the workspace, which asks at once.
reportThroughViews((workspaceId) => {
  if ((entries.get(workspaceId)?.users ?? 0) <= 0) return false;
  requestPresence(workspaceId, true);
  return true;
});
let watching = false;
function watchInput() {
  if (watching) return;
  watching = true;
  watchActivity();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    for (const workspaceId of entries.keys()) requestPresence(workspaceId);
  });
}

async function load(workspaceId: string, now = false) {
  const entry = entries.get(workspaceId);
  if (!entry?.users || document.visibilityState === "hidden") return;
  if (entry.loading) {
    if (now) entry.again = true;
    return;
  }
  const controller = new AbortController();
  entry.loading = controller;
  try {
    const active = activity.active() ? "&active=1" : "";
    if (active) activity.sent(workspaceId);
    const response = await fetch(`/api/chat/presence?workspace=${encodeURIComponent(workspaceId)}${active}`, { cache: "no-store", signal: controller.signal });
    if (response.ok) {
      const data: { people: Record<string, PersonPresence> } = await response.json();
      if (controller.signal.aborted) return;
      entry.people = data.people ?? {};
      entry.at = Date.now();
      watchEnds(workspaceId, entry);
      emit();
    }
  } catch (cause) {
    if (!controller.signal.aborted && !(cause instanceof TypeError)) console.warn("Presence refresh failed");
  } finally {
    if (entry.loading === controller) {
      entry.loading = null;
      if (entry.again) {
        entry.again = false;
        requestPresence(workspaceId);
      }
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
  if (wait < POLL_MS) entry.ends = window.setTimeout(() => entry.users > 0 && requestPresence(workspaceId), wait);
}
// Asked again at once (one's own status changed).
function requestPresence(workspaceId: string, now = false) {
  load(workspaceId, now).catch(() => console.warn("Presence refresh failed"));
}
export const refreshPresence = (workspaceId: string) => requestPresence(workspaceId, true);

// now: the view was just opened by the person (a picker of people) and
// shows what holds now – someone's status set a moment ago included –
// rather than a copy that is only a few seconds old.
function follow(workspaceId: string, now: boolean, viewer?: string) {
  watchInput();
  let entry = entries.get(workspaceId);
  if (!entry) entries.set(workspaceId, (entry = { people: {}, users: 0, timer: null, loading: null, again: false, at: 0 }));
  if (viewer && entry.viewer && entry.viewer !== viewer) {
    entry.loading?.abort();
    entry.loading = null;
    entry.again = false;
    entry.people = {};
    entry.at = 0;
    emit();
  }
  if (viewer) entry.viewer = viewer;
  entry.users++;
  if (entry.users === 1) entry.timer = window.setInterval(() => requestPresence(workspaceId), POLL_MS);
  if (now || Date.now() - entry.at > FRESH_MS) requestPresence(workspaceId, now);
  return () => {
    entry.users--;
    if (entry.users <= 0 && entry.timer !== null) {
      window.clearInterval(entry.timer);
      entry.timer = null;
    }
  };
}
const snapshot = () => revision;

// The people's presence in this workspace (an empty map until loaded).
// null: nothing to follow. `fresh`: asked anew when the view mounts (see
// follow).
export function usePresence(workspaceId: string | null, { fresh = false, viewer }: { fresh?: boolean; viewer?: string } = {}) {
  const subscribe = useCallback((listener: () => void) => {
    listeners.add(listener);
    const stop = workspaceId ? follow(workspaceId, fresh, viewer) : undefined;
    return () => {
      listeners.delete(listener);
      stop?.();
    };
  }, [workspaceId, fresh, viewer]);
  const seen = useSyncExternalStore(subscribe, snapshot, () => 0);
  return peopleOf(workspaceId, viewer, seen);
}
// `seen` (the store's revision) is an argument so the React Compiler re-reads
// the mutable `entries` map whenever the store changed, not only when the
// workspace or viewer did.
function peopleOf(workspaceId: string | null, viewer: string | undefined, _seen: number) {
  const entry = workspaceId ? entries.get(workspaceId) : undefined;
  if (viewer && entry?.viewer && viewer !== entry.viewer) return NONE;
  return entry?.people ?? NONE;
}
const NONE: Readonly<Record<string, PersonPresence>> = {};

// When an automatic state ends: a time today, else the day (and the time
// unless it ends at midnight – an all-day absence: its last day).
export function endText(until: number, now = Date.now(), tag = LOCALE_TAG) {
  const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();
  if (sameDay(until, now)) return formatTimeOfDay(until, tag);
  const end = new Date(until);
  const midnight = end.getHours() === 0 && end.getMinutes() === 0;
  const day = displayWeekdayDate(midnight ? until - 1 : until, tag, "short");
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

// The dot next to a name (and the status's emoji, when there is one).
// `className`: its place (AVATAR_DOT on a picture, a margin beside a name).
export function PresenceDot({ presence, withStatus = false, className }: { presence: PersonPresence | undefined; withStatus?: boolean; className?: string }) {
  const words = usePresenceWords();
  const state = presence?.call || (presence?.meeting && !presence.out) ? "busy" : presence?.out ? "out" : (presence?.state ?? "offline");
  const label = words(presence);
  return (
    <>
      <span
        className={cn(
          "chat-presence inline-block size-2 flex-none rounded-[50%] border-[0.09375rem] border-muted-foreground bg-transparent align-middle",
          state === "online" && "border-ok bg-ok",
          state === "away" && "border-warn",
          state === "busy" && "border-danger bg-danger",
          // Out of office (from a calendar): a filled dot in the colour of away.
          state === "out" && "border-warn bg-warn",
          className,
          presence?.dnd && "shadow-presence-dnd",
        )}
        role="img"
        aria-label={label}
        title={label}
      />
      {withStatus && presence?.status?.emoji && (
        <span className={STATUS_EMOJI} title={label} aria-hidden="true">
          {presence.status.emoji}
        </span>
      )}
    </>
  );
}
