"use client";
// Connects a list that opens beside the caret (the "/" menu, tags after "#",
// emojis after ":") with the text that keeps the focus: only there does
// aria-activedescendant tell a screen reader which entry is chosen. Gone
// again when the list closes. No aria-expanded: it belongs to a combobox,
// which a text of several lines is not.
import { useEffect } from "react";

function useAttribute(el: Element | null | undefined, name: string, value: string | undefined) {
  useEffect(() => {
    if (!el || !value) return;
    const before = el.getAttribute(name);
    el.setAttribute(name, value);
    return () => {
      if (before === null) el.removeAttribute(name);
      else el.setAttribute(name, before);
    };
  }, [el, name, value]);
}

// `list`: the id of the open listbox, undefined while there is none.
export function useSuggestAria(text: Element | null | undefined, list: string | undefined, option: string | undefined) {
  useAttribute(text, "aria-autocomplete", list && "list");
  useAttribute(text, "aria-controls", list);
  useAttribute(text, "aria-activedescendant", list && option);
}
