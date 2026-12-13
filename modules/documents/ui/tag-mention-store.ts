"use client";
// The tags of the workspace for the tag chips in the text (#984,
// modules/documents/ui/tag-mention-view.tsx). Kept apart from the chip's node view so
// the workspace app can set them without pulling the editor (TipTap) into
// the JavaScript every page loads.
import { useSyncExternalStore } from "react";
import type { PageTag } from "@/modules/document-model/page-properties";

// Every tag of the workspace the person sees, with its scope: each editor
// takes those of its own page's space from here (modules/document-model/tag-mention.ts
// tagsForPage) – in the split view the second page may be in another space
// than the one open in the main view.
let known: PageTag[] = [];
let signature = "";
const listeners = new Set<() => void>();

export function setMentionTags(tags: readonly PageTag[]) {
  const next = tags.map((t) => `${t.id}\u0000${t.name}\u0000${t.color}\u0000${t.icon || ""}\u0000${t.spaceId || ""}\u0000${t.position}`).join("|");
  if (next === signature) return;
  signature = next;
  known = [...tags];
  for (const listener of listeners) listener();
}
export const mentionTags = () => known;
export function subscribeMentionTags(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export const useMentionTags = () => useSyncExternalStore(subscribeMentionTags, mentionTags, mentionTags);
