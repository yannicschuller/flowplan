"use client";
// "Nicht stören" (by hand or the quiet hours) for the iPhone, iPad and
// Android app, whose background mail check keeps quiet then
// (lib/mail-app/app-watch.ts): when the workspace opens, right after the
// status dialog saved, when the app comes back to the front and every 10
// minutes. Independent of the mail page, whose code may never load.
import { OWN_STATUS_EVENT } from "@/lib/desktop-identity";
import { appMailWatch, quietReport } from "@/lib/mail-app/app-watch";

export function reportQuietToApp() {
  const bridge = appMailWatch();
  if (!bridge) return () => {};
  const report = async () => {
    try {
      const response = await fetch("/api/chat/status", { cache: "no-store", credentials: "same-origin" });
      if (response.ok) await bridge.quiet(quietReport(await response.json()));
    } catch {
      // Offline, or the app did not answer: next time.
    }
  };
  const now = () => void report();
  const shown = () => {
    if (document.visibilityState === "visible") now();
  };
  now();
  const every = setInterval(now, 10 * 60_000);
  window.addEventListener(OWN_STATUS_EVENT, now);
  document.addEventListener("visibilitychange", shown);
  return () => {
    clearInterval(every);
    window.removeEventListener(OWN_STATUS_EVENT, now);
    document.removeEventListener("visibilitychange", shown);
  };
}
