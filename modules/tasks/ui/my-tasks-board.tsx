"use client";
// The board of "Meine Aufgaben" (#564): the due groups as columns –
// Überfällig, Heute, Nächste 7 Tage, Später, Ohne Datum (and Erledigt while
// "Erledigte zeigen" is on). A card is a task from a document or a record;
// dragging it to another column gives it that column's date (modules/tasks/board-
// due.ts), and "Verschieben nach …" on every card does the same from the
// keyboard and on phones, where the columns scroll sideways and cards are
// moved with the menu only (touch dragging would fight the scrolling).
// The list moves its rows the same way since #864 (modules/tasks/ui/my-tasks.tsx,
// modules/tasks/ui/move-to-menu.tsx).
// Loaded only when the board is chosen (modules/tasks/ui/my-tasks.tsx).
import { useRef, useState, type ReactNode } from "react";
import { CalendarBlank } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { PageIcon } from "@/modules/ui/ui/ui";
import { AssigneeChips } from "./my-records";
import { MoveToButton, useMoveMenu } from "./move-to-menu";
import { ROW_CHECK, ROW_DRAGGABLE, ROW_DRAGGING, ROW_FLASH, ROW_SELECTED } from "./task-classes";
import type { TaskMenuRow } from "./my-task-menu";
import { dueLabel, dueState, localToday } from "@/modules/document-model/task-due";
import { dueGroupName } from "@/modules/tasks/due-groups";
import { valueOnDay, type PostponeItem } from "@/modules/shared/postpone-options";
import { deviceZone } from "@/modules/shared/person-day";
import { TASK_DRAG_TYPE, BOARD_COLUMNS, DROP_TARGETS, canDrag, columnOf, dropDue } from "@/modules/tasks/board-due";

export type BoardCard = {
  key: string;
  title: string;
  checked: boolean;
  due: string | null;
  busy: boolean;
  // Where it lives: the page or the database – and the record of a task
  // in a record's document (#1027).
  source: { title: string; icon: string; record?: { title: string; icon: string } };
  // In "Alle Arbeitsbereiche": the workspace's label.
  workspace?: ReactNode;
  people: { id: string; name: string }[];
  // #1131: the people chip opens "Zuweisen …" where the person may change it.
  onAssign?: (chip: HTMLElement) => void;
  assignOpen?: boolean;
  // A record's properties (#820, modules/tasks/ui/task-properties.tsx).
  properties?: ReactNode;
  // Whether its date can be changed (a record needs a due date property).
  movable: boolean;
  // Shown on request (a similar task chosen while typing a new one, #865).
  flash?: boolean;
  // In the selection (#971): dragging it moves all selected cards.
  selected?: boolean;
  // Its menu (#882, modules/tasks/ui/my-task-menu.tsx): right click, the
  // context-menu key or Shift+F10, a long press on touch screens.
  menu?: TaskMenuRow;
  menuOpen?: boolean;
  onOpen: () => void;
  onToggle: (checked: boolean) => void;
  onMove: (due: string | null) => void;
  // #1031 (the postpone options, modules/tasks/ui/move-to-menu.tsx): a record's
  // date with its time of day and whether it can hold a time; a selected
  // card moves the whole selection, each with its own value.
  dueAt?: string | null;
  canTime?: boolean;
  onMoveEach?: (valueOf: (item: PostponeItem) => string | null) => void;
};

// The list's rows use the same type (#864, modules/tasks/board-due.ts).
const DRAG_TYPE = TASK_DRAG_TYPE;

// A card: a task or record of a column.
const CARD =
  "my-task-card pt-2 pr-2 pb-[0.5625rem] pl-2.5 border border-border rounded-md data-menu-open:bg-hover pointer-coarse:[-webkit-touch-callout:none]";

