"use client";
// The browser tab's title for what is open in the workspace (#1083,
// lib/tab-title.ts): set while it is shown, the page's own title (the one
// of app/layout.tsx) again for null and when leaving the workspace.
import { useEffect } from "react";
import { keepDocumentTitle } from "@/lib/document-title";

export function DocumentTitle({ title }: { title: string | null }) {
  useEffect(() => (title ? keepDocumentTitle(title) : undefined), [title]);
  return null;
}
