"use client";
// The title field above a page: one line of text, typed like an <input>,
// that wraps onto further lines where the column is too narrow for it
// instead of being cut off – a journal day's "Dienstag, 10. November 2026"
// is wider than a phone, a long title wider than a tablet's column (#643;
// app/globals.css, `.page-title`). Enter goes on to the text below, and a
// pasted line break becomes a space.
import { toStartOfText } from "@/lib/typed-ahead";
import { useEffect, useLayoutEffect, useRef, type TextareaHTMLAttributes } from "react";

export function PageTitleField(props: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "rows" | "value">) {
  const { onKeyDown, onInput, defaultValue, ...rest } = props;
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // As high as its lines (`field-sizing` is not everywhere yet).
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      // Hidden (a board being presented) it has no width, and no lines to
      // measure: it comes back as high as it was.
      if (!el.clientWidth || el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    observer.observe(el);
    el.addEventListener("input", fit);
    // Web fonts change the width of the text.
    void document.fonts?.ready.then(fit);
    return () => {
      observer.disconnect();
      el.removeEventListener("input", fit);
    };
  }, []);
  // The title changed elsewhere, or came fresh after a kept copy of the page:
  // the field takes it, unless somebody is writing here or wrote something
  // that is not saved yet.
  const shown = useRef(String(defaultValue ?? ""));
  useEffect(() => {
    const el = ref.current,
      next = String(defaultValue ?? "");
    if (!el || next === shown.current) return;
    if (el.value !== next) {
      if (el === document.activeElement || el.value !== shown.current) return;
      el.value = next;
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    }
    shown.current = next;
  }, [defaultValue]);
  return (
    <textarea
      ref={ref}
      rows={1}
      defaultValue={defaultValue}
      {...rest}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          toStartOfText(e.currentTarget);
        }
        onKeyDown?.(e);
      }}
      onInput={(e) => {
        const el = e.currentTarget;
        if (/[\r\n]/.test(el.value)) {
          const caret = el.selectionStart;
          el.value = el.value.replace(/\r\n?|\n/g, " ");
          el.setSelectionRange(caret, caret);
        }
        onInput?.(e);
      }}
    />
  );
}
