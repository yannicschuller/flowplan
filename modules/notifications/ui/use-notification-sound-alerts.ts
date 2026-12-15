"use client";
// "Ton bei neuen Benachrichtigungen" (#401, modules/shared/notification-sound.ts): the
// open app plays the person's sound when a new notification arrives.
//
// When: the workspace's live signal says the notifications changed
// (modules/ui/ui/use-workspace-signals.ts – it reaches hidden tabs too); without
// the signal, when the timed refresh brings an unread notification this tab
// has not had before. Then one tab asks GET /api/notifications
// (modules/notifications/notification-feed.ts, server time) and decides (soundDecision): only
// new, unread and recent ones, never the person's own rule or workflow
// right after their own change, never when the count only went down.
//
// Only one tab: the Web Lock below lets one tab at a time look, and the ids
// heard are kept for all tabs of the browser (localStorage), so a second
// tab finds them heard. Tabs that may not make a sound (setting off, the
// page never clicked – the browser's autoplay rule) do not ask at all.
//
// Elsewhere already: the Flowplan app on phones plays the push's own
// sound, so its web view stays quiet; the desktop app shows a system
// notification with its sound while its window is not in front (and none
// while it is: modules/ui/native-app.ts, flowplan-desktop notifier.js), so its
// window plays only while focused – or always when its notifications are off.
import { useImperativeHandle, useRef, useState, type RefObject } from "react";
import { z } from "zod";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { api } from "@/modules/ui/ui/ui";
import { ownActionAgo } from "@/modules/ui/own-action";
import { desktopApp, nativeApp } from "@/modules/ui/native-app";
import { rememberKnown, soundDecision, type SoundItem } from "@/modules/shared/notification-sound";
import { armAudioUnlock, audioUnlocked, notificationSound, playNotificationSound } from "@/modules/notifications/notification-sound-client";

type Feed = { now: string; notifications: SoundItem[] };
const knownIds = z.array(z.string().catch(""));
const knownKey = (userId: string) => `flowplan:notifications-heard:${userId}`;

async function desktopNotificationsEnabled() {
  armAudioUnlock();
  return desktopApp()?.notifications?.enabled() ?? false;
}

export function useNotificationSoundAlerts(
  userId: string,
  notifications: readonly { id: string; read_at: string | null }[],
  live: boolean,
  check: RefObject<() => void>,
) {
  const initialRef = useLiveRef(notifications);
  const runCheck = useRef<() => void>(() => {});
  useImperativeHandle(check, () => () => { runCheck.current(); }, []);
  const seen = useRef<Set<string> | null>(null);
  // The desktop app's system notifications: on or off (asked again when
  // its window comes to the front).
  const desktopOn = useRef(false);
  const [reload, setReload] = useState(0);
  useWindowListener("focus", () => {
    if (desktopApp()?.notifications) setReload((n) => n + 1);
  });
  useAbortableTask(desktopNotificationsEnabled, {
    reload,
    onSuccess(enabled) { desktopOn.current = enabled; },
    onError() { desktopOn.current = true; },
  });

  useLayoutSync(() => {
    // Without localStorage: this tab's own memory.
    let memory: string[] = [];
    const readKnown = (): string[] => {
      try {
        const stored = JSON.parse(localStorage.getItem(knownKey(userId)) || "[]");
        return knownIds.parse(stored).filter(Boolean);
      } catch {
        return memory;
      }
    };
    const writeKnown = (ids: string[]) => {
      memory = ids;
      try {
        localStorage.setItem(knownKey(userId), JSON.stringify(ids));
      } catch {
        return;
      }
    };
    // What the page showed when it opened is not new.
    const ids = initialRef.current?.map((n) => n.id) ?? [];
    seen.current = new Set(ids);
    writeKnown(rememberKnown(readKnown(), ids));
    let running = false,
      again = false,
      stopped = false;
    // Only a tab that could make a sound looks at all.
    const mayPlay = () => !stopped && !nativeApp() && notificationSound() !== "off" && audioUnlocked();
    const look = async () => {
      const feed = await api<Feed>("/api/notifications");
      if (stopped) return;
      const known = readKnown();
      const decision = soundDecision({
        sound: notificationSound(),
        items: feed.notifications,
        now: feed.now,
        known: new Set(known),
        ownActionAgo: ownActionAgo(),
        // The desktop app rings itself while its window is in the back.
        handledElsewhere: desktopOn.current && !document.hasFocus(),
      });
      if (decision.fresh.length) writeKnown(rememberKnown(known, decision.fresh));
      if (decision.play && mayPlay()) playNotificationSound(notificationSound());
    };
    const run = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        do {
          again = false;
          if (!mayPlay()) break;
          const locks = globalThis.navigator?.locks;
          if (locks)
            // Another tab looking right now: it got the same signal.
            await locks.request(`flowplan-notification-sound:${userId}`, { ifAvailable: true }, async (lock) => {
              if (lock && mayPlay()) await look();
            });
          else await look();
        } while (again && !stopped);
      } catch {
        // No sound this time; the next signal asks again.
      } finally {
        running = false;
      }
    };
    runCheck.current = run;
    return () => {
      stopped = true;
      runCheck.current = () => {};
    };
  }, [userId, initialRef]);

  // Without the live signal: an unread notification the timed refresh
  // brought that this tab has not had before.
  useLayoutSync(() => {
    const before = seen.current;
    seen.current = new Set(notifications.map((n) => n.id));
    if (!before || live) return;
    if (notifications.some((n) => !n.read_at && !before.has(n.id))) runCheck.current();
  }, [notifications, live]);
}
