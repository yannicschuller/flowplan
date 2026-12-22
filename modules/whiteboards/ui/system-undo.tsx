"use client";
// The system's undo and redo gestures on iPhone and iPad for the whiteboard
// (#1465; why a hidden field, and the mirror of the board's steps, in
// modules/ui/system-undo.ts). Only on iOS and iPadOS: elsewhere nothing is rendered
// and nothing changes.
//
// The field takes the focus after a touch or click on the board and when
// the board itself gets it, as long as nothing else wants it (no text being
// edited, no field, no dialog). It
// never opens the keyboard (inputmode="none"), takes no text of its own
// (every other beforeinput is cancelled; keys still reach the board's
// shortcuts, they bubble to it), is out of the tab order and hidden from
// screen readers – the board itself stays the element they meet.
import { useCallback, useRef, useSyncExternalStore } from "react";
import type * as Y from "yjs";
import { currentOS } from "@/modules/shared/device-os";
import { useSubscription } from "@/modules/ui/ui/effects";
import { useLiveRef } from "@/modules/ui/ui/use-live-ref";
import { applyOp, focusFree, historyAction, reconcile, TEXT_FIELD, UNDO_SINK_ATTR, type Mirror, type NativeOp } from "@/modules/ui/system-undo";

// The device does not change; the server renders without the field.
const never = () => () => {};
const onTouchApple = () => {
  const os = currentOS();
  return os === "ios" || os === "ipados";
};
const onServer = () => false;

export function useSystemUndo(undo: Y.UndoManager, opts: { container: React.RefObject<HTMLElement | null>; busy: () => boolean; editable: boolean }) {
  const { container } = opts;
  const on = useSyncExternalStore(never, onTouchApple, onServer);
  const sink = useRef<HTMLTextAreaElement>(null);
  // What was done to the field's native stack (modules/ui/system-undo.ts).
  const mirror = useRef<Mirror>({ undo: 0, redo: 0 });
  // While the field is changed from here: its own beforeinput events pass.
  const own = useRef(false);
  const broken = useRef(false);
  const busy = useLiveRef(opts.busy);
  const active = on && opts.editable;

  // Native operations only on the focused field: execCommand works on the
  // focus, which must never be someone's text.
  const sync = useCallback(() => {
    const field = sink.current;
    if (!field || broken.current || document.activeElement !== field) return;
    const ops = reconcile(mirror.current, { undo: undo.undoStack.length, redo: undo.redoStack.length });
    own.current = true;
    try {
      for (const op of ops) {
        if (!native(field, op)) {
          // No editing commands at all: the gestures stay as they were.
          if (op === "insert") broken.current = true;
          // Nothing left there after all: counted anew at the next change.
          else mirror.current = op === "undo" ? { ...mirror.current, undo: 0 } : { ...mirror.current, redo: 0 };
          return;
        }
        mirror.current = applyOp(mirror.current, op);
      }
    } finally {
      own.current = false;
    }
  }, [undo]);

  useSubscription(() => {
    if (!active) return () => {};
    let timer = 0;
    // Later, never inside the event that changed the stack (a gesture's
    // own beforeinput, a transaction).
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(sync, 0);
    };
    undo.on("stack-item-added", later);
    undo.on("stack-item-popped", later);
    undo.on("stack-cleared", later);
    return () => {
      window.clearTimeout(timer);
      undo.off("stack-item-added", later);
      undo.off("stack-item-popped", later);
      undo.off("stack-cleared", later);
    };
  }, [active, undo, sync]);

  // The focus back on the field after a touch or click on the board – once
  // the tap's own handlers have run (a tool, a menu, an editor opening).
  useSubscription(() => {
    const root = container.current;
    if (!active || !root) return () => {};
    let frame = 0;
    const up = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest(TEXT_FIELD)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const field = sink.current;
        if (!field || busy.current?.() || !root.isConnected) return;
        const focus = document.activeElement;
        if (focus === field) return sync();
        if (!focusFree(focus, root)) return;
        field.focus({ preventScroll: true });
      });
    };
    // The board itself focused (Escape out of a text, a tap): the field
    // takes over, the keys still reach the board.
    const focused = (e: FocusEvent) => {
      if (e.target !== root) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (document.activeElement === root && !busy.current?.()) sink.current?.focus({ preventScroll: true });
      });
    };
    root.addEventListener("pointerup", up);
    root.addEventListener("focus", focused);
    return () => {
      cancelAnimationFrame(frame);
      root.removeEventListener("pointerup", up);
      root.removeEventListener("focus", focused);
    };
  }, [active, container, busy, sync]);

  // The gesture (React's onBeforeInput is not the native event).
  useSubscription(() => {
    const field = sink.current;
    if (!active || !field) return () => {};
    const input = (e: InputEvent) => {
      if (own.current) return;
      const action = historyAction(e.inputType);
      if (!action) {
        // Typed or pasted text, deleting: nothing lands here.
        e.preventDefault();
        return;
      }
      // The native step goes as the system does it (the stacks stay in
      // step); the board's goes with it.
      mirror.current = applyOp(mirror.current, action);
      if (action === "undo") undo.undo();
      else undo.redo();
    };
    field.addEventListener("beforeinput", input);
    return () => field.removeEventListener("beforeinput", input);
  }, [active, undo]);

  const element = active ? (
    <textarea
      ref={sink}
      className="wb-undo-sink"
      {...{ [UNDO_SINK_ATTR]: "" }}
      tabIndex={-1}
      aria-hidden="true"
      inputMode="none"
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      spellCheck={false}
      defaultValue=""
      onFocus={() => sync()}
    />
  ) : null;
  return { element };
}

function native(field: HTMLTextAreaElement, op: NativeOp) {
  let done = false;
  try {
    if (op === "insert") {
      done = document.execCommand("insertText", false, "·");
      // A step of its own: moving the caret ends the typing that the next
      // insert would otherwise join.
      field.setSelectionRange(0, 0);
    } else done = document.execCommand(op, false);
  } catch {
    done = false;
  }
  return done;
}
