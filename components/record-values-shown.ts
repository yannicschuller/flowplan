"use client";
// A property of a record in the text (#1885) as the reader sees it, drawn
// into the editor's node (components/record-value-view.ts) and into stored
// HTML, which needs no editor.
import { tr } from "@/lib/locale-tag";
import { RECORD_VALUE_TEXT, recordValueHref, recordValueRef, type RecordValueRef } from "@/lib/record-value-ref";
import { openReference } from "./link-preview";
import { recordValue, subscribeRecordValues } from "./record-value-store";
import { chipClass, recordValueText } from "./record-value-text";

export function draw(content: HTMLElement, label: HTMLElement, ref: RecordValueRef | null) {
  const value = ref ? recordValue(ref) : null;
  const text = value ? recordValueText(value) : "";
  const state = value === undefined ? "loading" : value === null ? "unavailable" : text ? "value" : "empty";
  const line = state === "loading" ? RECORD_VALUE_TEXT : state === "unavailable" ? tr("Nicht verfügbar", "Not available") : text || tr("Leer", "Empty");
  const record = value ? value.record || tr("Ohne Titel", "Untitled") : "";
  const title = value ? tr(`${value.property} von ${record}: ${line}`, `${value.property} of ${record}: ${line}`) : "";
  const drawn = JSON.stringify([state, line, title, value?.chips]);
  if (label.dataset.drawn === drawn) return;
  label.dataset.drawn = drawn;
  label.dataset.state = state;
  label.classList.toggle("linked", !!value);
  label.title = title;
  if (value) {
    label.setAttribute("role", "link");
    label.setAttribute("aria-label", title);
  } else {
    label.removeAttribute("role");
    label.removeAttribute("aria-label");
  }
  if (value?.chips?.length)
    content.replaceChildren(
      ...value.chips.map((chip) => {
        const element = document.createElement("span");
        element.className = chipClass(chip);
        element.textContent = chip.text;
        return element;
      }),
    );
  else content.textContent = line;
}
export const opens = (event: MouseEvent) => event.button === 0 && !event.shiftKey && !event.altKey;

// The elements of stored HTML (reading mode, embeds, feeds); returns the
// cleanup. Published pages and share links carry no reference: there they
// say "Not available" and nothing is asked for.
export function mountRecordValues(root: HTMLElement): () => void {
  const mounted = [...root.querySelectorAll<HTMLElement>("span[data-record-value]")].map((element) => {
    const ref = recordValueRef(element.getAttribute("data-record-value"), element.getAttribute("data-record-field"));
    const content = document.createElement("span");
    content.className = "live-value-content";
    element.replaceChildren(content);
    delete element.dataset.drawn;
    const redraw = () => {
      draw(content, element, ref);
      if (element.classList.contains("linked")) element.tabIndex = 0;
      else element.removeAttribute("tabindex");
    };
    redraw();
    const click = (event: MouseEvent) => {
      if (!opens(event) || !ref || !recordValue(ref)) return;
      event.preventDefault();
      event.stopPropagation();
      openReference(recordValueHref(ref), event);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Enter" || !ref || !recordValue(ref)) return;
      event.preventDefault();
      openReference(recordValueHref(ref));
    };
    element.addEventListener("click", click);
    element.addEventListener("keydown", key);
    return {
      redraw,
      destroy() {
        element.removeEventListener("click", click);
        element.removeEventListener("keydown", key);
      },
    };
  });
  if (!mounted.length) return () => {};
  const unsubscribe = subscribeRecordValues(() => mounted.forEach((m) => m.redraw()));
  return () => {
    unsubscribe();
    mounted.forEach((m) => m.destroy());
  };
}
