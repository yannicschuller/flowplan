"use client";
// Keyboard for a list of chat messages: one of them is a Tab stop – the one
// used last, the newest when coming from outside –, Up/Down, Home and End
// move between them, Enter or Right go into the tools of the message (shown
// while the focus is in it, app/chat.css), Escape there goes back to it. Only
// keys pressed on a message itself count: the field of one being edited, its
// links and its tools keep theirs.
//
// The Tab stop is set on the DOM, not through React's props (the articles'
// own tabIndex never changes): moving it does not render a long conversation
// again, and messages that come, go or load do not move the focus.
import { useCallback, useMemo, type KeyboardEvent } from "react";
import { nextGridIndex } from "@/lib/menu-keys";

const messagesOf = (list: Element) => [...list.querySelectorAll<HTMLElement>(":scope > [data-chat-message]")];

export function useMessageKeys() {
  const ref = useCallback((list: HTMLElement | null) => {
    if (!list) return;
    let stop: HTMLElement | null = null;
    const sync = () => {
      const messages = messagesOf(list);
      const at = stop && messages.includes(stop) ? stop : messages.at(-1);
      for (const message of messages) {
        const value = message === at ? "0" : "-1";
        if (message.getAttribute("tabindex") !== value) message.setAttribute("tabindex", value);
      }
    };
    const enter = (event: FocusEvent) => {
      stop = (event.target as Element).closest<HTMLElement>("[data-chat-message]");
      sync();
    };
    const leave = (event: FocusEvent) => {
      if (list.contains(event.relatedTarget as Node | null)) return;
      stop = null;
      sync();
    };
    const changes = new MutationObserver(sync);
    changes.observe(list, { childList: true });
    list.addEventListener("focusin", enter);
    list.addEventListener("focusout", leave);
    sync();
    return () => {
      changes.disconnect();
      list.removeEventListener("focusin", enter);
      list.removeEventListener("focusout", leave);
    };
  }, []);
  const onKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    const message = target.closest<HTMLElement>("[data-chat-message]");
    if (!message) return;
    const tools = message.querySelector(".chat-message-tools");
    if (event.key === "Escape" && tools?.contains(target)) message.focus({ preventScroll: true });
    else if (target !== message) return;
    else if (event.key === "Enter" || event.key === "ArrowRight") {
      const button = tools?.querySelector<HTMLElement>("button[tabindex='0']") ?? tools?.querySelector<HTMLElement>("button");
      if (!button) return;
      button.focus({ preventScroll: true });
    } else {
      const messages = messagesOf(event.currentTarget);
      const next = event.key === "ArrowLeft" ? null : nextGridIndex(event.key, messages.indexOf(message), messages.length, 1);
      if (next === null) return;
      messages[next].focus({ preventScroll: true });
      messages[next].scrollIntoView({ block: "nearest" });
    }
    event.preventDefault();
    event.stopPropagation();
  }, []);
  return useMemo(() => ({ ref, onKeyDown }), [ref, onKeyDown]);
}
