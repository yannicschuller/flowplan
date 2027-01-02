// The description of a property or a view (#2136), shown at its name: when
// pointing at it, when reached with the keyboard, and on a tap where a tap
// does nothing else. One small box for the whole page, drawn without React:
// a table has many names, and none of them should draw the table again.
import { onWindowResize } from "./window-resize";

const WAIT_MS = 350;
const GAP = 6;
const EDGE = 8;

let box: HTMLElement | null = null;
let at: HTMLElement | null = null;
let unresize: (() => void) | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

export function hideDescription() {
  clearTimeout(timer);
  if (!at) return;
  at = null;
  box?.remove();
  document.removeEventListener("pointermove", moved);
  document.removeEventListener("pointerdown", hideDescription, true);
  document.removeEventListener("scroll", hideDescription, true);
  unresize?.();
  window.removeEventListener("keydown", pressed, true);
}
// A name that is drawn anew sends no "leave": so the pointer itself is asked.
function moved(e: PointerEvent) {
  if (!at?.isConnected || !at.contains(e.target as Node)) hideDescription();
}
// Escape closes this first, the dialog around it only after that.
function pressed(e: KeyboardEvent) {
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
  }
  hideDescription();
}

export function showDescription(el: HTMLElement, name: string, text: string) {
  hideDescription();
  if (!el.isConnected) return;
  box ??= Object.assign(document.createElement("div"), { className: "description-tip" });
  // Screen readers have the text at the name itself (aria-description).
  box.setAttribute("aria-hidden", "true");
  const title = document.createElement("strong");
  title.textContent = name;
  box.replaceChildren(title, text);
  document.body.append(box);
  const target = el.getBoundingClientRect(),
    own = box.getBoundingClientRect();
  const below = target.bottom + GAP;
  const top = below + own.height + EDGE <= window.innerHeight ? below : Math.max(EDGE, target.top - GAP - own.height);
  box.style.top = `${top}px`;
  box.style.left = `${Math.max(EDGE, Math.min(target.left, window.innerWidth - own.width - EDGE))}px`;
  at = el;
  document.addEventListener("pointermove", moved);
  document.addEventListener("pointerdown", hideDescription, true);
  document.addEventListener("scroll", hideDescription, true);
  unresize = onWindowResize({ close: hideDescription, place: hideDescription });
  window.addEventListener("keydown", pressed, true);
}

/** What a name needs to show its description; nothing without one. */
export function described(name: string, text: string | undefined) {
  if (!text) return {};
  return {
    "aria-description": text,
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType !== "mouse") return;
      const el = e.currentTarget;
      clearTimeout(timer);
      timer = setTimeout(() => showDescription(el, name, text), WAIT_MS);
    },
    onPointerLeave: () => hideDescription(),
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      if (e.currentTarget.matches(":focus-visible")) showDescription(e.currentTarget, name, text);
    },
    onBlur: () => hideDescription(),
  };
}
