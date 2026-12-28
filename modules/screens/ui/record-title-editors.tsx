import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { useEffectEvent, useId, useRef, useState } from "react";
import { parseTitleInput, titleDisplayText, titleEditText, titlePlaceholder } from "@/modules/database-model/title-input";
import { useT } from "@/modules/i18n/ui/i18n";
import { tellReplaced } from "@/modules/databases/ui/replaced-draft";
import type { Field, MemberProfile, Row } from "@/modules/shared/types";

function fitTitle(el: HTMLTextAreaElement) {
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

function useTitleTextarea(focus: boolean, shown: string, save: () => void) {
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutSync(() => {
    if (!focus) return;
    input.current?.focus();
    input.current?.select();
  }, [focus]);
  const fitted = useRef<string | null>(null);
  useLayoutSync(() => {
    if (!input.current || fitted.current === shown) return;
    fitTitle(input.current);
    fitted.current = shown;
  }, [shown]);
  const saveOnClose = useEffectEvent(save);
  useSubscription(() => {
    const el = input.current;
    if (!el) return () => {};
    const observer = new ResizeObserver(() => fitTitle(el));
    observer.observe(el);
    return () => {
      observer.disconnect();
      saveOnClose();
    };
  }, []);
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
  onSave: (title: string) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState({ value, text: value, revision: 0 });
  const typed = useRef<typeof draft | null>(null);
  if (draft.value !== value) setDraft({ value, text: value, revision: draft.revision + 1 });
  function save() {
    if (typed.current?.revision !== draft.revision) return;
    const title = typed.current.text.replace(/\s+/g, " ").trim();
    typed.current = null;
    if (title !== value) onSave(title);
  }
  // Another title arrived while somebody was typing here: said, with their text.
  useLayoutSync(() => {
    const replaced = typed.current;
    if (!replaced || replaced.value === value) return;
    typed.current = null;
    if (replaced.text.trim() !== value) tellReplaced(replaced.text);
  }, [value]);
  const input = useTitleTextarea(focus, draft.text, save);
  return (
    <textarea
      ref={input}
      className="row-title-input"
      aria-label={t("Titel des Eintrags", "Record title")}
      placeholder={t("Ohne Titel", "Untitled")}
      rows={1}
      value={draft.text}
      onChange={(e) => {
        const text = e.target.value.replace(/\n/g, "");
        typed.current = { ...draft, text };
        setDraft(typed.current);
      }}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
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
  value: Row["cells"][string];
  members: MemberProfile[];
  focus: boolean;
  onSave: (value: Row["cells"][string]) => void;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<{
    text: string;
    saved?: { field: Field; value: Row["cells"][string]; members: MemberProfile[] };
  } | null>(null);
  const [error, setError] = useState("");
  const errorId = useId();
  // Typed and not saved yet.
  const typed = useRef<string | null>(null);
  const saved = draft?.saved;
  if (saved && (saved.field !== field || !Object.is(saved.value, value) || saved.members !== members)) {
    setDraft(null);
  }
  function save() {
    if (typed.current === null) return true;
    const result = parseTitleInput(field, typed.current, { t, members, current: value });
    if (!result.ok) {
      setError(result.error);
      return false;
    }
    setDraft({ text: typed.current, saved: { field, value, members } });
    typed.current = null;
    setError("");
    if (JSON.stringify(result.value ?? null) !== JSON.stringify(value ?? null)) onSave(result.value);
    return true;
  }
  const shown = editing || error
    ? draft?.text ?? titleEditText(field, value, { members })
    : titleDisplayText(field, value, { members });
  const input = useTitleTextarea(focus, shown, save);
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
          setDraft({ text: typed.current });
          setError("");
        }}
        onBlur={() => {
          save();
          setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            // A value that cannot be read keeps the focus with its hint.
            if (save()) e.currentTarget.blur();
          } else if (e.key === "Escape") e.stopPropagation();
        }}
      />
      {error && (
        <span id={errorId} className="row-title-error block mt-fixed-4 [font-size:var(--text-md)] [font-weight:400] [letter-spacing:normal] text-(--required-missing) whitespace-normal" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
