"use client";
// People mentioned in a text one reads (a page in reading mode, comments,
// chat, notifications): the mention is a button that opens the person's card
// (components/link-preview.tsx) with Enter, Space or a tap, as pointing at it
// does. Only members of the workspace have a card, any other name stays text.
// In a text being written it is a piece of the text and no Tab stop: there
// Enter opens the card of a mention selected with the arrow keys.
import { useSyncExternalStore } from "react";

let people: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

export function setMentionPeople(ids: readonly string[]) {
  if (ids.length === people.size && ids.every((id) => people.has(id))) return;
  people = new Set(ids);
  for (const listener of listeners) listener();
}
export const mentionPeople = () => people;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const nobody: ReadonlySet<string> = new Set();

// The mention's attributes: as props of React's elements …
const BUTTON = { role: "button", tabIndex: 0, "aria-haspopup": "dialog" } as const;
export function usePersonButton() {
  const known = useSyncExternalStore(subscribe, mentionPeople, () => nobody);
  return (id: string | null | undefined) => (id && known.has(id) ? BUTTON : null);
}
// … and as those of the HTML.
export const PERSON_BUTTON = { role: "button", tabindex: "0", "aria-haspopup": "dialog" };
// A document shown as plain HTML (components/read-only-document.tsx).
export function markPeople(root: HTMLElement) {
  for (const mention of root.querySelectorAll<HTMLElement>("span[data-mention]")) {
    if (!people.has(mention.dataset.mention || "") || mention.closest("a[href]")) continue;
    for (const [name, value] of Object.entries(PERSON_BUTTON)) mention.setAttribute(name, value);
  }
}
