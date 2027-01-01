"use client";
// "Verschieben nach …" of "Meine Aufgaben": the button on a board card
// (#564, components/my-tasks-board.tsx) and on a row of the list (#864,
// components/my-tasks.tsx), and the menu it opens – the way to move a task
// from the keyboard and on phones, where nothing is dragged. Its choices
// are also the submenu "Verschieben nach …" of a task's menu (#882,
// components/my-task-menu.tsx), there in the start page's widget too
// (#1029).
//
// #1031: the choices are the person's postpone options
// (lib/postpone-options.ts, Settings → Darstellung & Sprache → Editor →
// "Aufgaben verschieben"), each with where it moves the task at the right
// ("Fr., 09:00", in this device's time zone and the person's clock), after
// "Heute"; then "Datum wählen …" (a calendar, with a time where the task's
// date can hold one) and "Kein Datum". Dragging to a due group keeps the
// group's dates (lib/board-due.ts).
//
// #1118: the date chip of a row opens the same menu (useMoveMenu's open
// with `chip`), its last choice then named "Datum entfernen" – the rows
// have no "×" of their own any more.
import { useState, type ReactNode } from "react";
import { ArrowsLeftRight, CalendarBlank, CalendarDots, CalendarX } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { ContextMenu } from "./context-menu";
import { Modal } from "./ui";
import DateInput from "./date-input";
import { browserZone } from "@/lib/date-values";
import { clockOptions } from "@/lib/clock";
import { useClockVersion } from "@/lib/use-clock";
import { LOCALE_TAG } from "@/lib/locale-tag";
import {
  formatPostponeTarget,
  itemTime,
  postponeChoices,
  postponeName,
  postponeToday,
  postponeValue,
  postponeValueFor,
  targetOfValue,
  type PostponeItem,
  type PostponeTarget,
} from "@/lib/postpone-options";
import { postponeOptions, usePostponeOptions } from "@/lib/postpone-options-client";

export type MoveItem = {
  // The data-task-key of its card or row: the focus finds the button again
  // after the move has drawn it in another column or group.
  key: string;
  due: string | null;
  // #1031: a record's date with its time of day (null without one), and
  // whether its date can hold a time (a record whose date property has
  // times; a task in a document has a day only).
  dueAt?: string | null;
  canTime?: boolean;
  // The new date: a day, a date with time (records only), null for none.
  onMove: (due: string | null) => void;
  // A selection (#971): every selected task moved, each with the value the
  // choice gives it (its own time rule).
  onMoveEach?: (valueOf: (item: PostponeItem) => string | null) => void;
};

const itemOf = (item: { due: string | null; dueAt?: string | null; canTime?: boolean }): PostponeItem => ({ due: item.due, dueAt: item.dueAt ?? null, canTime: !!item.canTime });

export type MoveChoice = { column: string; label: string; hint?: string; icon: ReactNode; run: () => void };
// The choices for an item, each with what it does, and the dialog of
// "Datum wählen …" (to be rendered by the caller).
export function useMoveChoices(): { choicesOf: (item: MoveItem, chip?: boolean) => MoveChoice[]; picker: ReactNode } {
  const t = useT();
  const options = usePostponeOptions();
  useClockVersion();
  const [picking, setPicking] = useState<MoveItem | null>(null);
  const choicesOf = (item: MoveItem, chip = false): MoveChoice[] => {
    const now = { at: Date.now(), zone: browserZone() };
    const today = postponeToday(now);
    const self = itemOf(item);
    const timeOptions = clockOptions({ hour: "2-digit", minute: "2-digit" });
    const choices: MoveChoice[] = postponeChoices(options, self, now).map((choice) => ({
      column: choice.key,
      label: postponeName(choice.key, t),
      // "Heute" says it all – unless the task keeps its time.
      hint: choice.key === "today" && !choice.target.time ? undefined : formatPostponeTarget(choice.target, today, LOCALE_TAG, timeOptions),
      icon: <CalendarBlank size={15} />,
      run: () => {
        if (item.onMoveEach) item.onMoveEach((other) => postponeValueFor(choice.key, postponeOptions(), other, now, choice.target));
        else item.onMove(choice.value);
      },
    }));
    choices.push({ column: "pick", label: t("Datum wählen …", "Pick a date …"), icon: <CalendarDots size={15} />, run: () => setPicking(item) });
    if (item.due)
      choices.push({
        column: "none",
        // From the date chip (#1118): what it does to that date.
        label: chip ? t("Datum entfernen", "Remove date") : t("Kein Datum", "No date"),
        icon: <CalendarX size={15} />,
        run: () => (item.onMoveEach ? item.onMoveEach(() => null) : item.onMove(null)),
      });
    return choices;
  };
  const picker = picking && <PickDateDialog item={picking} onClose={() => setPicking(null)} />;
  return { choicesOf, picker };
}

