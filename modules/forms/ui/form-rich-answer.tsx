"use client";
// A long text question with formatting and pictures (#1269): the small
// editor (modules/forms/ui/form-rich-answer-editor.tsx) is loaded on demand, only
// on forms that have such a question. Until it is there – or if it cannot
// load – a plain text field takes its place; what is typed there is kept
// as plain text.
import { lazy, Suspense, useState, useSyncExternalStore } from "react";
import { plainToRichAnswer, richAnswerPlain } from "@/modules/database-model/form-rich-text";

// The editor's module, shared by every question of the page: the first
// question that shows starts loading it; a failed load is tried again by
// the next question that shows. The editor is rendered once it is there.
const load = () => import("./form-rich-answer-editor");
const LoadedEditor = lazy(load);
let loaded = false;
let loading = false;
const listeners = new Set<() => void>();
function subscribeEditor(listener: () => void) {
  listeners.add(listener);
  if (!loaded && !loading) {
    loading = true;
    load().then(
      () => {
        loaded = true;
        loading = false;
        for (const notify of listeners) notify();
      },
      () => {
        loading = false;
      },
    );
  }
  return () => {
    listeners.delete(listener);
  };
}
const editorLoaded = () => loaded;
const notLoaded = () => false;

export function FormRichAnswer({
  value,
  onChange,
  label,
  pictures,
  upload,
  disabled = false,
  describedBy,
}: {
  value: string;
  onChange: (markdown: string) => void;
  label: string;
  // Pictures can be added (the answer goes into the record's document).
  pictures: boolean;
  // A member's in-app form stores pictures right away.
  upload?: (file: File) => Promise<string>;
  disabled?: boolean;
  describedBy?: string;
}) {
  const ready = useSyncExternalStore(subscribeEditor, editorLoaded, notLoaded);
  const [text, setText] = useState(() => richAnswerPlain(value));
  const plain = (
    <textarea
      aria-label={label}
      aria-describedby={describedBy}
      rows={5}
      maxLength={10000}
      disabled={disabled}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(plainToRichAnswer(e.target.value));
      }}
    />
  );
  if (!ready) return plain;
  return (
    <Suspense fallback={plain}>
      <LoadedEditor value={value} onChange={onChange} label={label} pictures={pictures} upload={upload} disabled={disabled} describedBy={describedBy} />
    </Suspense>
  );
}
