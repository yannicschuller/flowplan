"use client";
// The browser tab's title for what is open in the workspace (#1083,
// lib/tab-title.ts): set while it is shown, the page's own title (the one
// of app/layout.tsx) again for null and when leaving the workspace.
import { useEffect, useRef } from "react";

export function DocumentTitle({ title }: { title: string | null }) {
  const original = useRef<string | null>(null);
  useEffect(() => {
    original.current = document.title;
    return () => {
      if (original.current !== null) document.title = original.current;
    };
  }, []);
  useEffect(() => {
    const fallback = original.current;
    if (title) document.title = title;
    else if (fallback !== null) document.title = fallback;
  }, [title]);
  return null;
}
