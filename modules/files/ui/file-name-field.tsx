"use client";
// Renaming a file in place (#1138): where a list shows the file's name (the
// media library, a Files property), the name becomes a field with the
// extension fixed beside it. Enter renames, Escape cancels; leaving the
// field keeps the old name. The rules and the command as in
// modules/files/ui/file-rename.ts.
import { useRef, useState } from "react";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { FILE_NAME_MAX, fileNameProblem, fileNameProblemText, splitFileName } from "@/modules/files/file-rename";
import { useT } from "@/modules/i18n/ui/i18n";
import { FILE_RENAMED_EVENT, type FileRenamed } from "./file-rename";
import { api } from "@/modules/ui/ui/ui";
import { serverMessage } from "@/modules/i18n/server-message";

export function FileNameField({ fileId, name, onDone }: { fileId: string; name: string; onDone: (name: string | null) => void }) {
  const t = useT();
  const { base, extension } = splitFileName(name);
  const [value, setValue] = useState(base),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useLayoutSync(() => {
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, []);
  const problem = value !== base ? fileNameProblem(value, extension) : null;
  const shown = problem ? fileNameProblemText(problem, t) : error;
  async function save() {
    if (busy) return;
    if (problem) return;
    if (value.trim() === base) return onDone(null);
    setBusy(true);
    setError("");
    try {
      const answer = await api<FileRenamed>("/api/command", { action: "file.rename", fileId, name: value });
      window.dispatchEvent(new CustomEvent<FileRenamed>(FILE_RENAMED_EVENT, { detail: { id: answer.id, url: answer.url, name: answer.name } }));
      onDone(answer.name);
    } catch (e) {
      setError(serverMessage(e instanceof Error ? e.message : "") || t("Umbenennen fehlgeschlagen.", "Renaming failed."));
      setBusy(false);
    }
  }
  return (
    <form
      className="file-name-field"
      onSubmit={(e) => {
        e.preventDefault();
        save().catch(console.error);
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <span className="file-name-field-row">
        <input
          ref={field}
          value={value}
          maxLength={FILE_NAME_MAX}
          disabled={busy}
          autoComplete="off"
          aria-label={t(`Neuer Name für ${name}`, `New name for ${name}`)}
          aria-invalid={shown ? true : undefined}
          onChange={(e) => {
            setValue(e.target.value);
            setError("");
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onDone(null);
            }
          }}
          onBlur={(e) => {
            // Leaving the form (not for its own button) keeps the old name.
            if (!busy && !(e.relatedTarget instanceof Node && e.currentTarget.form?.contains(e.relatedTarget))) onDone(null);
          }}
        />
        {extension && <span className="file-name-field-extension">{extension}</span>}
      </span>
      {shown && (
        <span className="field-error file-name-field-error" role="alert">
          {shown}
        </span>
      )}
    </form>
  );
}
