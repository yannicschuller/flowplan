"use client";
// "Verschieben nach …" of "Meine Aufgaben": the button on a board card
// (#564, components/my-tasks-board.tsx) and on a row of the list (#864,
// components/my-tasks.tsx), and the menu of the due groups it opens – the
// way to move a task from the keyboard and on phones, where nothing is
// dragged. The date each choice gives is lib/board-due.ts's. Its choices
// are also the submenu "Verschieben nach …" of a task's menu (#882,
// components/my-task-menu.tsx).
import { useState, type ReactNode } from "react";
import { ArrowsLeftRight, CalendarBlank, CalendarX } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { ContextMenu } from "./context-menu";
import { dropDue, moveTargets } from "@/lib/board-due";
import { localToday } from "@/lib/task-due";

export type MoveItem = {
  // The data-task-key of its card or row: the focus finds the button again
  // after the move has drawn it in another column or group.
  key: string;
  due: string | null;
  onMove: (due: string | null) => void;
};

export type MoveChoice = { column: string; label: string; icon: ReactNode; run: () => void };
// The groups an item can go to, each with what moving it there does.
export function useMoveChoices(): (item: MoveItem) => MoveChoice[] {
  const t = useT();
  const today = localToday();
  const choices: Record<string, string> = {
    Heute: t("Heute", "Today"),
    "Nächste 7 Tage": t("Nächste 7 Tage (morgen)", "Next 7 days (tomorrow)"),
    Später: t("Später (in 8 Tagen)", "Later (in 8 days)"),
    "Ohne Datum": t("Ohne Datum (Datum entfernen)", "No date (remove the date)"),
  };
  return (item) =>
    moveTargets(item.due, today).map((column) => ({
      column,
      icon: column === "Ohne Datum" ? <CalendarX size={15} /> : <CalendarBlank size={15} />,
      label: choices[column],
      run: () => {
        const due = dropDue(column, item.due, today);
        if (due !== undefined) item.onMove(due);
      },
    }));
}

// One menu for a whole board or list: open(item, button) shows it below the button.
export function useMoveMenu(): { open: (item: MoveItem, button: HTMLElement) => void; menu: ReactNode; openKey: string | null } {
  const t = useT();
  const [state, setState] = useState<{ item: MoveItem; x: number; y: number; button: HTMLElement } | null>(null);
  const choicesOf = useMoveChoices();
  const open = (item: MoveItem, button: HTMLElement) => {
    const rect = button.getBoundingClientRect();
    setState({ item, x: rect.right - 220, y: rect.bottom + 4, button });
  };
  const menu = state && (
    <ContextMenu
      x={state.x}
      y={state.y}
      label={t("Verschieben nach", "Move to")}
      items={choicesOf(state.item).map(({ icon, label, run }) => ({ icon, label, run }))}
      onClose={() => {
        const { button, item } = state;
        setState(null);
        // Back to the button – after a move the one of the card or row in
        // its new place, once the change is saved (until then it is
        // disabled); unless the focus went somewhere else meanwhile.
        const started = Date.now();
        const refocus = () => {
          const active = document.activeElement;
          if (active && active !== document.body && active !== button) return;
          const target = button.isConnected
            ? (button as HTMLButtonElement)
            : // Its own button: a row has other menu buttons too (the reminder's bell, #973).
              document.querySelector<HTMLButtonElement>(`[data-task-key="${CSS.escape(item.key)}"] button[data-move-to]`);
          if (target && !target.disabled) target.focus();
          else if (Date.now() - started < 5000) setTimeout(refocus, 50);
        };
        requestAnimationFrame(refocus);
      }}
    />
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
