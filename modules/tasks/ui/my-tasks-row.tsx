"use client";
// A task's row in My tasks – the counterpart of a record's RecordRow
// (modules/tasks/ui/my-records.tsx) – and the tools both rows end with:
// the drag handle and "Verschieben nach …" (#864).
import type { LiHTMLAttributes, ReactNode } from "react";
import { CalendarBlank, DotsSixVertical, DotsThree } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { PageIcon } from "@/modules/ui/ui/ui";
import { dueLabel, dueState } from "@/modules/document-model/task-due";
import { parseTaskRepeat, taskRepeatText } from "@/modules/document-model/task-repeat";
import { statusName, type TaskStatus } from "@/modules/document-model/task-status";
import { TaskStatusIcon } from "@/modules/editor-kit/ui/task-status-menu";
import { canDrag } from "@/modules/tasks/board-due";
import { MoveToButton } from "./move-to-menu";
import { TaskTitleEdit } from "./task-title-edit";
import type { TaskMenuRow } from "./my-task-menu";
import type { TitleEditing } from "./my-records";
import { DUE_CHIP_HIT, ROW_CHECK, TASK_PAGE, TASK_PAGE_NAME, TASK_RECORD, TASK_REPEAT, TASK_ROW, TASK_ROW_COMPACT, TASK_ROW_STATUS, TASK_SOURCE, TASK_WHERE, TASK_WHERE_SEP } from "./task-classes";
import type { Mover, Task } from "./my-tasks-data";

// The drag handle left of a row (mouse and pen), shown while hovered or dragged.
const HANDLE =
  "my-task-handle absolute top-1/2 left-[-1.375rem] flex items-center justify-center w-4.5 h-6 rounded-[0.25rem] text-muted-foreground opacity-0 [translate:0_-50%] cursor-grab [transition:opacity_0.12s_ease] motion-reduce:[transition:none] [li:hover>&]:opacity-100 [li.dragging>&]:opacity-100 hover-any:bg-hover hover-any:text-foreground";
// "Verschieben nach …" of a row: in the last column, on hover only with a mouse.
const ROW_MOVE =
  "my-task-move row-1 col-[-2] size-6 text-muted-foreground hover-any:text-foreground focus-visible:text-foreground aria-expanded:text-foreground pointer-fine-hover:[li:not(:hover,:focus-within)>&:not([aria-expanded=true])]:opacity-0 tasks-touch:size-11 tasks-touch:-my-2.5";

// The handle (hover, mouse and pen only) and "Verschieben nach …" of a row.
// `actions` (#1029, the start page's widget): "⋯" opens the row's menu – the
// date, the destination, the reminder, deleting – instead of the handle and
// the button.
export function RowTools({
  m,
  title,
  phone,
  expanded,
  onMoveMenu,
  actions,
}: {
  m: Mover;
  title: string;
  phone: boolean;
  expanded: boolean;
  onMoveMenu: (button: HTMLElement) => void;
  actions?: { open: boolean; onOpen: (button: HTMLElement, keyboard: boolean) => void };
}) {
  const t = useT();
  if (actions)
    return (
      <button
        type="button"
        className={`icon-button ${ROW_MOVE} my-task-more`}
        aria-haspopup="menu"
        aria-expanded={actions.open || undefined}
        aria-label={t(`Aktionen für „${title}“`, `Actions for “${title}”`)}
        title={t("Aktionen", "Actions")}
        onClick={(e) => actions.onOpen(e.currentTarget, e.detail === 0)}
      >
        <DotsThree size={16} weight="bold" />
      </button>
    );
  return (
    <>
      {!phone && canDrag(m) && (
        <span className={HANDLE} aria-hidden="true" title={t("Ziehen, um das Datum zu ändern", "Drag to change the date")}>
          <DotsSixVertical size={14} weight="bold" />
        </span>
      )}
      {m.movable && !m.checked && (
        <MoveToButton title={title} className={`${ROW_MOVE} tasks-narrow:row-2`} disabled={m.busy} expanded={expanded} onOpen={onMoveMenu} />
      )}
    </>
  );
}

