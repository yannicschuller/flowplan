"use client";

import { useEffect } from "react";
import { appViewportContent, fieldZoomViewportContent, isMobileApp, zoomsIntoFields } from "@/lib/app-zoom";

// In the iPhone/iPad/Android app pinch-to-zoom is off (the web keeps it for
// accessibility). Surfaces that zoom on their own (whiteboard, image viewer)
// set touch-action themselves and keep working. In Safari on iPhone and iPad
// only the zoom into a tapped field is off (lib/app-zoom.ts).
export function NativeAppZoomLock() {
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (!isMobileApp(window as unknown as { FlowplanApp?: unknown }, navigator.userAgent)) {
      if (meta && zoomsIntoFields(navigator.userAgent, navigator.maxTouchPoints)) meta.content = fieldZoomViewportContent(meta.content);
      return;
    }
    const before = meta?.content;
    if (meta) meta.content = appViewportContent(before || "width=device-width, initial-scale=1");
    document.documentElement.classList.add("native-app");
    return () => {
      if (meta && before !== undefined) meta.content = before;
      document.documentElement.classList.remove("native-app");
    };
  }, []);
  return null;
}
