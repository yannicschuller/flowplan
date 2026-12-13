"use client";
// Whether this tab is in use (#1103, lib/presence-activity.ts): the
// workspace's shell says so whatever it shows – the pages, a document being
// written, the calendar –, so the chat's presence (#951) shows the person
// "online" and not "away". The chat's presence requests
// (components/chat/presence.tsx) carry it too and share the throttle.
import { useEffect } from "react";
import { activityReporter } from "@/lib/presence-activity";

// A view of the chat that follows the workspace's presence says it with its
// next request (and returns true); else a request of its own marks the
// person active (POST /api/chat/presence, no answer).
let viaView: ((workspaceId: string) => boolean) | null = null;
export const reportThroughViews = (send: (workspaceId: string) => boolean) => void (viaView = send);

export const activity = activityReporter({
  now: Date.now,
  visible: () => typeof document !== "undefined" && document.visibilityState === "visible",
  send(workspaceId) {
    if (viaView?.(workspaceId)) return;
    void fetch(`/api/chat/presence?workspace=${encodeURIComponent(workspaceId)}`, { method: "POST", cache: "no-store" }).catch(() => {});
  },
});

let watching = false;
// Input in this tab, and the tab coming to the front.
export function watchActivity() {
  if (watching || typeof window === "undefined") return;
  watching = true;
  const seen = () => activity.input();
  // input: typing through an input method (Android, iOS) need not send keys.
  for (const name of ["keydown", "input", "pointerdown", "wheel", "touchstart"]) window.addEventListener(name, seen, { capture: true, passive: true });
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && seen());
  seen();
}

// The workspace this tab works in (null: none, e.g. a guest without the
// chat): any input there says the person is active, at most once a minute.
export function useActivityReport(workspaceId: string | null) {
  useEffect(() => {
    if (!workspaceId) return;
    watchActivity();
    activity.follow(workspaceId);
    return () => activity.follow(null);
  }, [workspaceId]);
}
