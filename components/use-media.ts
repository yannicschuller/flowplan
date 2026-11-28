"use client";
import { useMemo, useSyncExternalStore } from "react";
import { mediaStore } from "@/lib/phone-media";

// Server render and hydration: no window, no match.
const serverSnapshot = () => false;

// Whether a media query matches, kept up to date. Its own module so the
// workspace does not load the Ask panel (components/ai-ask.tsx) for it.
// Read during render (#686): a component that mounts on the client gets the
// real value on its first render instead of false for a frame (a phone
// flashed the desktop layout); a server-rendered one hydrates with false and
// then switches, as React does for every external store.
export function useMedia(query: string) {
  const store = useMemo(() => mediaStore(query), [query]);
  return useSyncExternalStore(store.subscribe, store.snapshot, serverSnapshot);
}
