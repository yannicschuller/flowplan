"use client";
// The menu of a task in My tasks (#882): a right click on a row of the list
// or a card of the board, the context-menu key or Shift+F10 on a focused
// row, a long press on touch screens (modules/ui/ui/pointer-drag.ts
// touchHold, as the handles do). One menu for the whole list or board.
//
// A task in a document gets the editor's state menu (modules/tasks/ui/task-
// status-menu.tsx TaskStatusItems – Offen, In Arbeit, Erledigt,
// Abgebrochen, Verschoben – and "Strg + L: nächster Status", which works on
// a focused row here as well); a record the options of its status property
// (modules/tasks/cross-records.ts `statuses`, its workflow's transitions). Then
// "Verschieben nach …" (modules/tasks/ui/move-to-menu.tsx, as a submenu),
// "Öffnen", and "Aufgabe löschen" or "In den Papierkorb". Only what the
// person may do shows (modules/tasks/my-task-menu.ts) – never a disabled item.
//
// #962: "Titel bearbeiten" (before "Öffnen") edits the task's text or the
// record's title right in the row – the way on phones and touch screens,
// where there is no double click; the field then keeps the focus.
//
// #978: "Wiederholen …" (after "Erinnerung") sets, changes or removes the
// repeat rule (modules/tasks/ui/my-task-repeat-dialog.tsx).
//
// #1089: "Zuweisen …" (after it) gives the task or record to other people
// (modules/tasks/ui/my-task-assign-dialog.tsx).
import { useSubscription } from "@/modules/ui/ui/effects";
import * as Dropdown from "@/modules/ui/ui/dropdown-menu";
import { MenuContent, MenuSubContent } from "@/modules/ui/ui/menu-sheet";
import { Fragment, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, type TouchEvent } from "react";
import { ArrowSquareOut, ArrowsLeftRight, Bell, BellRinging, BellSlash, CaretRight, Check, CheckCircle, FolderSimpleDashed, PencilSimple, Repeat, Trash, UserPlus } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { safeCollisionPadding } from "@/modules/ui/ui/safe-area";
import { TaskStatusHint, TaskStatusItems } from "@/modules/editor-kit/ui/task-status-menu";
import { useMoveChoices, type MoveItem } from "./move-to-menu";
import { touchHold } from "@/modules/ui/ui/pointer-drag";
import { choiceChipClass } from "@/modules/database-model/option-colors";
import { isMenuKey, type StatusOption } from "@/modules/tasks/my-task-menu";
import { nextStatus, type TaskStatus } from "@/modules/document-model/task-status";
import { eventMatches, isMacPlatform } from "@/modules/ui/keymap";
import { scrollSnapshot, useFollowScroll, type ScrollSnapshot } from "@/modules/ui/scroll-follow";
import { useMedia } from "@/modules/ui/ui/use-media";
import { SHEET_MEDIA } from "@/modules/ui/sheet-media";

export type TaskMenuStatus =
  | { kind: "task"; current: TaskStatus; onChoose: (status: TaskStatus) => void }
  | { kind: "record"; current: string; options: StatusOption[]; onChoose: (name: string) => void };
export type TaskMenuTarget = {
  // The data-task-key of its row or card.
  key: string;
  title: string;
  status?: TaskMenuStatus;
  move?: MoveItem;
  onOpen: () => void;
  // "Titel bearbeiten" (#962): only where the person may change it.
  rename?: () => void;
  // "In Seite verschieben …" (#969): to another document or database.
  relocate?: () => void;
  // "Auswählen" (#971): starts a selection with this task.
  select?: () => void;
  // "Erinnerung" (#973): the bell's choices, as a submenu.
  // paused: the task is done, its reminder waits (#1025).
  remind?: { on: boolean; paused?: boolean; choices: { key: string; label: string; checked?: boolean; run: () => void }[] };
  // "Wiederholen …" (#978): only where the person may set the rule.
  repeat?: () => void;
  // "Zuweisen …" (#1089): only where the person may change who has it.
  assign?: () => void;
  remove?: { kind: "task" | "record"; run: () => void };
};
type Anchor = { left: number; top: number; width: number; height: number };
const boxOf = (el: Element): Anchor => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};

