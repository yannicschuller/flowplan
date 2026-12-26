"use client";
// The board of "Meine Aufgaben" (#564): the due groups as columns –
// Überfällig, Heute, Nächste 7 Tage, Später, Ohne Datum (and Erledigt while
// "Erledigte zeigen" is on). A card is a task from a document or a record;
// dragging it to another column gives it that column's date (lib/board-
// due.ts), and "Verschieben nach …" on every card does the same from the
// keyboard and on phones, where the columns scroll sideways and cards are
// moved with the menu only (touch dragging would fight the scrolling).
// The list moves its rows the same way since #864 (components/my-tasks.tsx,
// components/move-to-menu.tsx).
// Loaded only when the board is chosen (components/my-tasks.tsx).
import { useRef, useState, type ReactNode } from "react";
import { CalendarBlank } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { PageIcon } from "./ui";
import { AssigneeChips } from "./my-records";
import { MoveToButton, useMoveMenu } from "./move-to-menu";
import type { TaskMenuRow } from "./my-task-menu";
import { dueLabel, dueState, localToday } from "@/lib/task-due";
import { dueGroupName } from "@/lib/due-groups";
import { valueOnDay, type PostponeItem } from "@/lib/postpone-options";
import { deviceZone } from "@/lib/person-day";
import { TASK_DRAG_TYPE, BOARD_COLUMNS, DROP_TARGETS, canDrag, columnOf, dropDue, type BoardColumn } from "@/lib/board-due";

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
  // A record's properties (#820, components/task-properties.tsx).
  properties?: ReactNode;
  // Whether its date can be changed (a record needs a due date property).
  movable: boolean;
  // Shown on request (a similar task chosen while typing a new one, #865).
  flash?: boolean;
  // In the selection (#971): dragging it moves all selected cards.
  selected?: boolean;
  // Its menu (#882, components/my-task-menu.tsx): right click, the
  // context-menu key or Shift+F10, a long press on touch screens.
  menu?: TaskMenuRow;
  menuOpen?: boolean;
  onOpen: () => void;
  onToggle: (checked: boolean) => void;
  onMove: (due: string | null) => void;
  // #1031 (the postpone options, components/move-to-menu.tsx): a record's
  // date with its time of day and whether it can hold a time; a selected
  // card moves the whole selection, each with its own value.
  dueAt?: string | null;
  canTime?: boolean;
  onMoveEach?: (valueOf: (item: PostponeItem) => string | null) => void;
};

// The list's rows use the same type (#864, lib/board-due.ts).
const DRAG_TYPE = TASK_DRAG_TYPE;

export function MyTasksBoard({ cards, touch }: { cards: BoardCard[]; touch: boolean }) {
  const t = useT();
  const today = localToday();
  const zone = deviceZone() ?? "UTC";
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const move = useMoveMenu();
  const dragged = useRef<string | null>(null);
  const columns: { name: string; cards: BoardCard[] }[] = BOARD_COLUMNS.map((name) => ({ name, cards: [] as BoardCard[] }));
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
    <div className={`my-tasks-board${touch ? " touch" : ""}`} role="group" aria-label={t("Aufgaben nach Fälligkeit", "Tasks by due date")}>
      {columns.map((column) => {
        const target = DROP_TARGETS.includes(column.name as BoardColumn);
        return (
          <section
            key={column.name}
            aria-label={dueGroupName(column.name, t)}
            className={`my-tasks-column${column.name === "Überfällig" ? " overdue" : ""}${over === column.name ? " over" : ""}${dragging && !target ? " closed" : ""}`}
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
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver((o) => (o === column.name ? null : o));
            }}
            onDrop={target && !touch ? drop(column.name) : undefined}
          >
            <h2>
              {dueGroupName(column.name, t)} <small>{column.cards.length}</small>
            </h2>
            <ul>
              {column.cards.map((card) => {
                const title = card.title || t("Ohne Text", "No text");
                return (
                  <li
                    key={card.key}
                    {...card.menu}
                    data-menu-open={card.menuOpen || undefined}
                    data-task-key={card.key}
                    className={`my-task-card${card.checked ? " checked" : ""}${dragging === card.key ? " dragging" : ""}${card.flash ? " flash" : ""}${card.selected ? " selected" : ""}`}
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
                    <div className="my-task-card-head">
                      <input
                        type="checkbox"
                        aria-label={t(`${title} erledigt`, `${title} completed`)}
                        checked={card.checked}
                        disabled={card.busy}
                        onChange={(e) => card.onToggle(e.target.checked)}
                      />
                      <button type="button" className="my-task-card-title" onClick={card.onOpen}>
                        {title}
                      </button>
                      {card.movable && !card.checked && (
                        <MoveToButton
                          title={title}
                          className="my-task-card-move"
                          disabled={card.busy}
                          expanded={move.openKey === card.key}
                          onOpen={(button) => move.open(card, button)}
                        />
                      )}
                    </div>
                    <div className="my-task-card-meta">
                      <span className="my-task-card-source">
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
            {!column.cards.length && <p className="my-tasks-column-empty">{t("Keine Aufgaben", "No tasks")}</p>}
          </section>
        );
      })}
      {move.menu}
    </div>
  );
}