export function MyTasksBoard({ cards, touch }: { cards: BoardCard[]; touch: boolean }) {
  const t = useT();
  const today = localToday();
  const zone = deviceZone() ?? "UTC";
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const move = useMoveMenu();
  const dragged = useRef<string | null>(null);
  const columns: { name: string; cards: BoardCard[] }[] = BOARD_COLUMNS.map((name) => ({ name, cards: [] }));
  const done: BoardCard[] = [];
  for (const card of cards) {
    if (card.checked) done.push(card);
    else columns.find((c) => c.name === columnOf(card.due, today))!.cards.push(card);
  }
  if (done.length) columns.push({ name: "Erledigt", cards: done });
  const moveTo = (card: BoardCard, column: string) => {
    const due = dropDue(column, card.due, today);
    if (due === undefined) return;
    // Each with its own time of day (#1031).
    const value = (item: PostponeItem) => (due === null ? null : valueOnDay(due, item, zone));
    if (card.onMoveEach) card.onMoveEach(value);
    else card.onMove(value({ due: card.due, dueAt: card.dueAt ?? null, canTime: !!card.canTime }));
  };
  const drop = (column: string) => (e: React.DragEvent) => {
    e.preventDefault();
    setOver(null);
    const key = e.dataTransfer.getData(DRAG_TYPE) || dragged.current;
    // The card moves to another column and is drawn anew there: "dragend"
    // then fires on the old, detached element and never reaches React, so
    // the drag ends here (#822 – the moved card stayed faded until a reload).
    dragged.current = null;
    setDragging(null);
    const card = cards.find((c) => c.key === key);
    if (card && card.movable && !card.checked) moveTo(card, column);
  };
  return (
    <div
      className="my-tasks-board display-grid grid-flow-col auto-cols-[minmax(11.25rem,1fr)] gap-3 mt-4 pb-2 overflow-x-auto overscroll-x-contain min-w-0 [contain:inline-size] phone-sheet:auto-cols-[82%] phone-sheet:mx-[-1.3125rem] phone-sheet:pt-0 phone-sheet:px-[1.3125rem] phone-sheet:pb-2 phone-sheet:snap-x phone-sheet:snap-mandatory phone-sheet:scroll-px-[1.3125rem]"
      role="group" aria-label={t("Aufgaben nach Fälligkeit", "Tasks by due date")}>
      {columns.map((column) => {
        const target = DROP_TARGETS.some((name) => name === column.name);
        return (
          <section
            key={column.name}
            aria-label={dueGroupName(column.name, t)}
            className={`my-tasks-column flex flex-col min-w-0 min-h-45 p-2.5 border rounded-[0.75rem] [transition:background-color_var(--motion-base)_var(--ease-out),border-color_var(--motion-base)_var(--ease-out),opacity_var(--motion-base)_var(--ease-out)] phone-sheet:snap-start ${column.name === "Überfällig" ? "overdue" : ""} ${over === column.name ? "over border-primary border-dashed bg-blue-light" : "border-transparent bg-hover-soft"} ${dragging && !target ? "closed opacity-55" : ""}`}
            data-column={column.name}
            onDragOver={
              target && !touch
                ? (e) => {
                    if (!dragged.current) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (over !== column.name) setOver(column.name);
                  }
                : undefined
            }
            onDragLeave={(e) => {
              if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) setOver((o) => (o === column.name ? null : o));
            }}
            onDrop={target && !touch ? drop(column.name) : undefined}
          >
            <h2
              className={`flex items-baseline gap-2 mt-0.5 mx-1 mb-2.5 text-sm font-demibold tracking-[0.06em] uppercase ${column.name === "Überfällig" ? "text-danger dark:text-overdue-dark" : "text-muted-foreground"}`}
            >
              {dueGroupName(column.name, t)} <small>{column.cards.length}</small>
            </h2>
            <ul className="flex flex-col gap-2 m-0 p-0 list-none">
              {column.cards.map((card) => {
                const title = card.title || t("Ohne Text", "No text");
                return (
                  <li
                    key={card.key}
                    {...card.menu}
                    data-menu-open={card.menuOpen || undefined}
                    data-task-key={card.key}
                    className={[
                      CARD,
                      card.selected ? ROW_SELECTED : "bg-background shadow-card-soft",
                      card.checked && "checked",
                      dragging === card.key && ROW_DRAGGING,
                      card.flash && ROW_FLASH,
                      !touch && canDrag(card) && ROW_DRAGGABLE,
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    draggable={!touch && canDrag(card)}
                    onDragStart={(e) => {
                      dragged.current = card.key;
                      e.dataTransfer.setData(DRAG_TYPE, card.key);
                      e.dataTransfer.effectAllowed = "move";
                      // After the drag has begun: changing the page in dragstart can end it at once.
                      const key = card.key;
                      requestAnimationFrame(() => dragged.current === key && setDragging(key));
                    }}
                    onDragEnd={() => {
                      dragged.current = null;
                      setDragging(null);
                      setOver(null);
                    }}
                  >
                    <div className="display-grid grid-cols-[auto_1fr_auto] [align-items:start] gap-2">
                      <input
                        type="checkbox"
                        className={`${ROW_CHECK} mt-0.5 mx-0 mb-0`}
                        aria-label={t(`${title} erledigt`, `${title} completed`)}
                        checked={card.checked}
                        disabled={card.busy}
                        onChange={(e) => card.onToggle(e.target.checked)}
                      />
                      <button
                        type="button"
                        className={`my-task-card-title block min-w-0 p-0 [border:0] [background:none] font-task-card-title text-left wrap-anywhere cursor-pointer hover:[background:var(--hover)] ${card.checked ? "text-muted-foreground line-through" : "text-foreground hover-any:text-primary"}`}
                        onClick={card.onOpen}
                      >
                        {title}
                      </button>
                      {card.movable && !card.checked && (
                        <MoveToButton
                          title={title}
                          className="size-6 mt-[-0.125rem] mr-[-0.125rem] mb-0 ml-0 text-muted-foreground hover-any:text-foreground focus-visible:text-foreground phone-sheet:size-8 phone-sheet:mt-[-0.375rem] phone-sheet:mr-[-0.375rem] phone-sheet:mb-[-0.25rem]"
                          disabled={card.busy}
                          expanded={move.openKey === card.key}
                          onOpen={(button) => move.open(card, button)}
                        />
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.25 mt-1.5 pl-6 text-sm text-secondary-text">
                      <span className="my-task-card-source inline-flex items-center gap-1 min-w-0 max-w-full [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:whitespace-nowrap [&>:is(svg,img,span:first-child,.my-task-where-sep)]:flex-none">
                        <PageIcon name={card.source.icon} size={13} />
                        <span>{card.source.title || t("Ohne Titel", "Untitled")}</span>
                        {card.source.record && (
                          <>
                            <span className="my-task-where-sep" aria-hidden="true">
                              ›
                            </span>
                            {card.source.record.icon && <PageIcon name={card.source.record.icon} size={13} />}
                            <span>{card.source.record.title || t("Ohne Titel", "Untitled")}</span>
                          </>
                        )}
                      </span>
                      {card.due && (
                        <span className={`task-due task-due-${dueState(card.due, card.checked)}`}>
                          <CalendarBlank className="task-due-icon" size={12} aria-hidden="true" />
                          {dueLabel(card.due)}
                        </span>
                      )}
                      {card.workspace}
                      <AssigneeChips people={card.people} disabled={card.busy} onAssign={card.onAssign} open={card.assignOpen} />
                    </div>
                    {card.properties}
                  </li>
                );
              })}
            </ul>
            {!column.cards.length && <p className="m-1 text-sm-plus text-muted-foreground">{t("Keine Aufgaben", "No tasks")}</p>}
          </section>
        );
      })}
      {move.menu}
    </div>
  );
}
