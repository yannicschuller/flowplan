"use client";
// A date typed at the end of a task's line, offered as its due date (#996):
// "Bericht morgen" shows a chip "📅 Morgen" at the caret; Enter, Tab or a
// click make it the task's due date (and repeat, "jeden Montag") and take
// the words out of the text; Escape leaves the text as it is. The words are
// the ones of "Aufgabe hinzufügen" in My tasks (lib/task-date-suggest.ts).
//
// Only in the line of a task (its first paragraph), with the caret right
// after the words just typed – not in code or a link, not after moving the
// caret onto an older line. Keys are taken only while the chip shows and no
// IME composes (Android keyboards, #916), and a pick waits for a running
// composition to end before the text changes.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { useLocale, useT } from "./i18n";
import { layerHost, takeTextEscape } from "./layer-host";
import { popoverArea } from "./slash-menu";
import { placeAtCaret } from "@/lib/caret-popover";
import { dueLabel } from "@/lib/task-due";
import { taskRepeatText } from "@/lib/task-repeat";
import { taskDateAt, taskDateKey, type TaskDateDismissed, type TaskDateSuggestion } from "@/lib/task-date-suggest";
import { formatClockTime } from "@/lib/clock";

export class TaskDateSuggestController {
  view: EditorView | null = null;
  locale = "de";
  suggestion: TaskDateSuggestion | null = null;
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  get = () => this.suggestion;
  set(next: TaskDateSuggestion | null) {
    const now = this.suggestion;
    if (now === next || (now && next && now.from === next.from && now.to === next.to && now.hit.due === next.hit.due && now.hit.repeat === next.hit.repeat)) return;
    this.suggestion = next;
    for (const listener of this.listeners) listener();
  }
  // The date (and repeat) onto the task, the words out of its line. Waits
  // for an IME composition to end (Android keyboards rewrite the word they
  // compose), then checks the suggestion is still the same.
  accept() {
    const view = this.view,
      wanted = this.suggestion;
    if (!view || !wanted) return;
    const apply = (attempt: number) => {
      if (view.isDestroyed) return;
      if (view.composing && attempt < 20) return void window.setTimeout(() => apply(attempt + 1), 50);
      const now = taskDateAt(view.state, this.locale);
      if (!now || now.from !== wanted.from || now.hit.due !== wanted.hit.due || now.hit.repeat !== wanted.hit.repeat) return this.set(null);
      const task = view.state.doc.nodeAt(now.taskPos);
      if (task?.type.name !== "taskItem") return this.set(null);
      const tr = view.state.tr.delete(now.from, now.to);
      tr.setNodeMarkup(now.taskPos, undefined, { ...task.attrs, due: now.hit.due, ...(now.hit.repeat ? { repeat: now.hit.repeat } : {}) });
      view.dispatch(tr.scrollIntoView());
      this.set(null);
      view.focus();
    };
    apply(0);
  }
  // Enter or Tab take it, Escape keeps the text: only while the chip shows,
  // without modifiers and while no IME composes. Called first by the
  // editor's own key handler, ahead of every other Tab and Enter handling.
  keyDown(view: EditorView, event: KeyboardEvent) {
    if (!this.suggestion || event.isComposing || view.composing) return false;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
    if (event.key === "Enter" || event.key === "Tab") {
      this.accept();
      return true;
    }
    if (event.key === "Escape") {
      this.dismiss();
      return true;
    }
    return false;
  }
  // Escape: the words stay text; the chip does not come back for them.
  dismiss() {
    const view = this.view,
      now = this.suggestion;
    if (view && now) view.dispatch(view.state.tr.setMeta(taskDateKey, { from: now.from, raw: now.hit.raw }));
    this.set(null);
  }
}

