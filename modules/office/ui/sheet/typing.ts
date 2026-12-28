// Typing into a cell that is only selected. The grid keeps the focus on an
// element nobody can write in: single keys reach it, but an input method
// (Chinese, Japanese, accents), dictation and the emoji picker only write
// into a field. So the focus goes to the field the grid writes in once a cell
// is open, which is there all the time, out of sight (office-sheet.css). Its
// keys go on to the grid as before; only what does not come as a key opens
// the cell, and the field simply goes on taking it.
const ROOT = ".ic-workbook-container",
  FIELD = ".ic-worksheet-editor-wrapper textarea",
  CLOSED = "ic-editor-container--hidden";

// The field while no cell is open: nobody writes in it yet.
export const waiting = (target: EventTarget | null) => target instanceof HTMLTextAreaElement && target.matches(FIELD) && !!target.parentElement?.classList.contains(CLOSED);

// Kinds of input that are text.
export const isText = (type: string) => /^insert(Text|CompositionText|ReplacementText|FromDictation|FromComposition)$/.test(type);
// A key the input method takes for itself.
export const composes = (event: { isComposing: boolean; keyCode: number }) => event.isComposing || event.keyCode === 229;

export function catchTyping(host: HTMLElement): () => void {
  // With a finger every tap on a cell would bring up the keyboard.
  const mouse = window.matchMedia("(pointer: fine)");
  let finger = false,
    begun = false;
  const root = () => host.querySelector<HTMLElement>(ROOT);
  const pass = (key: string, from?: KeyboardEvent) => {
    const copy = new KeyboardEvent("keydown", from ?? { key, bubbles: true, cancelable: true });
    root()?.dispatchEvent(copy);
    return copy;
  };
  // After the grid has placed its own selection.
  const focused = () => {
    if (document.activeElement !== root() || !mouse.matches || finger) return;
    queueMicrotask(() => {
      const field = host.querySelector<HTMLTextAreaElement>(FIELD);
      if (field && !field.disabled && document.activeElement === root()) field.focus({ preventScroll: true });
    });
  };
  const pressed = (event: PointerEvent) => {
    finger = event.pointerType === "touch";
  };
  const key = (event: KeyboardEvent) => {
    const { target } = event;
    if (!(target instanceof HTMLTextAreaElement) || !host.contains(target)) return;
    // Enter and the arrows choose among its suggestions.
    if (composes(event)) return event.stopImmediatePropagation();
    if (!waiting(target) || event.defaultPrevented || /^(Control|Shift|Alt|AltGraph|Meta|CapsLock|Dead)$/.test(event.key)) return;
    event.stopImmediatePropagation();
    if (pass(event.key, event).defaultPrevented) event.preventDefault();
  };
  // As if the person had begun with an empty cell.
  const open = (event: Event) => {
    const { target } = event;
    if (!(target instanceof HTMLTextAreaElement) || !waiting(target)) return;
    if (event instanceof InputEvent && !isText(event.inputType)) return event.preventDefault();
    target.value = "";
    pass("Backspace");
    begun = event.type === "compositionstart";
  };
  // Given up without a text: the cell keeps what it had.
  const closed = ({ target }: Event) => {
    if (!begun) return;
    begun = false;
    setTimeout(() => {
      if (target instanceof HTMLTextAreaElement && !waiting(target) && !target.value) target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
  };
  host.addEventListener("focusin", focused);
  host.addEventListener("pointerdown", pressed, true);
  host.addEventListener("compositionstart", open, true);
  host.addEventListener("compositionend", closed, true);
  host.addEventListener("beforeinput", open, true);
  window.addEventListener("keydown", key, true);
  focused();
  return () => {
    host.removeEventListener("focusin", focused);
    host.removeEventListener("pointerdown", pressed, true);
    host.removeEventListener("compositionstart", open, true);
    host.removeEventListener("compositionend", closed, true);
    host.removeEventListener("beforeinput", open, true);
    window.removeEventListener("keydown", key, true);
  };
}
