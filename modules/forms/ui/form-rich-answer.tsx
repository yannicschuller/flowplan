"use client";
// A long text question with formatting and pictures (#1269): the small
// editor (modules/forms/ui/form-rich-answer-editor.tsx) is loaded on demand, only
// on forms that have such a question. Until it is there – or if it cannot
// load – a plain text field takes its place; what is typed there is kept
// as plain text.
import { useEffect, useState } from "react";
import { plainToRichAnswer, richAnswerPlain } from "@/modules/database-model/form-rich-text";

const load = () => import("./form-rich-answer-editor");
let loaded: Awaited<ReturnType<typeof load>>["default"] | null = null;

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
  const [Editor, setEditor] = useState(() => loaded);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState(() => richAnswerPlain(value));
  useEffect(() => {
    if (Editor) return;
    let live = true;
    load().then(
      (m) => {
        loaded = m.default;
        if (live) setEditor(() => m.default);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [Editor]);
  if (Editor && !failed)
    return <Editor value={value} onChange={onChange} label={label} pictures={pictures} upload={upload} disabled={disabled} describedBy={describedBy} />;
  return (
    <textarea
      className="form-rich-fallback"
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
}
