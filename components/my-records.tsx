"use client";
// The database side of "Meine Aufgaben" (components/my-tasks.tsx, #314):
// records that can be done, from every database, in the same list as the
// tasks from documents. Here are a record's row and the controls that only
// apply to records – the database, a search and the saved views
// (lib/cross-records.ts).
import { useOnce } from "./use-once";
import { useEffect, useRef, useState, type LiHTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { BookmarkSimple, CalendarBlank, Database, MagnifyingGlass, X } from "@phosphor-icons/react";
import { choiceChipClass, type OptionColor } from "@/lib/option-colors";
import { useT } from "./i18n";
import { Select } from "./select";
import { Avatar, PageIcon } from "./ui";
import { dueLabel, dueState } from "@/lib/task-due";
import type { CrossFilter } from "@/lib/cross-records";
import type { TaskPropertiesOfDatabase, TaskPropertyValue } from "@/lib/my-task-properties";
import type { RecordStatuses } from "@/lib/cross-records";
import type { TaskMenuRow } from "./my-task-menu";
import { TaskTitleEdit } from "./task-title-edit";
import { PropertyChipIcon } from "./field-type-icon";
import { parseTaskRepeat, taskRepeatText } from "@/lib/task-repeat";
import { shownPageIcon } from "@/lib/page-link-icons";

export type TaskRecord = {
  pageId: string;
  database: string;
  icon: string;
  rowId: string;
  key: string;
  title: string;
  rowIcon: string;
  status: string;
  // The status option's colour (#719); older servers send none.
  statusColor?: OptionColor | null;
  due: string | null;
  // The due date with its time of day, null without one (#1028); older
  // servers send none.
  dueAt?: string | null;
  done: boolean;
  tracked: boolean;
  // The "done" property and its value now (#1026, "Rückgängig" after
  // ticking it off); older servers send none.
  doneState?: { field: string; value: string | boolean } | null;
  people: { id: string; name: string }[];
  // For the board's moves (#564); older servers send neither.
  dueField?: string | null;
  // The other end of its range, moved along (#1776); older servers send none.
  dueRange?: { field: string; value: string } | null;
  // Whether it takes a time of day (#1031); older servers send none.
  dueTimes?: boolean;
  version?: number;
  // In "Alle Arbeitsbereiche" (#564).
  workspaceId?: string;
  // The values of the properties shown for its database (#820), by
  // property id; older servers send none.
  properties?: Record<string, TaskPropertyValue>;
  // What the person may change (#882, My tasks' menu); older servers send none.
  editable?: boolean;
  statusEditable?: boolean;
  dueEditable?: boolean;
  // Its title property and whether the person may write it (#962,
  // "Titel bearbeiten"); older servers send neither.
  titleField?: string | null;
  titleEditable?: boolean;
  // Its repeat rule in the form of a task's, the date property it moves
  // and whether the person may set it (#978, "Wiederholen …"); older
  // servers send none.
  repeat?: string;
  repeatField?: string;
  repeatEditable?: boolean;
  // Its assignment property, whether it takes several people and whether
  // the person may set it (#1089, "Zuweisen …"); older servers send none.
  assignField?: string | null;
  assignMultiple?: boolean;
  assignEditable?: boolean;
};
export type RecordView = { id: string; name: string; filter: CrossFilter };
export type RecordsResult = {
  records: TaskRecord[];
  databases: { id: string; title: string }[];
  limited: boolean;
  views: RecordView[];
  // Per database: the properties to choose from and those shown (#820).
  properties?: TaskPropertiesOfDatabase[];
  // Per database its status options (#882).
  statuses?: RecordStatuses[];
};

// The status as its chip in the database's own views (#719): the option's
// colour, else the fixed look of an option without one.
export const statusChipClass = (r: Pick<TaskRecord, "status" | "statusColor">) =>
  choiceChipClass({ type: "select", optionColors: r.statusColor ? { [r.status]: r.statusColor } : undefined }, r.status);

// One record among the tasks: the box ticks it off (its status or checkbox,
// as the widgets do), the title opens it; its database, status, people and
// due date follow, then the bell – the date last and the bell in its own
// grid column, as in a task's row, so both line up (#1110).
//
// #962: with `editTitle`, a double click on the title (mouse and pen)
// edits it in place. A single click on the title then opens the record
// only once a double click can no longer follow, so a double click never
// opens it; a tap, the keyboard and a click beside the title open it at
// once.
const DOUBLE_CLICK_MS = 250;
export type TitleEditing = { editing: boolean; start: () => void; save: (title: string) => void; cancel: () => void };
export function RecordRow({
  record: r,
  taskKey,
  checked,
  busy,
  settling,
  onToggle,
  onOpen,
  workspace,
  properties,
  row,
  menu,
  menuOpen,
  editTitle,
  onSource,
  bell,
  onDue,
  dueOpen,
  onAssign,
  assignOpen,
  children,
}: {
  record: TaskRecord;
  taskKey: string;
  checked: boolean;
  busy: boolean;
  settling: boolean;
  onToggle: (done: boolean) => void;
  onOpen: () => void;
  // The workspace's label in "Alle Arbeitsbereiche" (#564).
  workspace?: ReactNode;
  // Its properties (#820, components/task-properties.tsx).
  properties?: ReactNode;
  // Dragging the row to another due group and "Verschieben nach …" (#864,
  // components/my-tasks.tsx): the row's drag handlers and class, and the
  // handle and the button.
  row?: Pick<LiHTMLAttributes<HTMLLIElement>, "draggable" | "onDragStart" | "onDragEnd" | "className">;
  // Its menu (#882, components/my-task-menu.tsx): right click, keys, long press.
  menu?: TaskMenuRow;
  menuOpen?: boolean;
  // "Titel bearbeiten" (#962): only when the person may change the title.
  editTitle?: TitleEditing;
  // "In Seite verschieben …" (#969): only when the person may move it.
  onSource?: () => void;
  // Its reminder's bell (#973, components/task-bell.tsx): a child of the
  // row, in the column of a task's bell (#1110).
  bell?: ReactNode;
  // #1118: the date chip opens the row's "Verschieben nach …" with "Datum
  // entfernen" – only where the person may change the date.
  onDue?: (button: HTMLElement) => void;
  dueOpen?: boolean;
  // #1131: the people chip opens "Zuweisen …" – only where the person may
  // change who has the record.
  onAssign?: (chip: HTMLElement) => void;
  assignOpen?: boolean;
  children?: ReactNode;
}) {
  const t = useT();
  const title = r.title || t("Ohne Titel", "Untitled");
  const opening = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waitNoMore = () => {
    if (opening.current) clearTimeout(opening.current);
    opening.current = null;
  };
  useEffect(() => waitNoMore, []);
  const onTitle = (e: MouseEvent) => !!editTitle && e.target instanceof Element && !!e.target.closest(".my-record-title");
  const click = (e: MouseEvent) => {
    waitNoMore();
    const pointer = (e.nativeEvent as PointerEvent).pointerType;
    if (!onTitle(e) || e.detail === 0 || pointer === "touch") return onOpen();
    // The second click of a double click: the field opens instead.
    if (e.detail > 1) return;
    opening.current = setTimeout(() => {
      opening.current = null;
      onOpen();
    }, DOUBLE_CLICK_MS);
  };
  // A repeating record (#978), as a recurring task shows it.
  const rule = parseTaskRepeat(r.repeat);
  const repeats = rule ? taskRepeatText(rule, t) : "";
  const heading = (name: ReactNode) => (
    <span className="my-record-title my-task-text">
      {r.rowIcon && <PageIcon name={r.rowIcon} size={15} className="my-record-icon" />}
      {r.key && (
        <>
          <span className="sprint-row-id">{r.key}</span>{" "}
        </>
      )}
      {name}
      {repeats && (
        <span className="my-task-repeat" role="img" aria-label={repeats} title={repeats}>
          🔁
        </span>
      )}
    </span>
  );
  // #969: the database's label opens "In Seite verschieben …" (click or right click).
  const pickTarget = onSource
    ? (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        waitNoMore();
        onSource();
      }
    : undefined;
  const database = (
    <span
      className={`my-record-db${onSource ? " my-task-source" : ""}`}
      title={onSource ? t("In Seite verschieben …", "Move to page …") : undefined}
      onClick={pickTarget}
      onContextMenu={pickTarget}
    >
      <PageIcon name={shownPageIcon(r.icon, "database")} size={13} />
      <span>{r.database || t("Ohne Titel", "Untitled")}</span>
    </span>
  );
  const where = workspace ? (
    <span className="my-record-where">
      {database}
      {workspace}
    </span>
  ) : (
    database
  );
  return (
    <li {...row} {...menu} data-menu-open={menuOpen || undefined} data-task-key={taskKey} className={`my-record${checked ? " checked" : ""}${row?.className ? ` ${row.className}` : ""}`}>
      <input
        type="checkbox"
        aria-label={t(`${title} erledigt`, `${title} completed`)}
        checked={checked}
        disabled={busy}
        onChange={(e) => onToggle(e.target.checked)}
      />
      {editTitle?.editing ? (
        <div className="my-record-main my-record-editing">
          {heading(
            <TaskTitleEdit
              value={r.title}
              label={t(`Titel von „${title}“`, `Title of “${title}”`)}
              onSave={editTitle.save}
              onCancel={editTitle.cancel}
            />,
          )}
          {where}
        </div>
      ) : (
        <button
          type="button"
          className="my-record-main"
          onClick={click}
          onDoubleClick={(e) => {
            if (!onTitle(e)) return;
            waitNoMore();
            e.preventDefault();
            editTitle!.start();
          }}
        >
          {heading(title)}
          {where}
        </button>
      )}
      <span className="my-record-meta">
        {/* The state with the icon of its property's type (#1121), the date
            with its calendar; the people without one (#1135): their avatars
            say enough. */}
        {r.status && !settling && (
          <span className={`${statusChipClass(r)} my-record-status`}>
            <PropertyChipIcon type="select" />
            <span className="my-record-status-text">{r.status}</span>
          </span>
        )}
        <AssigneeChips people={r.people} disabled={busy} onAssign={onAssign} open={assignOpen} />
        {r.due &&
          (onDue ? (
            <button
              type="button"
              className={`task-due task-due-${dueState(r.due, checked)}`}
              data-due-chip=""
              aria-haspopup="menu"
              aria-expanded={dueOpen || undefined}
              aria-label={t(`Fälligkeit von ${title}: ${dueLabel(r.due)}`, `Due date of ${title}: ${dueLabel(r.due)}`)}
              title={t("Datum ändern oder entfernen", "Change or remove the date")}
              disabled={busy}
              onClick={(e) => onDue(e.currentTarget)}
            >
              <CalendarBlank className="task-due-icon" size={12} aria-hidden="true" />
              {dueLabel(r.due)}
            </button>
          ) : (
            <span className={`task-due task-due-${dueState(r.due, checked)}`}>
              <CalendarBlank className="task-due-icon" size={12} aria-hidden="true" />
              {dueLabel(r.due)}
            </span>
          ))}
      </span>
      {bell}
      {properties}
      {children}
    </li>
  );
}

// The people a record is assigned to (#1121: with the person property's
// icon), up to three avatars and "+n". #1131: with `onAssign` – where the
// person may change who has it – a button that opens "Zuweisen …" (#1089)
// at the chip; otherwise just the avatars.
export function AssigneeChips({
  people,
  disabled,
  onAssign,
  open,
}: {
  people: { id: string; name: string }[];
  disabled?: boolean;
  onAssign?: (chip: HTMLElement) => void;
  open?: boolean;
}) {
  const t = useT();
  if (!people.length) return null;
  const chips = (
    <>
      {people.slice(0, 3).map((p) => (
        <Avatar key={p.id} name={p.name} userId={p.id} small />
      ))}
      {people.length > 3 && <span className="my-record-more">+{people.length - 3}</span>}
    </>
  );
  if (!onAssign) return <span className="my-record-people">{chips}</span>;
  const names = people.map((p) => p.name).join(", ");
  return (
    <button
      type="button"
      className="my-record-people my-record-people-button"
      data-assign-chip=""
      aria-haspopup="dialog"
      aria-expanded={open || undefined}
      aria-label={t(`Zuweisung ändern (${names})`, `Change assignee (${names})`)}
      title={t("Zuweisung ändern", "Change assignee")}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onAssign(e.currentTarget);
      }}
    >
      {chips}
    </button>
  );
}

