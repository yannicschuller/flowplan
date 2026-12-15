"use client";
// A list next to the caret ("/", "#" and ":" menus) that leaves the focus
// in the editor: the editor names the list and its highlighted option
// (aria-controls, aria-activedescendant), as a combobox's field does, so a
// screen reader reads the option the arrow keys reach. On the list itself
// aria-activedescendant says nothing: the list never has the focus.
import type { RefObject } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";

function setOrRemove(element: Element, name: string, value: string | null) {
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}

export function useListOwner(owner: Element | null | undefined, list: RefObject<HTMLElement | null>, optionId: string | undefined) {
  useLayoutSync(() => {
    const listId = list.current?.id;
    if (!owner || !listId) return;
    const names = ["aria-controls", "aria-activedescendant"];
    const before = names.map((name) => owner.getAttribute(name));
    const mine = [listId, optionId ?? null];
    names.forEach((name, i) => setOrRemove(owner, name, mine[i]));
    return () => {
      // Back to what the editor had, unless it set its own value meanwhile.
      names.forEach((name, i) => {
        if (owner.getAttribute(name) === mine[i]) setOrRemove(owner, name, before[i]);
      });
    };
  }, [owner, list, optionId]);
}