export function TaskRow({
  task,
  taskKey: key,
  checked,
  busy,
  settling,
  fresh,
  onChange,
  onOpen,
  onSource,
  workspace,
  row,
  menu,
  menuOpen,
  editTitle,
  bell,
  onDue,
  dueOpen,
  compact = false,
  children,
}: {
  task: Task;
  taskKey: string;
  checked: boolean;
  busy: boolean;
  settling: boolean;
  // Given to me since I last looked: "Neu" (#208).
  fresh: boolean;
  onChange: (patch: { checked?: boolean; due?: string | null }) => void;
  onOpen: () => void;
  // "In Seite verschieben …" (#969): only when the person may move it.
  onSource?: () => void;
  workspace?: ReactNode;
  row?: Pick<LiHTMLAttributes<HTMLLIElement>, "draggable" | "onDragStart" | "onDragEnd" | "className">;
  menu: TaskMenuRow;
  menuOpen: boolean;
  // "Titel bearbeiten" (#962): only when the person may change the text.
  editTitle?: TitleEditing;
  bell?: ReactNode;
  // #1118: the date chip opens "Verschieben nach …" with "Datum entfernen"
  // – the way to remove a date, with the row's "×" gone; only where the
  // person may change the task.
  onDue?: (button: HTMLElement) => void;
  dueOpen?: boolean;
  // The start page's widget (#1029): the narrow arrangement at every width.
  compact?: boolean;
  children?: ReactNode;
}) {
  const t = useT();
  const status: TaskStatus | null = task.status && task.status !== "open" && task.status !== "done" && !settling ? task.status : null;
  const rule = parseTaskRepeat(task.repeat);
  const repeat = rule ? taskRepeatText(rule, t) : "";
  // #1027: a task in a record's document – its database, "›", the record (a
  // click opens it); the database label alone otherwise.
  const recordName = task.rowId && task.record ? task.record.title || t("Ohne Titel", "Untitled") : null;
  // The page label's own place in the row – or the wrapper's, with the record.
  const place = compact
    ? "row-2 col-2 [justify-self:start] min-w-0 max-w-full"
    : "tasks-narrow:row-2 tasks-narrow:col-[1/3] tasks-narrow:[justify-self:end] tasks-narrow:max-w-full";
  // The label of a record is cut at 340px; in a narrow row it has the width of its column.
  const whereWidth = compact ? "" : "max-w-[21.25rem]";
  const touch = "tasks-touch:min-h-10 tasks-touch:-my-2.5";
  const pageButton = (
    <button
      type="button"
      className={`${TASK_PAGE}${onSource ? ` ${TASK_SOURCE}` : ""} ${recordName === null ? place : ""} ${touch}`}
      // #969: the source label moves the task to another page (click or
      // right click); read-only tasks keep opening their page.
      title={onSource ? t("In Seite verschieben …", "Move to page …") : undefined}
      aria-haspopup={onSource ? "dialog" : undefined}
      onClick={() => (onSource ? onSource() : onOpen())}
      onContextMenu={
        onSource
          ? (e) => {
              e.preventDefault();
              e.stopPropagation();
              onSource();
            }
          : undefined
      }
    >
      <PageIcon name={task.icon} size={14} />
      <span className={TASK_PAGE_NAME}>{task.title || t("Ohne Titel", "Untitled")}</span>
    </button>
  );
  return (
    <li
      data-task-key={key}
      {...menu}
      data-menu-open={menuOpen || undefined}
      className={[compact ? TASK_ROW_COMPACT : status ? TASK_ROW_STATUS : TASK_ROW, checked && "checked", row?.className].filter(Boolean).join(" ")}
      draggable={row?.draggable}
      onDragStart={row?.onDragStart}
      onDragEnd={row?.onDragEnd}
    >
      <input
        type="checkbox"
        className={`${ROW_CHECK} ${compact ? "row-1 col-1" : "tasks-narrow:row-1 tasks-narrow:col-1 tasks-narrow:[align-self:start] tasks-narrow:mr-[0.4375rem]"}`}
        aria-label={`${task.text} erledigt`}
        checked={checked}
        disabled={busy}
        onChange={(e) => onChange({ checked: e.target.checked })}
      />
      <span
        className={`my-task-text ${compact ? "row-1 col-[2/-2] min-w-0 wrap-anywhere" : "tasks-narrow:row-1 tasks-narrow:col-[2/-1] tasks-narrow:min-w-0 tasks-narrow:wrap-anywhere"}`}
        // #962: a double click edits it in place (mouse and pen).
        onDoubleClick={
          editTitle && !editTitle.editing
            ? (e) => {
                e.preventDefault();
                window.getSelection()?.removeAllRanges();
                editTitle.start();
              }
            : undefined
        }
      >
        {editTitle?.editing ? (
          <TaskTitleEdit
            value={task.text}
            label={t(`Text von „${task.text || "Ohne Text"}“`, `Text of “${task.text || "No text"}”`)}
            onSave={editTitle.save}
            onCancel={editTitle.cancel}
          />
        ) : (
          task.text || t("Ohne Text", "No text")
        )}
        {fresh && !checked && (
          <span
            className="inline-block ml-2 py-px px-1.5 rounded-control bg-blue-tint text-primary text-xs font-demibold align-[0.0625rem]"
            title={t("Dir gegeben seit deinem letzten Besuch hier", "Given to you since your last visit here")}>
            {t("Neu", "New||task")}
          </span>
        )}
        {repeat && (
          <span className={TASK_REPEAT} role="img" aria-label={repeat} title={repeat}>
            🔁
          </span>
        )}
        {workspace}
      </span>
      {status && (
        <span
          className={`my-task-status inline-flex items-center gap-1.25 shrink-0 text-sm text-secondary-text [&_.task-status-icon]:size-3.25 [&_.task-status-icon::after]:size-3.25 ${compact ? "row-2 col-3" : "tasks-narrow:row-2 tasks-narrow:col-[-5]"}`}
          data-status={status}
        >
          <TaskStatusIcon status={status} />
          {statusName(t, status)}
        </span>
      )}
      {recordName === null ? (
        pageButton
      ) : (
        <span className={`${TASK_WHERE} ${whereWidth} ${place}`}>
          {pageButton}
          <span className={TASK_WHERE_SEP} aria-hidden="true">
            ›
          </span>
          <button type="button" className={`${TASK_RECORD} ${touch}`} title={t(`Eintrag „${recordName}“ öffnen`, `Open the record “${recordName}”`)} onClick={onOpen}>
            {task.record?.icon && <PageIcon name={task.record.icon} size={14} />}
            <span className="my-task-record-name">{recordName}</span>
          </button>
        </span>
      )}
      {task.due && onDue ? (
        <button
          type="button"
          className={`task-due task-due-${dueState(task.due, task.checked)} ${DUE_CHIP_HIT} ${compact ? "row-2 col-[4/-1] justify-self-end" : "tasks-narrow:row-2 tasks-narrow:col-[-4]"}`}
          data-due-chip=""
          aria-haspopup="menu"
          aria-expanded={dueOpen || undefined}
          aria-label={t(`Fälligkeit von ${task.text}: ${dueLabel(task.due)}`, `Due date of ${task.text}: ${dueLabel(task.due)}`)}
          title={t("Datum ändern oder entfernen", "Change or remove the date")}
          disabled={busy}
          onClick={(e) => onDue(e.currentTarget)}
        >
          <CalendarBlank className="task-due-icon" size={12} aria-hidden="true" />
          {dueLabel(task.due)}
        </button>
      ) : (
        <label
          className={`task-due ${task.due ? `task-due-${dueState(task.due, task.checked)}` : "task-due-add opacity-55 border-dashed hover-any:opacity-100"} relative m-0 ${compact ? "row-2 col-[4/-1] justify-self-end" : "tasks-narrow:row-2 tasks-narrow:col-[-4]"}`}
        >
          {task.due ? (
            <>
              <CalendarBlank className="task-due-icon" size={12} aria-hidden="true" />
              {dueLabel(task.due)}
            </>
          ) : (
            t("+ Datum", "+ Date")
          )}
          <input
            type="date"
            className="absolute inset-0 opacity-0 w-full cursor-pointer tasks-touch:inset-x-[-0.25rem] tasks-touch:inset-y-[-0.625rem]"
            aria-label={t(`Fälligkeit von ${task.text}`, `Due date of ${task.text}`)}
            value={task.due || ""}
            disabled={busy}
            // The input lies invisible over the whole pill; Chrome and Edge
            // open their calendar only from the small icon at its right edge
            // and otherwise just focus a date field, so most clicks did
            // nothing (#863). Open the calendar on any click.
            onClick={(e) => {
              try {
                e.currentTarget.showPicker();
              } catch {
                /* not allowed here (or no support): the browser's own behaviour */
              }
            }}
            onChange={(e) => onChange({ due: e.target.value || null })}
          />
        </label>
      )}
      {bell}
      {children}
    </li>
  );
}