// Database, search and "save as view" – labelled as applying to records
// only, since tasks in documents have neither.
export function RecordTools({
  databases,
  database,
  query,
  onDatabase,
  onQuery,
  onSave,
}: {
  databases: { id: string; title: string }[];
  database: string;
  query: string;
  onDatabase: (id: string) => void;
  onQuery: (query: string) => void;
  onSave: (name: string) => Promise<boolean>;
}) {
  const t = useT();
  const [naming, setNaming] = useState<string | null>(null);
  const saving = useOnce();
  return (
    <div className="record-filters" role="group" aria-label={t("Nur für Einträge aus Datenbanken", "Only for records from databases")}>
      <span className="record-filters-label" aria-hidden="true">
        <Database size={14} />
        {t("Nur Datenbanken:", "Databases only:")}
      </span>
      <Select aria-label={t("Datenbank", "Database")} value={database} onChange={(e) => onDatabase(e.target.value)}>
        <option value="">{t("Alle Datenbanken", "All databases")}</option>
        {databases.map((d) => (
          <option key={d.id} value={d.id}>
            {d.title || t("Ohne Titel", "Untitled")}
          </option>
        ))}
      </Select>
      <span className="record-search">
        <MagnifyingGlass size={14} aria-hidden="true" />
        <input
          type="search"
          aria-label={t("Einträge durchsuchen", "Search records")}
          placeholder={t("Einträge durchsuchen …", "Search records …")}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
        />
      </span>
      {naming === null ? (
        <button type="button" className="button compact" onClick={() => setNaming("")}>
          <BookmarkSimple /> {t("Als Ansicht speichern", "Save as view")}
        </button>
      ) : (
        <form
          className="record-view-name"
          onSubmit={(e) => {
            e.preventDefault();
            void saving.run(async () => {
              if (!naming.trim()) return;
              if (await onSave(naming)) setNaming(null);
            });
          }}
        >
          <input
            autoFocus
            aria-label={t("Name der Ansicht", "View name")}
            placeholder={t("z. B. Meine Tickets", "e.g. My tickets")}
            maxLength={80}
            value={naming}
            onChange={(e) => setNaming(e.target.value)}
          />
          <button className="button compact primary" disabled={saving.busy}>{t("Speichern", "Save")}</button>
          <button type="button" className="icon-button" aria-label={t("Abbrechen", "Cancel")} onClick={() => setNaming(null)}>
            <X />
          </button>
        </form>
      )}
    </div>
  );
}

// The saved views as chips; the one shown is pressed, pressing it again
// leaves it.
export function RecordViews({
  views,
  active,
  onPick,
  onDelete,
}: {
  views: RecordView[];
  active: string;
  onPick: (view: RecordView | null) => void;
  onDelete: (view: RecordView) => void;
}) {
  const t = useT();
  if (!views.length) return null;
  return (
    <div className="record-view-tabs" role="group" aria-label={t("Gespeicherte Ansichten", "Saved views")}>
      {views.map((v) => (
        <span key={v.id} className="chip-group">
          <button
            type="button"
            aria-pressed={active === v.id}
            className="chip-button"
            onClick={() => onPick(active === v.id ? null : v)}
          >
            <BookmarkSimple aria-hidden /> {v.name}
          </button>
          <button
            type="button"
            className="icon-button chip-remove"
            aria-label={t(`Ansicht ${v.name} löschen`, `Delete view ${v.name}`)}
            onClick={() => onDelete(v)}
          >
            <X size={12} />
          </button>
        </span>
      ))}
    </div>
  );
}
