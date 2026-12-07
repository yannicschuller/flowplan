"use client";
// "Titel bearbeiten" in My tasks (#962): the title of a row as a field in
// its place – a double click on the title (mouse and pen) or "Titel
// bearbeiten" in the row's menu opens it. Enter or leaving the field saves,
// Escape keeps the title as it was. One line: line breaks become spaces.
// The keys, the pointer and the right click stay in the field, so the
// row's own handlers (its menu, Mod+L, the long press, dragging) do not
// act while typing.
import { useLayoutEffect, useRef, useState } from "react";
import { useT } from "./i18n";

// The longest title the field takes (lib/task-text-max.ts for tasks).
const MAX = 500;
// A blur this soon after opening is the menu or the double click handing
// the focus on, not the person leaving: the field takes it back.
const SETTLE_MS = 300;

export const cleanTitle = (text: string) => text.replace(/\s+/g, " ").trim();

export function TaskTitleEdit({
  value,
  label,
  onSave,
  onCancel,
}: {
  value: string;
  // The accessible name: "Titel von …".
  label: string;
  // Called with the new title (cleaned, not empty, changed).
  onSave: (title: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [text, setText] = useState(value);
  const field = useRef<HTMLTextAreaElement>(null);
  const finished = useRef(false);
  const openedAt = useRef(0);
  useLayoutEffect(() => {
    openedAt.current = Date.now();
    const el = field.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.select();
  }, []);
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const next = cleanTitle(text);
    if (save && next && next !== cleanTitle(value)) onSave(next);
    else onCancel();
  };
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <textarea
      ref={field}
      className="my-task-title-edit"
      rows={1}
      value={text}
      maxLength={MAX}
      enterKeyHint="done"
      spellCheck
      aria-label={label}
      title={t("Enter speichert, Escape bricht ab", "Enter saves, Escape cancels")}
      onChange={(e) => setText(e.target.value.replace(/[\r\n]+/g, " "))}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          finish(true);
        } else if (e.key === "Escape") {
          e.preventDefault();
          finish(false);
        }
      }}
      onBlur={() => {
        if (finished.current) return;
        if (Date.now() - openedAt.current < SETTLE_MS) {
          requestAnimationFrame(() => {
            if (!finished.current && field.current?.isConnected) field.current.focus({ preventScroll: true });
          });
          return;
        }
        finish(true);
      }}
      onPointerDown={stop}
      onClick={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
      onTouchEnd={stop}
      onDragStart={(e) => {
        e.stopPropagation();
      }}
    />
  );
}