export type TaskMenuRow = {
  onContextMenu: (e: MouseEvent<HTMLElement>) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onTouchEnd: (e: TouchEvent<HTMLElement>) => void;
  onClickCapture: (e: MouseEvent<HTMLElement>) => void;
  onMouseDown?: (e: MouseEvent<HTMLElement>) => void;
};

export function useTaskMenu() {
  const t = useT();
  // #1031: the person's postpone options, and the dialog of "Datum wählen …".
  const { choicesOf, picker } = useMoveChoices();
  // `keyboard`: opened with a key – an item takes the focus.
  // `touch`: when a long press opened it.
  // `scroll`: the containers around the row when it was measured – the
  // menu moves with the row from its place then while the list scrolls
  // (#1189).
  const [state, setState] = useState<{ id: number; target: TaskMenuTarget; anchor: Anchor; scroll: ScrollSnapshot; focus: HTMLElement | null; keyboard?: boolean; touch?: number } | null>(null);
  const [content, setContent] = useState<HTMLDivElement | null>(null);
  // On phones the menu is a sheet at the bottom edge: nothing to follow.
  const phone = useMedia(SHEET_MEDIA);
  useFollowScroll(content, phone ? null : state?.scroll);
  const opened = useRef(0);
  // A finger is down (a long press opens the menu, not the browser's
  // "contextmenu" that Android sends as well), the press that opened it
  // (its click goes nowhere), and the wait for it.
  const touching = useRef(false);
  const held = useRef(false);
  const waiting = useRef<(() => void) | null>(null);
  // "Titel bearbeiten" chosen: the focus goes to the title's field, not
  // back to the row.
  const renaming = useRef(false);
  const open = (target: TaskMenuTarget, anchor: Anchor, from: Element, focus: HTMLElement | null, how: { keyboard?: boolean; touch?: number } = {}) =>
    setState({ id: ++opened.current, target, anchor, scroll: scrollSnapshot(from), focus, ...how });
  const row = (target: TaskMenuTarget): TaskMenuRow => ({
    onContextMenu: (e) => {
      e.preventDefault();
      if (touching.current) return;
      open(target, { left: e.clientX, top: e.clientY, width: 0, height: 0 }, e.currentTarget, document.activeElement instanceof HTMLElement && e.currentTarget.contains(document.activeElement) ? document.activeElement : null);
    },
    onKeyDown: (e) => {
      const el = e.target instanceof HTMLElement ? e.target : e.currentTarget;
      if (isMenuKey(e)) {
        e.preventDefault();
        e.stopPropagation();
        open(target, boxOf(el), el, el, { keyboard: true });
        return;
      }
      // Mod+L: the next state, as in the editor.
      if (target.status?.kind === "task" && eventMatches(e.nativeEvent, "Mod+L", isMacPlatform())) {
        e.preventDefault();
        target.status.onChoose(nextStatus(target.status.current));
      }
    },
    onPointerDown: (e) => {
      held.current = false;
      if (e.pointerType !== "touch" || !e.isPrimary) return;
      touching.current = true;
      const card = e.currentTarget;
      waiting.current?.();
      // Below the row, never under the finger: lifting it there would
      // choose the item it rests on.
      waiting.current = touchHold(e, () => {
        held.current = true;
        open(target, boxOf(card), card, null, { touch: Date.now() });
      });
    },
    onPointerUp: () => {
      touching.current = false;
    },
    onPointerCancel: () => {
      touching.current = false;
    },
    // The finger lifted after a long press: no mouse events, no click (the
    // focus stays in the menu).
    onTouchEnd: (e) => {
      if (held.current && e.cancelable) e.preventDefault();
    },
    onClickCapture: (e) => {
      if (!held.current) return;
      held.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  });
  // Opened with a key: the current state (else the first item) takes the
  // focus, once per opening – Radix gives it to the menu itself, where a
  // first ↓ would be needed.
  const keyboardOpening = state?.keyboard ? state.id : 0;
  useSubscription(() => {
    const frame = keyboardOpening && requestAnimationFrame(() =>
      (
        document.querySelector<HTMLElement>('.my-task-menu [role="menuitemradio"][aria-checked="true"]') ??
        document.querySelector<HTMLElement>('.my-task-menu [role^="menuitem"]')
      )?.focus(),
    );
    return () => {
      if (keyboardOpening) cancelAnimationFrame(frame);
    };
  }, [keyboardOpening]);
  const close = () => setState(null);
  let menu: ReactNode = null;
  if (state) {
    const { target, anchor } = state;
    const status = target.status;
    const moves = target.move ? choicesOf(target.move) : [];
    menu = (
      <Dropdown.Root open modal={false} onOpenChange={(next) => !next && close()}>
        <Dropdown.Trigger asChild>
          <span aria-hidden className="task-status-anchor position-fixed pointer-events-none" style={{ left: anchor.left, top: anchor.top, width: anchor.width, height: anchor.height }} />
        </Dropdown.Trigger>
        <Dropdown.Portal>
          <MenuContent
            ref={setContent}
            collisionPadding={safeCollisionPadding()}
            className="dropdown task-status-menu my-task-menu min-w-55 max-w-[min(20rem,calc(100vw-1rem))] pointer-coarse:[&_.dropdown-item]:min-h-11"
            align="start"
            sideOffset={anchor.height ? 4 : 2}
            aria-label={t(`Aufgabe „${target.title}“`, `Task “${target.title}”`)}
            // What the lifted finger does right after a long press does not close it.
            onInteractOutside={(event) => {
              if (state.touch && Date.now() - state.touch < 1500) event.preventDefault();
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              if (renaming.current) {
                renaming.current = false;
                return;
              }
              // Back where the keyboard was – the same row after a change.
              const was = state.focus;
              if (!was) return;
              if (was.isConnected) was.focus({ preventScroll: true });
              else document.querySelector<HTMLElement>(`[data-task-key="${CSS.escape(target.key)}"] input[type="checkbox"]`)?.focus({ preventScroll: true });
            }}
          >
            {status?.kind === "task" && (
              <>
                <TaskStatusItems current={status.current} onChoose={(next) => next !== status.current && status.onChoose(next)} />
                <TaskStatusHint />
              </>
            )}
            {status?.kind === "record" && (
              <Dropdown.RadioGroup value={status.current} onValueChange={(next) => next !== status.current && status.onChoose(next)}>
                {status.options.map((option) => (
                  <Dropdown.RadioItem key={option.name} value={option.name} className="dropdown-item task-status-item my-task-menu-option">
                    <span className="task-status-name flex-1 flex min-w-0">
                      <span className={choiceChipClass({ type: "select", optionColors: option.color ? { [option.name]: option.color } : undefined }, option.name)}>
                        {option.name}
                      </span>
                    </span>
                    <Dropdown.ItemIndicator className="task-status-check">
                      <Check size={14} weight="bold" />
                    </Dropdown.ItemIndicator>
                  </Dropdown.RadioItem>
                ))}
              </Dropdown.RadioGroup>
            )}
            {status && <Dropdown.Separator className="dropdown-separator" />}
            {moves.length > 0 && (
              <Dropdown.Sub>
                <Dropdown.SubTrigger className="dropdown-item page-menu-sub-trigger">
                  <ArrowsLeftRight aria-hidden="true" />
                  {t("Verschieben nach …", "Move to …")}
                  <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
                </Dropdown.SubTrigger>
                <Dropdown.Portal>
                  <MenuSubContent
                    className="dropdown page-menu-sub my-task-menu-sub pointer-coarse:[&_.dropdown-item]:min-h-11"
                    aria-label={t("Verschieben nach", "Move to")}
                    sideOffset={4}
                    alignOffset={-4}
                    collisionPadding={safeCollisionPadding()}
                  >
                    {moves.map((choice) => (
                      <Fragment key={choice.column}>
                        {choice.column === "pick" && <Dropdown.Separator className="dropdown-separator" />}
                        <Dropdown.Item className="dropdown-item" onSelect={choice.run}>
                          {choice.icon}
                          <span>{choice.label}</span>
                          {choice.hint && <span className="dropdown-item-hint ml-auto pl-fixed-12 text-muted-foreground text-xs tabular-nums whitespace-nowrap">{choice.hint}</span>}
                        </Dropdown.Item>
                      </Fragment>
                    ))}
                  </MenuSubContent>
                </Dropdown.Portal>
              </Dropdown.Sub>
            )}
            {target.rename && (
              <Dropdown.Item
                className="dropdown-item"
                onSelect={() => {
                  renaming.current = true;
                  target.rename!();
                }}
              >
                <PencilSimple aria-hidden="true" />
                {t("Titel bearbeiten", "Edit title")}
              </Dropdown.Item>
            )}
            {target.remind && (
              <Dropdown.Sub>
                <Dropdown.SubTrigger className="dropdown-item page-menu-sub-trigger">
                  {target.remind.paused ? <BellSlash aria-hidden="true" /> : target.remind.on ? <BellRinging weight="fill" aria-hidden="true" /> : <Bell aria-hidden="true" />}
                  {t("Erinnerung", "Reminder")}
                  <CaretRight className="page-menu-sub-caret" aria-hidden="true" />
                </Dropdown.SubTrigger>
                <Dropdown.Portal>
                  <MenuSubContent className="dropdown page-menu-sub my-task-menu-sub pointer-coarse:[&_.dropdown-item]:min-h-11" aria-label={t("Erinnerung", "Reminder")} sideOffset={4} alignOffset={-4} collisionPadding={safeCollisionPadding()}>
                    {target.remind.paused && <p className="dropdown-hint muted">{t("Erledigt – Erinnerung pausiert", "Done – reminder paused")}</p>}
                    {target.remind.choices.map((choice) => (
                      <Dropdown.Item key={choice.key} className={choice.key === "off" ? "dropdown-item danger" : "dropdown-item"} onSelect={choice.run}>
                        {choice.checked ? <Check aria-hidden="true" /> : <Bell aria-hidden="true" />}
                        {choice.label}
                      </Dropdown.Item>
                    ))}
                  </MenuSubContent>
                </Dropdown.Portal>
              </Dropdown.Sub>
            )}
            {target.repeat && (
              <Dropdown.Item className="dropdown-item" onSelect={target.repeat}>
                <Repeat aria-hidden="true" />
                {t("Wiederholen …", "Repeat …")}
              </Dropdown.Item>
            )}
            {target.assign && (
              <Dropdown.Item className="dropdown-item" onSelect={target.assign}>
                <UserPlus aria-hidden="true" />
                {t("Zuweisen …", "Assign …")}
              </Dropdown.Item>
            )}
            {target.select && (
              <Dropdown.Item className="dropdown-item" onSelect={target.select}>
                <CheckCircle aria-hidden="true" />
                {t("Auswählen", "Select")}
              </Dropdown.Item>
            )}
            {target.relocate && (
              <Dropdown.Item className="dropdown-item" onSelect={target.relocate}>
                <FolderSimpleDashed aria-hidden="true" />
                {t("In Seite verschieben …", "Move to page …")}
              </Dropdown.Item>
            )}
            <Dropdown.Item className="dropdown-item" onSelect={target.onOpen}>
              <ArrowSquareOut aria-hidden="true" />
              {t("Öffnen", "Open")}
            </Dropdown.Item>
            {target.remove && (
              <>
                <Dropdown.Separator className="dropdown-separator" />
                <Dropdown.Item className="dropdown-item danger" onSelect={target.remove.run}>
                  <Trash aria-hidden="true" />
                  {target.remove.kind === "task" ? t("Aufgabe löschen", "Delete task") : t("In den Papierkorb", "Move to trash")}
                </Dropdown.Item>
              </>
            )}
          </MenuContent>
        </Dropdown.Portal>
      </Dropdown.Root>
    );
  }
  const openAt = (target: TaskMenuTarget, button: HTMLElement, keyboard: boolean) => open(target, boxOf(button), button, button, { keyboard });
  return {
    row,
    openAt,
    menu: (
      <>
        {menu}
        {picker}
      </>
    ),
    openKey: state?.target.key ?? null,
  };
}
