"use client";
// The media library's "Als Eintrag in Datenbank …" and "In Seite einfügen …"
// (#947, modules/databases/media-reuse.ts): where the file goes – a database (with its
// Files property, as files dropped onto a database, #905) or a page whose
// end gets the file's block. The file is not copied.
import { errorMessage } from "@/modules/platform/error-message";
import { usePanelQuery } from "@/modules/ui/ui/query-boundary";
import "@/modules/files/ui/media-reuse.css";
import { useMemo, useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, Modal } from "@/modules/ui/ui/ui";
import { MoveTargetPicker, searchHoldsEscape } from "@/modules/documents/ui/move-target-picker";
import { FileFieldPicker, initialFileField, type FileFieldOptions, type FileFieldValue } from "@/modules/databases/ui/page-to-record";
import { moveTargets, parseTargetValue } from "@/modules/database-model/move-targets";
import { serverMessage } from "@/modules/i18n/server-message";
import type { MediaTargetProps } from "@/modules/files/ui/media-library";

type TargetSpace = Parameters<typeof moveTargets>[0]["spaces"][number];
type TargetPage = Parameters<typeof moveTargets>[0]["pages"][number];

export function MediaTargetDialog({
  mode,
  file,
  workspaceId,
  spaces,
  pages,
  onClose,
  onDone,
}: MediaTargetProps & {
  spaces: readonly TargetSpace[];
  pages: readonly TargetPage[];
}) {
  const t = useT();
  const [value, setValue] = useState("");
  const [pickedField, setPickedField] = useState<FileFieldValue>(null);
  const [busy, setBusy] = useState(false);
  const [submitError, setError] = useState("");
  const untitled = t("Ohne Titel", "Untitled");
  const kinds = useMemo(() => new Map(pages.map((p) => [p.id, p.kind])), [pages]);
  // Databases for a record, document pages for a block; the rest is shown
  // for orientation, not chosen.
  const targets = useMemo(
    () =>
      moveTargets({ spaces, pages, untitled }).map((option) => {
        const parsed = parseTargetValue(option.value);
        const kind = parsed?.kind === "page" ? kinds.get(parsed.id) : null;
        const fits = mode === "record" ? kind === "database" : kind === "document";
        return fits ? option : { ...option, disabled: true };
      }),
    [spaces, pages, untitled, kinds, mode],
  );
  const target = parseTargetValue(value);
  const targetId = target?.kind === "page" ? target.id : "";
  // A database's Files properties (GET /api/pages/<id>/file-fields).
  const fields = usePanelQuery(
    ["media-file-fields", workspaceId, mode, targetId],
    (signal) => api<FileFieldOptions>(`/api/pages/${targetId}/file-fields`, undefined, {}, signal),
    mode === "record" && !!targetId,
  );
  const options = fields.data;
  const error = fields.error ? serverMessage(fields.error.message) : submitError;
  const fileField = options?.fileFields.some((field) => field.id === pickedField?.fileField) ? pickedField : initialFileField(options);
  const selectTarget = (next: string) => {
    if (next === value) return;
    setValue(next);
    setPickedField(null);
    setError("");
  };
  const ready = !!targetId && (mode === "page" || (!!options && !!fileField));
  async function submit() {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/api/command", {
        action: mode === "record" ? "media.toRecord" : "media.toPage",
        fileId: file.id,
        pageId: targetId,
        ...(mode === "record" && fileField),
      });
      const title = pages.find((p) => p.id === targetId)?.title || untitled;
      onDone(
        mode === "record"
          ? t(`„${file.name}“ ist jetzt ein Eintrag in „${title}“.`, `“${file.name}” is now a record in “${title}”.`)
          : t(`„${file.name}“ steht jetzt am Ende von „${title}“.`, `“${file.name}” is now at the end of “${title}”.`),
        targetId,
      );
    } catch (e) {
      setError(serverMessage(errorMessage(e) ?? "") || t("Das hat nicht geklappt.", "That didn't work."));
    }
    setBusy(false);
  }
  return (
    <Modal sheet
      open
      onClose={() => !busy && onClose()}
      onEscapeKeyDown={searchHoldsEscape}
      title={mode === "record" ? t("Als Eintrag in Datenbank", "As a record in a database") : t("In Seite einfügen", "Insert into page")}
      subtitle={file.name}
      actions={
        <>
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button primary" disabled={!ready || busy} onClick={async () => { await submit(); }}>
            {mode === "record" ? t("Eintrag erstellen", "Create record") : t("Einfügen", "Insert")}
          </button>
        </>
      }
    >
      <div className="media-target display-grid gap-fixed-10 min-w-[0]">
        <p className="muted">
          {mode === "record"
            ? t(
                "Ein neuer Eintrag mit dieser Datei in einer Dateien-Eigenschaft. Die Datei wird nicht kopiert.",
                "A new record with this file in a Files property. The file isn't copied.",
              )
            : t("Die Datei kommt ans Ende der Seite. Sie wird nicht kopiert.", "The file goes at the end of the page. It isn't copied.")}
        </p>
        <MoveTargetPicker
          options={targets}
          value={value}
          onChange={selectTarget}
          onConfirm={selectTarget}
          workspaceId={workspaceId}
          label={mode === "record" ? t("Datenbank suchen", "Search database||find") : t("Seite suchen", "Search page")}
          disabled={busy}
        />
        {mode === "record" && options && <FileFieldPicker options={options} value={fileField} onChange={setPickedField} />}
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
