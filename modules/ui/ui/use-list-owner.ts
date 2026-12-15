"use client";
// A list next to the caret ("/", "#" and ":" menus) that leaves the focus
// in the editor: the editor names the list and its highlighted option
// (aria-controls, aria-activedescendant), as a combobox's field does, so a
// screen reader reads the option the arrow keys reach. On the list itself
// aria-activedescendant says nothing: the list never has the focus.
import type { RefObject } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";

const NAMES = ["aria-controls", "aria-activedescendant"];
type Values = (string | null)[];

// Two lists can name the same editor at once ("#" and ":" both match
// `#"demo :smi`): the newest list wins, and when it closes the editor names
// the list still open, or what it had before any list.
const claims = new WeakMap<Element, { base: Values; open: Values[] }>();

function set(element: Element, name: string, value: string | null) {
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}

const current = (element: Element) => NAMES.map((name) => element.getAttribute(name));

export function useListOwner(owner: Element | null | undefined, list: RefObject<HTMLElement | null>, optionId: string | undefined) {
  useLayoutSync(() => {
    const listId = list.current?.id;
    if (!owner || !listId) return;
    const state = claims.get(owner) ?? { base: current(owner), open: [] };
    claims.set(owner, state);
    const mine: Values = [listId, optionId ?? null];
    state.open.push(mine);
    NAMES.forEach((name, i) => set(owner, name, mine[i] ?? null));
    return () => {
      state.open = state.open.filter((values) => values !== mine);
      const next = state.open.at(-1) ?? state.base;
      // Each attribute, unless the editor set its own value meanwhile.
      NAMES.forEach((name, i) => {
        if (owner.getAttribute(name) === mine[i]) set(owner, name, next[i] ?? null);
      });
      if (!state.open.length) claims.delete(owner);
    };
  }, [owner, list, optionId]);
}
