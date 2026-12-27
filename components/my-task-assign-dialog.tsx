"use client";
// "Zuweisen …" / "Assign …" in My tasks (#1089, lib/my-task-assign.ts):
// who a task or record – or every task of a selection – is given to. The
// people picker (components/people-picker.tsx) offers the members who may
// read the task (tasks.assignable), the person choosing first; what is
// chosen replaces whoever has it. Several people where every task takes
// several (a task in a document, a record whose person property has
// "Mehrere Personen"), else one – picking another then replaces them.
// Nothing is saved before "Zuweisen".
// #1131: opened from a record's people chip (`anchor`), it opens at the
// chip – below it, or above when there is no room – instead of in the
// middle; on phones it stays the bottom sheet.
import { useEffect, useLayoutEffect, useState } from "react";
import { useT } from "./i18n";
import { api, Modal, SHEET_MEDIA } from "./ui";
import { PeoplePicker, type PickerPerson } from "./people-picker";
import { anchorPlace } from "@/lib/my-task-menu";

export type AssignItem =
  | { kind: "task"; pageId: string; rowId: string | null; index: number }
  | { kind: "record"; pageId: string; rowId: string };
type Assignable = { self: string; people: PickerPerson[]; unseeing: PickerPerson[]; current: string[]; multiple: boolean; max: number };

export function MyTaskAssignDialog({
  title,
  items,
  workspaceId,
  anchor,
  onClose,
  onSave,
}: {
  // The task's text, the record's title or "3 Aufgaben" (the subtitle).
  title: string;
  items: AssignItem[];
  workspaceId?: string;
  // The chip it was opened from (#1131).
  anchor?: HTMLElement;
  onClose: () => void;
  // The people chosen (none: nobody) and their names; `self` the person
  // choosing (whether the tasks stay theirs). True once saved.
  onSave: (people: string[], names: string[], self: string) => Promise<boolean>;
}) {
  const t = useT();
  const [data, setData] = useState<Assignable | null>(null);
  const [error, setError] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api<Assignable>("/api/command", { action: "tasks.assignable", items })
      .then((r) => {
        if (!live) return;
        setData(r);
        setChosen(r.current.filter((id) => r.people.some((p) => p.id === id)));
      })
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
    // Loaded once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const current = data?.current ?? [];
  const changed = !!data && (chosen.length !== current.length || chosen.some((id) => !current.includes(id)));
  const save = async (people: string[]) => {
    if (busy || !data) return;
    setBusy(true);
    try {
      const names = people.map((id) => data.people.find((p) => p.id === id)?.name ?? "").filter(Boolean);
      if (await onSave(people, names, data.self)) onClose();
    } finally {
      setBusy(false);
    }
  };
  const single = items.length === 1;
  // #1131: the dialog's box (from its opening focus event), placed at the chip.
  const [box, setBox] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!box || !anchor) return;
    const place = () => {
      if (window.matchMedia(SHEET_MEDIA).matches || !anchor.isConnected) {
        box.removeAttribute("data-anchored");
        return;
      }
      const at = anchorPlace(anchor.getBoundingClientRect(), { width: box.offsetWidth, height: box.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
      box.style.setProperty("--assign-left", `${at.left}px`);
      box.style.setProperty("--assign-top", `${at.top}px`);
      box.setAttribute("data-anchored", "");
    };
    place();
    // Again once the people have loaded (it grows) and when the window changes.
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    ro?.observe(box);
    window.addEventListener("resize", place);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [box, anchor]);
  return (
    <Modal
      sheet
      open
      onClose={() => !busy && onClose()}
      title={t("Zuweisen", "Assign")}
      subtitle={title}
      className="my-task-repeat-dialog my-task-assign-dialog"
      onOpenAutoFocus={(event) => {
        if (anchor && event.target instanceof HTMLElement) setBox(event.target);
      }}
    >
      <form
        className="my-task-assign-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (changed) void save(chosen);
        }}
      >
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : !data ? (
          <p className="muted" role="status">
            {t("Personen werden geladen …", "Loading people …")}
          </p>
        ) : (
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
            unavailable={{
              people: data.unseeing,
              reason: single ? t("sieht diese Seite nicht", "can't see this page") : t("sieht nicht alle Seiten", "can't see all the pages"),
              hint: t("Wer die Seite nicht sieht, kann die Aufgabe nicht bekommen. Teile zuerst die Seite, dann geht es.", "People who can't see the page can't be given the task. Share the page first, then it works."),
            }}
            autoFocus
          />
        )}
        <div className="modal-actions">
          {/* Nobody: for one task that has someone, or a selection. */}
          {data && (single ? current.length > 0 : true) && (
            <button type="button" className="button my-task-repeat-remove" disabled={busy} onClick={() => void save([])}>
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

