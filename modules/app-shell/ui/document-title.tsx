"use client";
// The browser tab's title for what is open in the workspace (#1083,
// modules/app-shell/tab-title.ts): set while it is shown, the page's own title (the one
// of app/layout.tsx) again for null and when leaving the workspace.
import { useSubscription } from "@/modules/ui/ui/effects";
import { useRef } from "react";

export function DocumentTitle({ title }: { title: string | null }) {
  const original = useRef<string | null>(null);
  useSubscription(() => {
    original.current = document.title;
    return () => {
      if (original.current !== null) document.title = original.current;
    };
  }, []);
  useSubscription(() => {
    const fallback = original.current;
    if (!title) {
      if (fallback !== null) document.title = fallback;
      return () => {};
    }
    document.title = title;
    // Streamed route metadata can restore the initial title after hydration.
    // Only reclaim that fallback, leaving unrelated title changes visible.
    const observer = new MutationObserver(() => {
      if (document.title === fallback && fallback !== title) document.title = title;
    });
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [title]);
  return null;
}
