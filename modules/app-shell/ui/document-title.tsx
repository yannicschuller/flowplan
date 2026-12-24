"use client";
// The browser tab's title for what is open in the workspace (#1083,
// modules/app-shell/tab-title.ts): set while it is shown, the page's own title (the one
// of app/layout.tsx) again for null and when leaving the workspace.
import { useSubscription } from "@/modules/ui/ui/effects";
import { keepDocumentTitle } from "@/modules/app-shell/document-title";

export function DocumentTitle({ title }: { title: string | null }) {
  useSubscription(() => (title ? keepDocumentTitle(title) : () => {}), [title]);
  return null;
}
