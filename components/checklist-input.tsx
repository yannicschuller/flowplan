"use client";
// The items of a "Checkliste" property (components/cell-input.tsx): ticked,
// renamed in place, removed with ✕ or by emptying the text, added at the end.
// What is typed is saved with Enter and when the field loses the focus or goes
// away (a record closed with Escape); Escape in a table's cell drops it.
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { X } from "@phosphor-icons/react";
import { checklistItems, withItemAdded, withItemRemoved, withItemRenamed, CHECKLIST_ITEMS_MAX, CHECKLIST_TEXT_MAX, type ChecklistItem } from "@/lib/checklist-items";
import { useT } from "./i18n";
import { showUndo } from "./toast";

export function ChecklistInput({
  name,
  value,
  disabled,
  autoFocus,
  dropOnEscape,
  onChange,
  onTyping,
}: {
  name: string;
  value: unknown;
  disabled?: boolean;
  autoFocus?: boolean;
  dropOnEscape: boolean;
  onChange: (items: ChecklistItem[]) => void;
  // Text not saved yet: what it was typed on (null: taken back).
  onTyping: (from: { value: unknown } | null) => void;
}) {
  const t = useT();
  const items = checklistItems(value);
  const box = useRef<HTMLDivElement>(null);
  // One's own last change counts until the value has it: two in a row (leaving
  // a renamed item by its ✕) both stay.
  const list = useRef(items);
  // A row keeps its key when one above it goes, so a press on its ✕ that
  // empties another item first never lands on the row that moved up.
  const nextKey = useRef(0);
  const keys = useRef<number[]>([]);
  while (keys.current.length < items.length) keys.current.push(nextKey.current++);
  keys.current.length = items.length;
  // The list with what is being typed.
  const typed = useRef<ChecklistItem[] | null>(null);
  const change = useRef(onChange);
  useEffect(() => {
    change.current = onChange;
  });
  useEffect(() => {
    list.current = checklistItems(value);
  }, [value]);
  useEffect(
    () => () => {
      if (typed.current) change.current(typed.current);
    },
    [],
  );
  const save = (next: ChecklistItem[]) => {
    typed.current = null;
    list.current = next;
    change.current(next);
  };
  const typing = (next: ChecklistItem[]) => {
    typed.current = next === list.current ? null : next;
    onTyping(typed.current && { value });
  };
  const remove = (index: number) => {
    const item = list.current[index];
    if (!item) return;
    keys.current.splice(index, 1);
    save(withItemRemoved(list.current, index));
    showUndo(t(`„${item.text}“ entfernt.`, `“${item.text}” removed.`), () => save([...list.current.slice(0, index), item, ...list.current.slice(index)]));
  };
  // The ✕ that had the focus is gone: on to the next one, or the last, or the
  // field below.
  const refocus = (index: number) =>
    requestAnimationFrame(() => {
      // The panel around the list takes the focus of a button that goes.
      const now = document.activeElement;
      if (now && !now.contains(box.current)) return;
      const all = box.current?.querySelectorAll<HTMLElement>(".cell-check-remove");
      (all?.length ? all[Math.min(index, all.length - 1)] : box.current?.querySelector<HTMLElement>(".cell-check-add"))?.focus({ preventScroll: true });
    });
  const escape = (e: KeyboardEvent) => {
    if (e.key === "Escape" && dropOnEscape && !e.nativeEvent.isComposing) typed.current = null;
  };
  const [added, setAdded] = useState("");
  const add = () => {
    if (added.trim()) save(withItemAdded(list.current, added));
    setAdded("");
  };
  return (
    <div className="cell-checklist" ref={box} role="group" aria-label={name}>
      {items.map((item, index) =>
        disabled ? (
          <label className="checkbox-label" key={keys.current[index]}>
            <input type="checkbox" disabled checked={item.done} readOnly />
            {item.text}
          </label>
        ) : (
          <div className="cell-check-item" key={keys.current[index]}>
            <label className="cell-check-tick">
              <input type="checkbox" aria-label={item.text} checked={item.done} onChange={(e) => save(list.current.map((x, i) => (i === index ? { ...x, done: e.target.checked } : x)))} />
            </label>
            <ItemText
              text={item.text}
              onTyping={(text) => typing(withItemRenamed(list.current, index, text))}
              onSave={(text) => {
                if (!typed.current) return;
                if (text.trim()) save(withItemRenamed(list.current, index, text));
                else {
                  remove(index);
                  refocus(index);
                }
              }}
              onEscape={escape}
            />
            <button
              type="button"
              className="icon-button cell-check-remove"
              aria-label={t(`„${item.text}“ entfernen`, `Remove “${item.text}”`)}
              title={t("Entfernen", "Remove")}
              onClick={() => {
                remove(index);
                refocus(index);
              }}
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        ),
      )}
      {!disabled && items.length < CHECKLIST_ITEMS_MAX && (
        <input
          className="cell-check-add"
          aria-label={t("Punkt hinzufügen", "Add an item")}
          placeholder={t("Punkt hinzufügen, dann Enter", "Add an item, then Enter")}
          autoFocus={autoFocus}
          maxLength={CHECKLIST_TEXT_MAX}
          value={added}
          onChange={(e) => {
            setAdded(e.target.value);
            typing(e.target.value.trim() ? withItemAdded(list.current, e.target.value) : list.current);
          }}
          onBlur={() => typed.current && add()}
          onKeyDown={(e) => {
            escape(e);
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            add();
          }}
        />
      )}
    </div>
  );
}

// An item's text: grows with it (app/globals.css, .cell-check-text), Enter
// saves.
function ItemText({ text, onTyping, onSave, onEscape }: { text: string; onTyping: (text: string) => void; onSave: (text: string) => void; onEscape: (e: KeyboardEvent) => void }) {
  const t = useT();
  const [draft, setDraft] = useState(text);
  useEffect(() => setDraft(text), [text]);
  return (
    <span className="cell-check-text" data-text={draft}>
      <textarea
        rows={1}
        aria-label={t(`Punkt „${text}“`, `Item “${text}”`)}
        maxLength={CHECKLIST_TEXT_MAX}
        value={draft}
        onChange={(e) => {
          const next = e.target.value.replace(/\n/g, " ");
          setDraft(next);
          onTyping(next);
        }}
        onBlur={() => onSave(draft)}
        onKeyDown={(e) => {
          onEscape(e);
          if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          onSave(draft);
        }}
      />
    </span>
  );
}
