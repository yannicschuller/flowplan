// From "Neue Seite" to writing (components/workspace-app.tsx): the page is
// created, the dialog closes, the page opens, its text loads. Whoever types
// on meanwhile would write into the closing dialog, press the button the
// focus went back to, or type in front of the title. So the keys are kept
// from the moment the page is asked for until the caret stands where the
// writing goes – the first line of the text, or the title of a page without
// a name – and are typed there. A press elsewhere, or the focus in another
// field, ends it: then the caret stays where the person put it.
import type { Editor } from "@tiptap/core";

// The texts that have loaded (components/editor.tsx, components/encrypted-
// editor.tsx): typed earlier, the words would meet the loading document.
const loaded = new WeakSet<Element>();
export const textLoaded = (dom: Element) => void loaded.add(dom);

const TITLE = "textarea.page-title";
const FIELD = "input, textarea, select, [contenteditable='true']";
// The keys are held no longer than this; what was typed until then still
// goes into the text when it loads later (the caret is not moved then).
const WAIT_MS = 10_000;
const GIVE_UP_MS = 60_000;

export type TypedAhead = {
  // The page exists: where its caret goes, once `shown` says the page is
  // on the screen (null: the person is on another page by now).
  into: (target: "text" | "title" | "title-end", shown: () => boolean | null) => void;
  // Ends it here (not created, or a field of its own takes over): what was
  // typed meanwhile.
  cancel: () => string;
  // The person went on somewhere else meanwhile.
  left: () => boolean;
};

// The page's text, once it has loaded.
const shownText = () => {
  for (const dom of document.querySelectorAll<HTMLElement & { editor?: Editor }>("main .ProseMirror")) if (loaded.has(dom) && dom.editor) return dom.editor;
  return null;
};

// What a key press adds: a character, a new line, one less (null: not
// typing – a shortcut, an arrow, part of a composition).
export function typedKey(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "isComposing"> & { getModifierState?: (key: string) => boolean }): string | null {
  if (event.isComposing) return null;
  if (event.key === "Enter") return event.ctrlKey || event.metaKey ? null : "\n";
  if (event.key === "Backspace") return "\b";
  if ([...event.key].length !== 1) return null;
  // AltGr counts as Ctrl on Windows.
  return (event.ctrlKey || event.metaKey) && !event.getModifierState?.("AltGraph") ? null : event.key;
}
export const addTyped = (typed: string, key: string) => (key === "\b" ? [...typed].slice(0, -1).join("") : typed + key);

export function typeAhead(): TypedAhead {
  let typed = "";
  // The person went on elsewhere.
  let moved = false;
  let done = false;
  const before = document.activeElement;
  // Another field has the focus by now (the search, opened meanwhile): what
  // is typed belongs there.
  const otherField = () => {
    const now = document.activeElement;
    return !!now && now !== before && !now.closest(".np-dialog") && !now.matches(TITLE) && now.matches(FIELD);
  };
  const keydown = (event: KeyboardEvent) => {
    if (otherField()) return press();
    const key = typedKey(event);
    if (key === null) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    typed = addTyped(typed, key);
  };
  // On-screen keyboards name no key; what they insert comes here.
  const input = (event: InputEvent) => {
    if (otherField()) return press();
    if (event.inputType !== "insertText" || !event.data || !event.cancelable) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    typed += event.data;
  };
  const press = () => {
    moved = true;
    release();
  };
  const release = () => {
    window.removeEventListener("keydown", keydown, true);
    window.removeEventListener("beforeinput", input, true);
    window.removeEventListener("pointerdown", press, true);
  };
  window.addEventListener("keydown", keydown, true);
  window.addEventListener("beforeinput", input, true);
  window.addEventListener("pointerdown", press, true);
  const elsewhere = () => {
    // A dialog of the page itself (a draw.io template opens its editor).
    if ([...document.querySelectorAll('[role="dialog"]')].some((dialog) => !dialog.matches(".np-dialog"))) return true;
    return moved || otherField();
  };
  const finish = () => {
    done = true;
    release();
  };
  return {
    left: () => moved,
    cancel: () => {
      finish();
      return typed.replace(/\n/g, " ");
    },
    into: (target, shown) => {
      if (done) return;
      const started = Date.now();
      const step = () => {
        if (done) return;
        const here = shown();
        const waited = Date.now() - started;
        if (here === null || waited > GIVE_UP_MS) return finish();
        if (waited > WAIT_MS && !moved) press();
        const place = target === "text" ? shownText() : document.querySelector<HTMLTextAreaElement>(TITLE);
        // The dialog gives the focus back as it leaves: only after that.
        if (!here || !place || document.querySelector(".np-dialog")) return void setTimeout(step, 30);
        const stay = elsewhere();
        finish();
        if (place instanceof HTMLTextAreaElement) {
          intoTitle(place, typed, target === "title", !stay);
        } else {
          intoText(place, typed, !stay);
        }
      };
      step();
    },
  };
}

// Enter in a page's title: the caret goes to the start of the text below it.
// Nothing happens without one (a database, a board) or before it has loaded.
export function toStartOfText(title: Element) {
  for (const dom of title.closest("article")?.querySelectorAll<HTMLElement & { editor?: Editor }>(".ProseMirror") ?? []) {
    const { editor } = dom;
    if (!loaded.has(dom) || !editor || editor.isDestroyed || !editor.isEditable) continue;
    let start = -1;
    editor.state.doc.descendants((node, pos) => {
      if (start < 0 && node.isTextblock) start = pos + 1;
      return start < 0;
    });
    if (start > 0) editor.chain().setTextSelection(start).scrollIntoView().run();
    editor.view.focus();
    return;
  }
}

// The title: nothing stands in front of what is typed, and a page without a
// name (the target "title") has nothing in it to keep.
function intoTitle(title: HTMLTextAreaElement, typed: string, replace: boolean, focus: boolean) {
  const end = title.value.length;
  if (focus) {
    title.focus();
    title.setSelectionRange(replace ? 0 : end, end);
  }
  const words = typed.replace(/\n/g, " ").trimEnd();
  if (!words) return;
  title.setRangeText(words, replace ? 0 : end, end, "end");
  title.dispatchEvent(new Event("input", { bubbles: true }));
}

// Where writing starts: the first empty line (of a template: below its
// first heading), else the end of the first line – never in front of text.
export function firstLine(doc: Editor["state"]["doc"]): number {
  let empty = -1,
    first = -1;
  doc.descendants((node, pos) => {
    if (empty >= 0) return false;
    if (!node.isTextblock) return true;
    if (first < 0) first = pos + 1 + node.content.size;
    if (!node.content.size) empty = pos + 1;
    return false;
  });
  return empty >= 0 ? empty : first;
}

function intoText(editor: Editor, typed: string, focus: boolean) {
  if (editor.isDestroyed || !editor.isEditable) return;
  const at = firstLine(editor.state.doc);
  if (at < 0) return;
  if (focus) {
    editor.commands.setTextSelection(at);
    editor.view.focus();
  } else if (typed) editor.commands.setTextSelection(at);
  // As keys, so "- " still becomes a list and "/" opens the menu.
  for (const key of typed) {
    const { view } = editor;
    if (key === "\n") {
      const enter = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true });
      view.someProp("handleKeyDown", (handle) => handle(view, enter) || undefined);
      continue;
    }
    const { from, to } = view.state.selection;
    const insert = () => view.state.tr.insertText(key, from, to).scrollIntoView();
    if (!view.someProp("handleTextInput", (handle) => handle(view, from, to, key, insert) || undefined)) view.dispatch(insert());
  }
}
