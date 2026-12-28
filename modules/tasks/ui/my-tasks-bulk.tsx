"use client";
// The bar while tasks are selected in My tasks (#971): "Fälligkeit …",
// "Erledigt", "Zuweisen …", "In Seite verschieben …", "Löschen" and "Auswahl aufheben" –
// one command for the batch (tasks.batch, modules/api/my-tasks-batch.ts).
import { useState } from "react";
import { CalendarBlank, CheckSquare, UserPlus } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { DateField } from "@/modules/ui/ui/date-picker";
import { addDays } from "@/modules/shared/due-range";

export type BatchOp = { kind: "due"; due?: string | null; zone?: string } | { kind: "done" } | { kind: "delete" } | { kind: "move"; targetId: string; today?: string; zone?: string };

export function MyTasksBulk({
  count,
  busy,
  day,
  onBatch,
  onDay,
  onAssign,
  onMove,
  onClear,
}: {
  count: number;
  busy: boolean;
  // The device's today, for "Heute", "Morgen", "Nächste Woche".
  day: string;
  onBatch: (op: BatchOp) => void;
  // A new day for all of them, each with its own time of day.
  onDay: (date: string) => void;
  onAssign: () => void;
  // "In Seite verschieben …": the page picker.
  onMove: () => void;
  onClear: () => void;
}) {
  const t = useT();
  const [dueOpen, setDueOpen] = useState(false);
  return (
    <div
      className="my-tasks-bulk position-sticky bottom-3 z-5 flex flex-wrap items-center gap-x-2 gap-y-1.5 my-2.5 mx-0 py-2 px-2.5 border border-border rounded-[0.75rem] bg-surface shadow-raised"
      role="toolbar" aria-label={t("Ausgewählte Aufgaben", "Selected tasks")}>
      <span className="font-semibold mr-1" role="status">
        {t(`${count} ausgewählt`, `${count} selected`)}
      </span>
      <button type="button" className="toolbar-chip" aria-expanded={dueOpen} disabled={busy} onClick={() => setDueOpen((open) => !open)}>
        <CalendarBlank size={15} aria-hidden="true" />
        <span className="toolbar-chip-text">{t("Fälligkeit …", "Due date …")}</span>
      </button>
      <button type="button" className="toolbar-chip" disabled={busy} onClick={() => onBatch({ kind: "done" })}>
        <CheckSquare size={15} aria-hidden="true" />
        <span className="toolbar-chip-text">{t("Erledigt", "Done||state")}</span>
      </button>
      <button type="button" className="toolbar-chip" aria-haspopup="dialog" disabled={busy} onClick={onAssign}>
        <UserPlus size={15} aria-hidden="true" />
        <span className="toolbar-chip-text">{t("Zuweisen …", "Assign …")}</span>
      </button>
      <button type="button" className="toolbar-chip" aria-haspopup="dialog" disabled={busy} onClick={onMove}>
        <span className="toolbar-chip-text">{t("In Seite verschieben …", "Move to page …")}</span>
      </button>
      <button type="button" className="toolbar-chip danger" disabled={busy} onClick={() => onBatch({ kind: "delete" })}>
        <span className="toolbar-chip-text">{t("Löschen", "Delete")}</span>
      </button>
      <button type="button" className="text-button ml-auto" onClick={onClear}>
        {t("Auswahl aufheben", "Clear selection")}
      </button>
      {dueOpen && (
        <div className="my-tasks-bulk-due flex flex-wrap items-center gap-1.5 basis-full" role="group" aria-label={t("Neue Fälligkeit", "New due date")}>
          <button type="button" className="toolbar-chip" disabled={busy} onClick={() => onDay(day)}>
            {t("Heute", "Today")}
          </button>
          <button type="button" className="toolbar-chip" disabled={busy} onClick={() => onDay(addDays(day, 1))}>
            {t("Morgen", "Tomorrow")}
          </button>
          <button type="button" className="toolbar-chip" disabled={busy} onClick={() => onDay(addDays(day, 7))}>
            {t("Nächste Woche", "Next week")}
          </button>
          <button type="button" className="toolbar-chip" disabled={busy} onClick={() => onBatch({ kind: "due", due: null })}>
            {t("Kein Datum", "No date")}
          </button>
          <DateField
            inputClassName="py-1 px-1.5 border border-border rounded-control bg-background text-foreground font-inherit"
            label={t("Datum wählen", "Choose a date")}
            value=""
            disabled={busy}
            onChange={(due) => due && onDay(due)}
          />
        </div>
      )}
    </div>
  );
}
