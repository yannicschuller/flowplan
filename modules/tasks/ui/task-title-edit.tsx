"use client";
// "Titel bearbeiten" in My tasks (#962): the title of a row as a field in
// its place – a double click on the title (mouse and pen) or "Titel
// bearbeiten" in the row's menu opens it. Enter or leaving the field saves,
// Escape keeps the title as it was. One line: line breaks become spaces.
// The keys, the pointer and the right click stay in the field, so the
// row's own handlers (its menu, Mod+L, the long press, dragging) do not
// act while typing.
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useRef, useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { cleanTaskText } from "@/modules/tasks/task-line-edit";

// The longest title the field takes (modules/tasks/task-text-max.ts for tasks).
const MAX = 500;
// A blur this soon after opening is the menu or the double click handing
// the focus on, not the person leaving: the field takes it back.
const SETTLE_MS = 300;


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
  useLayoutSync(() => {
    openedAt.current = Date.now();
    const el = field.current;
    if (!el) return;
    el.focus({ preventScroll: true });
    el.select();
  }, []);
  const finish = (save: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const next = cleanTaskText(text);
    if (save && next && next !== cleanTaskText(value)) onSave(next);
    else onCancel();
  };
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();
  return (
    <textarea
      ref={field}
      className="my-task-title-edit block box-border w-full min-w-0 min-h-0 my-[-0.1875rem] mx-0 py-0.5 px-1.5 border border-primary rounded-control bg-background text-foreground font-task-title-edit no-underline resize-none overflow-hidden field-sizing-content focus:border-ring focus:outline-2 focus:outline-blue-light focus:outline-offset-0"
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
