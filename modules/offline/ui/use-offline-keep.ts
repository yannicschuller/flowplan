"use client";
import { useWindowListener } from "@/modules/ui/ui/browser-effects";
// "Offline behalten" / "Keep offline" (#417) for the space and page menus
// (modules/app-shell/ui/workspace-app.tsx) and Settings → Offline & devices: whether
// offline use is on for this person on this device, what is kept, and the
// switch. The choice lives on the device (the offline marker,
// modules/offline/ui/offline.ts); switching refreshes the copy right away when
// online, so the records and files follow – or are freed.
import { useCallback, useEffectEvent, useRef, useState } from "react";
import { useSubscription } from "@/modules/ui/ui/effects";
import { refreshOffline, reportDesktopOffline, setOfflineKeep, warnRefreshFailure } from "./offline";
import { offlineMarker, offlineSupported, type OfflineMarker } from "@/modules/ui/offline-marker";
import { DESKTOP_OFFLINE_KEEP, desktopKeepRequest, isKept, type KeepItem } from "@/modules/shared/offline-keep";
import { OFFLINE_CHANGED, isStorageRefusal } from "@/modules/ui/offline-store";
import { tr } from "@/modules/i18n/locale-tag";
import { showToast } from "@/modules/ui/ui/toast";

// The offline marker when it is this person's (null: offline use is off
// here or the copy is someone else's), loaded again on every change.
// `reload`: after a change this tab made; an answer that arrives after the
// person changed or the component went is ignored. `setMarker`: shows a
// choice before the device has stored it.
export function useOfflineMarker(userId: string) {
  const [marker, setMarker] = useState<OfflineMarker | null>(null);
  const current = useRef<string | null>(null);
  const sequence = useRef(0);
  const reload = useCallback(() => {
    if (current.current !== userId) return;
    const request = ++sequence.current;
    offlineMarker().then((m) => {
      if (current.current === userId && request === sequence.current) setMarker(m?.user === userId ? m : null);
    }).catch(() => console.warn("Offline marker read failed"));
  }, [userId]);
  useWindowListener(OFFLINE_CHANGED, reload);
  useSubscription(() => {
    if (!offlineSupported()) return () => {};
    current.current = userId;
    reload();
    return () => {
      current.current = null;
    };
  }, [userId, reload]);
  return { marker: marker?.user === userId ? marker : null, setMarker, reload };
}

export function useOfflineKeep(userId: string) {
  const { marker } = useOfflineMarker(userId);
  const toggle = useCallback(async (item: KeepItem, on: boolean) => {
    try {
      await setOfflineKeep(item, on);
    } catch (error) {
      // Not stored on the device (#417): said so instead of a switch that
      // silently stays as it was.
      showToast({
        tone: "error",
        text: isStorageRefusal(error)
          ? tr(
              "„Offline behalten“ konnte nicht gespeichert werden – auf diesem Gerät ist zu wenig Speicher frei.",
              "“Keep offline” could not be saved – too little storage left on this device.",
            )
          : tr("„Offline behalten“ konnte nicht gespeichert werden.", "“Keep offline” could not be saved."),
      });
      return;
    }
    if (navigator.onLine) refreshOffline({ again: true }).catch(warnRefreshFailure);
  }, []);
  return {
    enabled: !!marker,
    keep: marker?.keep || [],
    kept: (item: KeepItem) => isKept(marker?.keep, item),
    toggle,
  };
}

// The desktop app's "File → Available Offline" (desktop 1.5.0): the window
// event "flowplan:offline-keep" switches "Keep offline" for the page in
// front, the same way as the page menu (toggle: stored, then the copy
// follows; a failure says so). While offline use is off here, `offer`
// gets the page: the person is asked to switch it on first. At the start
// the app hears where the copy stands (modules/offline/ui/offline.ts
// reportDesktopOffline); browsers and older apps never send the event.
export function useDesktopOfflineKeep(userId: string, toggle: (item: KeepItem, on: boolean) => Promise<void>, offer: (item: KeepItem) => void) {
  const heard = useEffectEvent(async (user: string, request: { item: KeepItem; on: boolean }) => {
    const [read] = offlineSupported() ? await Promise.allSettled([offlineMarker()]) : [];
    const marker = read?.status === "fulfilled" ? read.value : null;
    if (marker?.user === user) await toggle(request.item, request.on);
    else if (request.on) offer(request.item);
  });
  useSubscription(
    () =>
      followDesktopKeep((event) => {
        const request = desktopKeepRequest(event instanceof CustomEvent ? event.detail : null);
        if (request) heard(userId, request).catch(() => console.warn("Desktop offline keep failed"));
      }),
    [userId],
  );
}
function followDesktopKeep(listen: (event: Event) => void) {
  reportDesktopOffline().catch(() => console.warn("Desktop offline report failed"));
  window.addEventListener(DESKTOP_OFFLINE_KEEP, listen);
  return () => window.removeEventListener(DESKTOP_OFFLINE_KEEP, listen);
}
