"use client";
// "Offline behalten" / "Keep offline" (#417) for the space and page menus
// (components/workspace-app.tsx) and Settings → Offline & devices: whether
// offline use is on for this person on this device, what is kept, and the
// switch. The choice lives on the device (the offline marker,
// components/offline.ts); switching refreshes the copy right away when
// online, so the records and files follow – or are freed.
import { useCallback, useEffect, useRef, useState } from "react";
import { OFFLINE_CHANGED, offlineMarker, offlineSupported, refreshOffline, reportDesktopOffline, setOfflineKeep, type OfflineMarker } from "./offline";
import { DESKTOP_OFFLINE_KEEP, desktopKeepRequest, isKept, type KeepItem } from "@/lib/offline-keep";
import { isStorageRefusal } from "@/lib/offline-store";
import { tr } from "@/lib/locale-tag";
import { showToast } from "./toast";

export function useOfflineKeep(userId: string) {
  const [marker, setMarker] = useState<OfflineMarker | null>(null);
  useEffect(() => {
    if (!offlineSupported()) return;
    let stopped = false;
    const load = () =>
      void offlineMarker().then((m) => {
        if (!stopped) setMarker(m?.user === userId ? m : null);
      });
    load();
    window.addEventListener(OFFLINE_CHANGED, load);
    return () => {
      stopped = true;
      window.removeEventListener(OFFLINE_CHANGED, load);
    };
  }, [userId]);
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
    if (navigator.onLine) void refreshOffline({ again: true }).catch(() => undefined);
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
// the app hears where the copy stands (components/offline.ts
// reportDesktopOffline); browsers and older apps never send the event.
export function useDesktopOfflineKeep(userId: string, toggle: (item: KeepItem, on: boolean) => Promise<void>, offer: (item: KeepItem) => void) {
  const latest = useRef({ toggle, offer });
  useEffect(() => {
    latest.current = { toggle, offer };
  });
  useEffect(() => {
    void reportDesktopOffline();
    const heard = (event: Event) => {
      const request = desktopKeepRequest((event as CustomEvent).detail);
      if (!request) return;
      void (async () => {
        const marker = offlineSupported() ? await offlineMarker().catch(() => null) : null;
        if (marker?.user === userId) await latest.current.toggle(request.item, request.on);
        else if (request.on) latest.current.offer(request.item);
      })();
    };
    window.addEventListener(DESKTOP_OFFLINE_KEEP, heard);
    return () => window.removeEventListener(DESKTOP_OFFLINE_KEEP, heard);
  }, [userId]);
}
