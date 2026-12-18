"use client";
// A date typed at the end of a task's line, offered as its due date (#996):
// "Bericht morgen" shows a chip "📅 Morgen" at the caret; Enter, Tab or a
// click make it the task's due date (and repeat, "jeden Montag") and take
// the words out of the text; Escape leaves the text as it is. The words are
// the ones of "Aufgabe hinzufügen" in My tasks (modules/tasks/task-date-suggest.ts).
//
// Only in the line of a task (its first paragraph), with the caret right
// after the words just typed – not in code or a link, not after moving the
// caret onto an older line. Keys are taken only while the chip shows and no
// IME composes (Android keyboards, #916), and a pick waits for a running
// composition to end before the text changes.
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Extension } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { useLocale, useT } from "@/modules/i18n/ui/i18n";
import { layerHost } from "@/modules/ui/ui/layer-host";
import { popoverArea } from "@/modules/ui/ui/keyboard-area";
import { placeAtCaret } from "@/modules/ui/caret-popover";
import { dueLabel } from "@/modules/document-model/task-due";
import { taskRepeatText } from "@/modules/document-model/task-repeat";
import { taskDateAt, taskDateKey, type TaskDateDismissed, type TaskDateSuggestion } from "@/modules/tasks/task-date-suggest";
import { formatClockTime } from "@/modules/ui/clock";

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
      if (view.composing && attempt < 20) {
        window.setTimeout(() => apply(attempt + 1), 50);
        return;
      }
      const now = taskDateAt(view.state, this.locale);
      if (!now || now.from !== wanted.from || now.hit.due !== wanted.hit.due || now.hit.repeat !== wanted.hit.repeat) return this.set(null);
      const task = view.state.doc.nodeAt(now.taskPos);
      if (task?.type.name !== "taskItem") return this.set(null);
      const tr = view.state.tr.delete(now.from, now.to);
      tr.setNodeMarkup(now.taskPos, undefined, { ...task.attrs, due: now.hit.due, ...(!!now.hit.repeat && { repeat: now.hit.repeat }) });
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
              const meta: TaskDateDismissed | undefined = tr.getMeta(taskDateKey);
              if (meta !== undefined) return meta;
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
  const [controller] = useState(() => {
    const initial = new TaskDateSuggestController();
    initial.locale = locale;
    return initial;
  });
  const controllerRef = useRef(controller);
  useLayoutSync(() => {
    controllerRef.current.locale = locale;
  }, [locale]);
  const extension = useMemo(() => taskDateExtension(controller), [controller]);
  const suggestion = useSyncExternalStore(controller.subscribe, controller.get, () => null);
  return { extension, controller, suggestion };
}

// The repeat and "ohne … Uhr" beside the date.
const SIDE_TEXT = "overflow-hidden text-ellipsis text-secondary-text font-[450]";

export function TaskDateSuggest({ suggest }: { suggest: ReturnType<typeof useTaskDateSuggest> }) {
  const { controller, suggestion } = suggest;
  if (!suggestion) return null;
  // Inside a dialog the chip lives in the dialog (its focus trap).
  const container = controller.view ? layerHost(controller.view.dom) : null;
  return <TaskDateChip controller={controller} suggestion={suggestion} container={container} />;
}

function TaskDateChip({ controller, suggestion, container }: { controller: TaskDateSuggestController; suggestion: TaskDateSuggestion; container: HTMLElement | null }) {
  const t = useT();
  const { hit } = suggestion;
  const date = dueLabel(hit.due);
  const repeat = hit.rule ? taskRepeatText(hit.rule, t) : "";
  const label = [date, repeat].filter(Boolean).join(" · ");
  // Below the words (above when there is no room), placed through the
  // element's style object (strict CSP), as the emoji row.
  const placeChip = (el: HTMLButtonElement | null) => {
    const view = controller.view;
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
  };
  return createPortal(
    <button
      ref={placeChip}
      type="button"
      className="task-date-suggest position-fixed z-400 inline-flex items-center gap-1.5 max-w-[min(22.5rem,calc(100vw-1rem))] py-1 pr-1.5 pl-2.5 [border:0] rounded-control [background:var(--bg)] text-foreground shadow-date-suggest text-md font-[550] whitespace-nowrap cursor-pointer origin-top-left animate-menu-in hover-any:[background:var(--hover)]"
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
      <span>{date}</span>
      {repeat && (
        <span className={SIDE_TEXT}>
          <span aria-hidden="true">🔁</span> {repeat}
        </span>
      )}
      {hit.time && <small className={`muted ${SIDE_TEXT}`}>{t(`ohne ${formatClockTime(hit.time)}`, `without ${formatClockTime(hit.time)}`)}</small>}
      <kbd aria-hidden="true" className="py-px px-1.5 rounded-[0.375rem] bg-surface shadow-inset-border text-muted-foreground text-xs">
        ↵
      </kbd>
    </button>,
    container || document.body,
  );
}