// "Datum wählen …": the app's date field (components/date-input.tsx) – with
// "+ Uhrzeit" where the task's date can hold a time – and "Verschieben".
function PickDateDialog({ item, onClose }: { item: MoveItem; onClose: () => void }) {
  const t = useT();
  const zone = browserZone();
  const self = itemOf(item);
  const start = self.canTime && self.dueAt ? self.dueAt : item.due || postponeToday({ at: Date.now(), zone });
  const [value, setValue] = useState<string>(start);
  const target: PostponeTarget | null = value ? targetOfValue(value, zone) : null;
  const apply = () => {
    if (!target) return;
    onClose();
    if (item.onMoveEach) item.onMoveEach((other) => postponeValue(target, other, zone));
    else item.onMove(postponeValue(target, self, zone));
  };
  const same = !!target && target.day === item.due && (target.time ?? null) === (self.canTime ? itemTime(self, zone) : null);
  return (
    <Modal sheet open onClose={onClose} title={t("Datum wählen", "Pick a date")} className="postpone-pick-dialog">
      <form
        className="postpone-pick-form"
        onSubmit={(e) => {
          e.preventDefault();
          apply();
        }}
      >
        <DateInput name={t("Neues Datum", "New date")} value={start} commit="change" calendar="open" allowTime={self.canTime} now={false} onChange={(next) => setValue(next)} />
        {!self.canTime && <p className="muted postpone-pick-hint">{t("Aufgaben in Dokumenten haben nur ein Datum, keine Uhrzeit.", "Tasks in documents have a date only, no time.")}</p>}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            {t("Abbrechen", "Cancel")}
          </button>
          <button className="button primary" disabled={!target || same}>
            {t("Verschieben", "Move")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// One menu for a whole board or list: open(item, button) shows it below the
// button; `chip` when the button is the row's date chip (#1118).
export function useMoveMenu(): { open: (item: MoveItem, button: HTMLElement, chip?: boolean) => void; menu: ReactNode; openKey: string | null } {
  const t = useT();
  const [state, setState] = useState<{ item: MoveItem; x: number; y: number; button: HTMLElement; chip: boolean } | null>(null);
  const { choicesOf, picker } = useMoveChoices();
  const open = (item: MoveItem, button: HTMLElement, chip = false) => {
    const rect = button.getBoundingClientRect();
    setState({ item, x: rect.right - 260, y: rect.bottom + 4, button, chip });
  };
  const menu = (
    <>
      {state && (
        <ContextMenu
          x={state.x}
          y={state.y}
          label={t("Verschieben nach", "Move to")}
          onlyOpener
          items={choicesOf(state.item, state.chip).flatMap(({ column, icon, label, hint, run }) => [
            ...(column === "pick" ? ["separator" as const] : []),
            { icon, label, hint, run },
          ])}
          onClose={() => {
            const { button, item, chip } = state;
            setState(null);
            // Back to the button – after a move the one of the card or row in
            // its new place, once the change is saved (until then it is
            // disabled); unless the focus went somewhere else meanwhile.
            const started = Date.now();
            const refocus = () => {
              const active = document.activeElement;
              if (active && active !== document.body && active !== button) return;
              const row = `[data-task-key="${CSS.escape(item.key)}"]`;
              const target = button.isConnected
                ? (button as HTMLButtonElement)
                : // Its own button: a row has other menu buttons too (the reminder's bell, #973);
                  // the date chip's, or – its date removed – "Verschieben nach …" (#1118).
                  ((chip && document.querySelector<HTMLButtonElement>(`${row} button[data-due-chip]`)) ||
                  document.querySelector<HTMLButtonElement>(`${row} button[data-move-to]`));
              if (target && !target.disabled) target.focus();
              else if (Date.now() - started < 5000) setTimeout(refocus, 50);
            };
            requestAnimationFrame(refocus);
          }}
        />
      )}
      {picker}
    </>
  );
  return { open, menu, openKey: state?.item.key ?? null };
}

export function MoveToButton({
  title,
  className,
  disabled,
  expanded,
  onOpen,
}: {
  title: string;
  className: string;
  disabled: boolean;
  expanded?: boolean;
  onOpen: (button: HTMLElement) => void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      className={`icon-button ${className}`}
      aria-haspopup="menu"
      data-move-to=""
      aria-expanded={expanded || undefined}
      aria-label={t(`${title} verschieben nach …`, `Move ${title} to …`)}
      title={t("Verschieben nach …", "Move to …")}
      disabled={disabled}
      onClick={(e) => onOpen(e.currentTarget)}
    >
      <ArrowsLeftRight size={14} />
    </button>
  );
}