function taskDateExtension(controller: TaskDateSuggestController) {
  return Extension.create({
    name: "taskDateSuggest",
    // Before the list and block shortcuts: Enter and Tab take the date.
    priority: 1050,
    addProseMirrorPlugins() {
      return [
        new Plugin<TaskDateDismissed>({
          key: taskDateKey,
          state: {
            init: () => null,
            apply: (tr, value) => {
              const meta = tr.getMeta(taskDateKey);
              if (meta !== undefined) return meta as TaskDateDismissed;
              return value && tr.docChanged ? { ...value, from: tr.mapping.map(value.from) } : value;
            },
          },
          view: (view) => {
            controller.view = view;
            return {
              update: (view, previous) => {
                const { state } = view;
                if (!view.hasFocus() || !view.editable) return controller.set(null);
                // Shown after typing (the text changed, the caret moved
                // with it); kept while it stays the same; moving the caret
                // alone onto a line that ends with a date shows nothing.
                const typed = previous.doc !== state.doc && previous.selection.from !== state.selection.from;
                const next = taskDateAt(state, controller.locale);
                const same = !!next && !!controller.suggestion && next.from === controller.suggestion.from && next.to === controller.suggestion.to;
                controller.set(next && (typed || same) ? next : null);
              },
              destroy: () => {
                if (controller.view === view) controller.view = null;
                controller.set(null);
              },
            };
          },
          props: {
            handleKeyDown: (view, event) => controller.keyDown(view, event),
            handleDOMEvents: {
              blur: () => {
                controller.set(null);
                return false;
              },
            },
          },
        }),
      ];
    },
  });
}

// The extension for the editor and the chip to render next to it.
export function useTaskDateSuggest() {
  const locale = useLocale();
  const [controller] = useState(() => new TaskDateSuggestController());
  controller.locale = locale;
  const extension = useMemo(() => taskDateExtension(controller), [controller]);
  const suggestion = useSyncExternalStore(controller.subscribe, controller.get, () => null);
  return { extension, controller, suggestion };
}

export function TaskDateSuggest({ suggest }: { suggest: ReturnType<typeof useTaskDateSuggest> }) {
  const { controller, suggestion } = suggest;
  if (!suggestion) return null;
  // Inside a dialog the chip lives in the dialog (its focus trap).
  const container = controller.view ? layerHost(controller.view.dom) : null;
  return <TaskDateChip controller={controller} suggestion={suggestion} container={container} />;
}

function TaskDateChip({ controller, suggestion, container }: { controller: TaskDateSuggestController; suggestion: TaskDateSuggestion; container: HTMLElement | null }) {
  const t = useT();
  const box = useRef<HTMLButtonElement>(null);
  const { hit } = suggestion;
  const date = dueLabel(hit.due);
  const repeat = hit.rule ? taskRepeatText(hit.rule, t) : "";
  const label = [date, repeat].filter(Boolean).join(" · ");
  // Ahead of the dialog of a record, which would close.
  useEffect(() => takeTextEscape(() => controller.view, () => !!controller.suggestion), [controller]);
  // Below the words (above when there is no room), placed through the
  // element's style object (strict CSP), as the emoji row.
  useLayoutEffect(() => {
    const el = box.current,
      view = controller.view;
    if (!el || !view || view.isDestroyed) return;
    let caret: { left: number; top: number; bottom: number };
    try {
      caret = view.coordsAtPos(Math.min(suggestion.from + (hit.raw ? 1 : 0), view.state.doc.content.size));
    } catch {
      return;
    }
    const place = placeAtCaret(caret, el.offsetHeight, popoverArea(el), { max: 60 });
    el.style.left = `${Math.max(8, Math.min(caret.left, window.innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = `${place.top}px`;
  });
  return createPortal(
    <button
      ref={box}
      type="button"
      className="task-date-suggest"
      data-no-edge-swipe=""
      // Clicks and taps keep the caret (and the keyboard) in the text.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => controller.accept()}
      aria-label={t(`Als Fälligkeit setzen: ${label}`, `Set as due date: ${label}`)}
      title={t("Enter oder Tab: als Fälligkeit setzen · Esc: Text behalten", "Enter or Tab: set as due date · Esc: keep the text")}
    >
      <span className="task-due-icon" aria-hidden="true">
        📅
      </span>
      <span className="task-date-suggest-label">{date}</span>
      {repeat && (
        <span className="task-date-suggest-repeat">
          <span aria-hidden="true">🔁</span> {repeat}
        </span>
      )}
      {hit.time && <small className="muted">{t(`ohne ${formatClockTime(hit.time)}`, `without ${formatClockTime(hit.time)}`)}</small>}
      <kbd aria-hidden="true">↵</kbd>
    </button>,
    container || document.body,
  );
}
