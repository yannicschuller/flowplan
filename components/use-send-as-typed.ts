"use client";
// What is sent is what the editor says, not what was drawn last. ProseMirror
// reads typed text from the page outside of any event, and React then draws
// it when there is time: a send button pressed before that (Firefox on a busy
// computer) had sent the text without its last letters. A plain field does
// not need this: React draws its input event at once.
//
// So before a click, a key or a submit reaches anyone, the editor hands over
// its text once more, and that is drawn first. `hand` reads the editor and
// calls onChange; the ref returned is set to true wherever the text changes.
import { useEffect, useRef } from "react";
import { flushSync } from "react-dom";

const BEFORE = ["click", "keydown", "submit"] as const;

export function useSendAsTyped(hand: () => void) {
  const typed = useRef(false);
  const latest = useRef(hand);
  latest.current = hand;
  useEffect(() => {
    const first = (event: Event) => {
      if (!typed.current) return;
      // Not at a tick box: the browser has ticked it before anyone hears of
      // the click, and drawing now would put back what was drawn before. It
      // sends nothing; the text is handed over with the next click.
      if (event.type === "click" && event.target instanceof HTMLInputElement && /^(checkbox|radio)$/.test(event.target.type)) return;
      typed.current = false;
      flushSync(() => latest.current());
    };
    for (const type of BEFORE) window.addEventListener(type, first, true);
    return () => {
      for (const type of BEFORE) window.removeEventListener(type, first, true);
    };
  }, []);
  return typed;
}
