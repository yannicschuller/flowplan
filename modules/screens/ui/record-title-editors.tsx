import { useEffect, useId, useRef, useState } from "react";
import { parseTitleInput, titleDisplayText, titleEditText, titlePlaceholder } from "@/modules/database-model/title-input";
import { useT } from "@/modules/i18n/ui/i18n";
import type { Field, MemberProfile } from "@/modules/shared/types";

function useTitleTextarea(focus: boolean, shown: string) {
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!focus) return;
    input.current?.focus();
    input.current?.select();
  }, [focus]);
  // One line that grows with long titles, also when the width changes
  // (the dialog opens with an animation, phones rotate).
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [shown]);
  return input;
}

// Title of a record, edited in place. Enter, leaving the field and closing
// the record save. Escape closes the record (the dialog hears it before the
// field) and unmounts the field without a blur, so what was typed is saved
// when the field goes – like the record's text.
export function RowTitle({
  value,
  focus,
  onSave,
}: {
  value: string;
  focus: boolean;
  onSave: (title: string) => unknown;
}) {
  const t = useT();
  const [draft, setDraft] = useState(value);
  // Typed and not saved yet.
  const typed = useRef<string | null>(null);
  const latest = useRef({ value, onSave });
  useEffect(() => {
    latest.current = { value, onSave };
  });
  const save = useRef(() => {
    if (typed.current === null) return;
    const title = typed.current.replace(/\s+/g, " ").trim();
    typed.current = null;
    if (title !== latest.current.value) void latest.current.onSave(title);
  }).current;
  useEffect(() => () => save(), [save]);
  useEffect(() => {
    setDraft(value);
    typed.current = null;
  }, [value]);
  const input = useTitleTextarea(focus, draft);
  return (
    <textarea
      ref={input}
      className="row-title-input"
      aria-label={t("Titel des Eintrags", "Record title")}
      placeholder={t("Ohne Titel", "Untitled")}
      rows={1}
      value={draft}
      onChange={(e) => {
        typed.current = e.target.value.replace(/\n/g, "");
        setDraft(typed.current);
      }}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        } else if (e.key === "Escape") e.stopPropagation();
      }}
    />
  );
}

// A title of another type than text (#529) – a date, number, select or
// person: shown as the table shows it ("23. Nov. 2026", "12,5 kg"), typed
// as text on focus ("23.11.2026") and read into the stored value
// (modules/database-model/title-input.ts). What cannot be read stays in the field with a hint
// below it; nothing is saved then.
export function TypedTitle({
  field,
  value,
  members,
  focus,
  onSave,
}: {
  field: Field;
  value: unknown;
  members: MemberProfile[];
  focus: boolean;
  onSave: (value: unknown) => unknown;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => titleEditText(field, value, { members }));
  const [error, setError] = useState("");
  const errorId = useId();
  // Typed and not saved yet.
  const typed = useRef<string | null>(null);
  const latest = useRef({ field, value, members, onSave, t });
  useEffect(() => {
    latest.current = { field, value, members, onSave, t };
  });
  // Reads what was typed; true when it was saved or nothing changed.
  const save = useRef(() => {
    if (typed.current === null) return true;
    const { field, value, members, onSave, t } = latest.current;
    const result = parseTitleInput(field, typed.current, { t, members, current: value });
    if (!result.ok) {
      setError(result.error);
      return false;
    }
    typed.current = null;
    setError("");
    if (JSON.stringify(result.value ?? null) !== JSON.stringify(value ?? null)) void onSave(result.value);
    return true;
  }).current;
  useEffect(() => () => void save(), [save]);
  useEffect(() => {
    if (typed.current !== null) return;
    setDraft(titleEditText(field, value, { members }));
    setError("");
  }, [field, value, members]);
  const shown = editing || error ? draft : titleDisplayText(field, value, { members });
  const input = useTitleTextarea(focus, shown);
  return (
    <span className="row-title-typed min-w-[0] flex">
      <textarea
        ref={input}
        className="row-title-input"
        aria-label={t(`Titel des Eintrags (${field.name})`, `Record title (${field.name})`)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        placeholder={titlePlaceholder(field, t)}
        rows={1}
        value={shown}
        onFocus={() => setEditing(true)}
        onChange={(e) => {
          typed.current = e.target.value.replace(/\n/g, "");
          setDraft(typed.current);
          setError("");
        }}
        onBlur={() => {
          save();
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            // A value that cannot be read keeps the focus with its hint.
            if (save()) e.currentTarget.blur();
          } else if (e.key === "Escape") e.stopPropagation();
        }}
      />
      {error && (
        <span id={errorId} className="row-title-error block mt-fixed-4 [font-size:var(--text-md)] [font-weight:400] [letter-spacing:normal] text-[var(--required-missing)] whitespace-normal" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
