"use client";
// The message of a database rule's notification (#330): the small editor
// of formatted text (modules/databases/ui/rich-text-editor.tsx, loaded on demand) in
// the dialect of notifications – bold, italic, underline, strike, code,
// links, line breaks, @mentions of members (shown only, nobody is notified
// by them) and $formulas$. Until it is there – or if it cannot load – a
// plain text field takes its place. Workflows have their own field with
// placeholders (workflow/notify-message-input.tsx).
import { useRef, useState } from "react";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { At } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { notifyPlain } from "@/modules/notifications/notify-text";
import type { MentionPerson, RichTextHandle } from "@/modules/databases/ui/rich-text-editor";

const load = () => import("@/modules/databases/ui/rich-text-editor");
let loaded: Awaited<ReturnType<typeof load>>["default"] | null = null;

async function loadEditor() {
  loaded ??= (await load()).default;
  return loaded;
}

export function useNotifyEditor() {
  const [Editor, setEditor] = useState(() => loaded);
  const [failed, setFailed] = useState(false);
  useAbortableTask(loadEditor, {
    onSuccess: (editor) => setEditor(() => editor),
    onError: () => setFailed(true),
  });
  return { Editor, failed };
}

export function NotifyTextInput({ value, onChange, label, members, maxLength, placeholder, disabled = false }: { value: string; onChange: (text: string) => void; label: string; members: MentionPerson[]; maxLength: number; placeholder?: string; disabled?: boolean }) {
  const t = useT();
  const { Editor, failed } = useNotifyEditor();
  const handle = useRef<RichTextHandle | null>(null);
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="flex items-start gap-1 [&>:first-child]:min-w-0 [&>:first-child]:flex-1">
        {failed ? (
          <input aria-label={label} value={value} maxLength={maxLength} placeholder={placeholder} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
        ) : Editor ? (
          <Editor value={value} onChange={onChange} commit="change" multiline formats="notify" members={members} label={label} placeholder={placeholder} disabled={disabled} handle={handle} />
        ) : (
          <span className="rich-text-input loading" aria-hidden>
            {notifyPlain(value) || placeholder || "…"}
          </span>
        )}
        {Editor && !disabled && members.length > 0 && (
          <button type="button" className="icon-button" aria-label={t("Mitglied erwähnen", "Mention a member")} title={t("Mitglied erwähnen (@)", "Mention a member (@)")} onMouseDown={(e) => e.preventDefault()} onClick={() => handle.current?.insertText("@")}>
            <At />
          </button>
        )}
      </span>
      {value.length > maxLength && (
        <span className="error small" role="alert">
          {t(`Höchstens ${maxLength} Zeichen (mit Formatierung).`, `At most ${maxLength} characters (including formatting).`)}
        </span>
      )}
    </span>
  );
}
