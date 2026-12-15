"use client";
// "Zuweisen …" / "Assign …" in My tasks (#1089, modules/tasks/my-task-assign.ts):
// who a task or record – or every task of a selection – is given to. The
// people picker (modules/chat/ui/people-picker.tsx) offers the members who may
// read the task (tasks.assignable), the person choosing first; what is
// chosen replaces whoever has it. Several people where every task takes
// several (a task in a document, a record whose person property has
// "Mehrere Personen"), else one – picking another then replaces them.
// Nothing is saved before "Zuweisen".
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { Suspense, useCallback, useState, type ComponentProps } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { api, Modal, reportError } from "@/modules/ui/ui/ui";
import { slot, type Slots } from "@/modules/ui/host-slots";

export type AssignItem =
  | { kind: "task"; pageId: string; rowId: string | null; index: number }
  | { kind: "record"; pageId: string; rowId: string };
type Assignable = { self: string; people: ComponentProps<Slots["PeoplePicker"]>["people"]; current: string[]; multiple: boolean; max: number };

export function MyTaskAssignDialog({
  title,
  items,
  workspaceId,
  onClose,
  onSave,
}: {
  // The task's text, the record's title or "3 Aufgaben" (the subtitle).
  title: string;
  items: AssignItem[];
  workspaceId?: string;
  onClose: () => void;
  // The people chosen (none: nobody) and their names; `self` the person
  // choosing (whether the tasks stay theirs). True once saved.
  onSave: (people: string[], names: string[], self: string) => Promise<boolean>;
}) {
  const t = useT();
  const [PeoplePicker] = useState(() => slot("PeoplePicker"));
  const [data, setData] = useState<Assignable | null>(null);
  const [error, setError] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [openingItems] = useState(items);
  const loadPeople = useCallback(
    (signal: AbortSignal) => api<Assignable>("/api/command", { action: "tasks.assignable", items: openingItems }, {}, signal),
    [openingItems],
  );
  useAbortableTask(loadPeople, {
    onSuccess: (r) => {
      setData(r);
      setChosen(r.current.filter((id) => r.people.some((p) => p.id === id)));
    },
    onError: (error) => setError(error.message),
  });
  const current = data?.current ?? [];
  const changed = !!data && (chosen.length !== current.length || chosen.some((id) => !current.includes(id)));
  const save = async (people: string[]) => {
    if (busy || !data) return;
    setBusy(true);
    const work = async () => {
      const names = people.map((id) => data.people.find((p) => p.id === id)?.name ?? "").filter(Boolean);
      if (await onSave(people, names, data.self)) onClose();
    };
    await work().finally(() => {
      setBusy(false);
    });
  };
  const single = items.length === 1;
  const loading = (
    <p className="muted" role="status">
      {t("Personen werden geladen …", "Loading people …")}
    </p>
  );
  return (
    <Modal sheet open onClose={() => !busy && onClose()} title={t("Zuweisen", "Assign")} subtitle={title} className="my-task-repeat-dialog task-dialog">
      <form
        className="display-grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (changed) save(chosen).catch(reportError);
        }}
      >
        {error ? (
          <p className="text-danger text-md wrap-anywhere" role="alert">
            {error}
          </p>
        ) : !data ? (
          loading
        ) : (
          <Suspense fallback={loading}>
            <PeoplePicker
              people={data.people}
              chosen={chosen}
              onChange={setChosen}
              max={data.max}
              label={data.multiple ? t("Personen", "People") : t("Person", "Person")}
              hint={
                data.multiple
                  ? t("Nur wer die Aufgabe sehen darf. Die Gewählten ersetzen, wer sie jetzt hat.", "Only people who may see the task. The ones you choose replace whoever has it now.")
                  : t("Nur wer die Aufgabe sehen darf. Eine Person – eine andere zu wählen ersetzt sie.", "Only people who may see the task. One person – choosing another replaces them.")
              }
              full={data.multiple ? t(`Höchstens ${data.max} Personen.`, `At most ${data.max} people.`) : t("Eine Person – eine andere zu wählen ersetzt sie.", "One person – choosing another replaces them.")}
              workspaceId={workspaceId}
              autoFocus
            />
          </Suspense>
        )}
        <div className="modal-actions">
          {/* Nobody: for one task that has someone, or a selection. */}
          {data && (single ? current.length > 0 : true) && (
            <button type="button" className="button mr-auto" disabled={busy} onClick={() => save([]).catch(reportError)}>
              {t("Zuweisung entfernen", "Remove assignee")}
            </button>
          )}
          <button type="button" className="button" disabled={busy} onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={busy || !changed || (!single && !chosen.length)}>
            {t("Zuweisen", "Assign")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
