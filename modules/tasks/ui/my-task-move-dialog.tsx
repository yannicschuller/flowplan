"use client";
// "In Seite verschieben …" / "Move to page …" in My tasks (#969,
// modules/api/my-task-move.ts): where a task or record goes – a document or a task
// database, found with the move picker (modules/documents/ui/move-target-picker.tsx,
// "Zuletzt benutzt" first). Only destinations the person may write to can
// be chosen (task.moveTargets marks the rest). Opened from the row's menu
// and from a click or right click on the row's source label – and for a
// whole selection from the bar of selected tasks (#971, `onChoose`).
// #1037: "Heute (Journal)" first – today's day of a journal, made if need
// be; offered by the server, left out here when the person hides the journal.
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import type { RemovedTask } from "@/modules/tasks/doc-task-remove";
import "@/modules/files/ui/media-reuse.css";
import { useCallback, useState } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, Modal, reportError } from "@/modules/ui/ui/ui";
import { MoveTargetPicker, searchHoldsEscape, touchInput } from "@/modules/database-model/ui/move-target-picker";
import { parseTargetValue, rememberMoveTarget, type MoveTarget } from "@/modules/database-model/move-targets";
import { serverMessage } from "@/modules/i18n/server-message";
import { moduleShown } from "@/modules/feature-modules/feature-modules-client";
import { localToday } from "@/modules/document-model/task-due";

// Which day is today for a journal destination (#1037).
export const journalDay = () => ({ today: localToday(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone });

export type TaskMoveSource =
  | { kind: "task"; pageId: string; rowId: string | null; index: number; text: string }
  | { kind: "record"; pageId: string; rowId: string };
export type TaskMoveResult = {
  target: { id: string; kind: "document" | "database"; title: string };
  undo: {
    from: { kind: "task"; pageId: string; rowId?: string | null; removed: RemovedTask } | { kind: "record"; pageId: string; rowId: string };
    to: { kind: "task"; pageId: string; blockId: string } | { kind: "record"; pageId: string; rowId: string };
  };
};

export function MyTaskMoveDialog({
  source,
  title,
  where,
  workspaceId,
  onClose,
  onDone,
  onOpenSource,
  onChoose,
}: {
  // Null for a selection: `onChoose` moves it.
  source: TaskMoveSource | null;
  // The task's text or the record's title (the dialog's subtitle).
  title: string;
  // The name of the page or database it is in now.
  where: string;
  workspaceId: string;
  onClose: () => void;
  onDone: (result: TaskMoveResult) => void;
  // "Öffnen": the page or record it is in now (not for a selection).
  onOpenSource?: () => void;
  // A selection (#971): the chosen destination's id, moved by the caller.
  // A journal (`journal`) means its today's day: the caller sends journalDay() along.
  onChoose?: (targetId: string, label: string, journal: boolean) => Promise<boolean>;
}) {
  const t = useT();
  const [targets, setTargets] = useState<MoveTarget[] | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const loadTargets = useCallback((signal: AbortSignal) => api<{ targets: MoveTarget[] }>("/api/command", {
      action: "task.moveTargets",
      workspaceId,
      exclude: source?.kind === "task" && !source.rowId ? source.pageId : undefined,
      ...journalDay(),
    }, {}, signal), [source, workspaceId]);
  useAbortableTask(loadTargets, {
    onSuccess: (r) => {
      // The journal hidden by the person: no "Heute (Journal)".
      const list = moduleShown("journal") ? r.targets : r.targets.filter((o) => o.kind !== "journal");
      // A record goes to a document only (database to database: "Verschieben" of the record).
      setTargets(source?.kind === "record" ? list.map((o) => (o.kind === "database" ? { ...o, disabled: true } : o)) : list);
    },
    onError: (error) => setError(serverMessage(error.message)),
  });
  const options = targets || [];
  const chosen = options.find((o) => o.value === value && !o.disabled);
  async function submit(choice = value) {
    const target = parseTargetValue(choice);
    const destination = options.find((o) => o.value === choice && !o.disabled);
    if (!destination || !target || (target.kind !== "page" && target.kind !== "journal") || busy) return;
    const journal = target.kind === "journal";
    setBusy(true);
    setError("");
    const work = async () => {
      try {
        if (onChoose || !source) {
          if (await onChoose?.(target.id, destination.label, journal)) rememberMoveTarget(workspaceId, choice);
          return;
        }
        const result = await api<TaskMoveResult>("/api/command", { action: "task.move", source, targetId: target.id, ...(journal && journalDay()) });
        rememberMoveTarget(workspaceId, choice);
        onDone(result);
      } catch (e) {
        setError(serverMessage(e instanceof Error ? e.message : String(e)) || t("Das hat nicht geklappt.", "That didn't work."));
      }
    };
    await work().finally(() => {
      setBusy(false);
    });
  }
  return (
    <Modal sheet
      open
      onClose={() => !busy && onClose()}
      onEscapeKeyDown={searchHoldsEscape}
      onOpenAutoFocus={touchInput() ? (e) => e.preventDefault() : undefined}
      title={t("In Seite verschieben", "Move to page")}
      subtitle={title}
      className="my-task-move-modal task-dialog task-move-dialog"
      actions={
        <>
          {onOpenSource && (
            <button type="button" className="button my-task-move-open" disabled={busy} onClick={onOpenSource} title={t(`„${where}“ öffnen`, `Open “${where}”`)}>
              {/* Its own element: a long name ends in an ellipsis (#1036). */}
              <span>{t(`„${where}“ öffnen`, `Open “${where}”`)}</span>
            </button>
          )}
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button type="button" className="button primary" disabled={!chosen || busy} onClick={() => submit().catch(reportError)}>
            {t("Verschieben", "Move")}
          </button>
        </>
      }
    >
      <div className="media-target display-grid gap-fixed-10 min-w-0 my-task-move-dialog">
        <p className="muted">
          {!source
            ? t(
                "Aufgaben kommen ans Ende eines Dokuments oder werden Einträge einer Datenbank; Einträge werden Aufgaben in einem Dokument. Was nicht passt, wird übersprungen.",
                "Tasks go to the end of a document or become records of a database; records become tasks in a document. Whatever doesn't fit is skipped.",
              )
            : source.kind === "record"
            ? t(
                "Der Eintrag wird zu einer Aufgabe am Ende des Dokuments – mit Titel, Datum, Person und Status – und landet im Papierkorb der Datenbank.",
                "The record becomes a task at the end of the document – with its title, date, person and status – and goes to the database's trash.",
              )
            : t(
                "In ein Dokument: Die Aufgabe kommt mit Status, Datum, Person und Unteraufgaben an sein Ende. In eine Datenbank: Sie wird ein Eintrag.",
                "Into a document: the task goes to its end with its state, date, person and subtasks. Into a database: it becomes a record.",
              )}
        </p>
        <MoveTargetPicker
          options={options}
          value={value}
          onChange={setValue}
          onConfirm={(choice) => {
            setValue(choice);
            submit(choice).catch(reportError);
          }}
          workspaceId={workspaceId}
          label={t("Dokument oder Datenbank suchen", "Search document or database")}
          disabled={busy || !targets}
        />
        {error && (
          <p role="alert" className="field-error">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
