"use client";
// The database side of "Meine Aufgaben" (modules/tasks/ui/my-tasks.tsx, #314):
// records that can be done, from every database, in the same list as the
// tasks from documents. Here are a record's row and the controls that only
// apply to records – the database, a search and the saved views
// (modules/tasks/cross-records.ts).
import { useSubscription } from "@/modules/ui/ui/effects";
import { useRef, useState, type LiHTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { BookmarkSimple, CalendarBlank, Database, MagnifyingGlass, X } from "@phosphor-icons/react";
import { choiceChipClass, type OptionColor } from "@/modules/database-model/option-colors";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { Avatar, PageIcon } from "@/modules/ui/ui/ui";
import { dueLabel, dueState } from "@/modules/document-model/task-due";
import type { CrossFilter, RecordStatuses } from "@/modules/tasks/cross-records";
import type { TaskPropertiesOfDatabase, TaskPropertyValue } from "@/modules/tasks/my-task-properties";
import type { TaskMenuRow } from "./my-task-menu";
import { TaskTitleEdit } from "./task-title-edit";
import { DUE_CHIP_HIT, PEOPLE, PEOPLE_BUTTON, PEOPLE_MORE, RECORD_ROW, RECORD_ROW_COMPACT, ROW_CHECK, TASK_REPEAT } from "./task-classes";
import { PropertyChipIcon } from "@/modules/databases/ui/field-type-icon";
import { parseTaskRepeat, taskRepeatText } from "@/modules/document-model/task-repeat";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";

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
  compact = false,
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
  // Its properties (#820, modules/tasks/ui/task-properties.tsx).
  properties?: ReactNode;
  // Dragging the row to another due group and "Verschieben nach …" (#864,
  // modules/tasks/ui/my-tasks.tsx): the row's drag handlers and class, and the
  // handle and the button.
  row?: Pick<LiHTMLAttributes<HTMLLIElement>, "draggable" | "onDragStart" | "onDragEnd" | "className">;
  // Its menu (#882, modules/tasks/ui/my-task-menu.tsx): right click, keys, long press.
  menu?: TaskMenuRow;
  menuOpen?: boolean;
  // "Titel bearbeiten" (#962): only when the person may change the title.
  editTitle?: TitleEditing;
  // "In Seite verschieben …" (#969): only when the person may move it.
  onSource?: () => void;
  // Its reminder's bell (#973, modules/tasks/ui/task-bell.tsx): a child of the
  // row, in the column of a task's bell (#1110).
  bell?: ReactNode;
  // The start page's widget (#1029): the narrow arrangement at every width.
  compact?: boolean;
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
  useSubscription(() => waitNoMore, []);
  const onTitle = (e: MouseEvent) => !!editTitle && e.target instanceof Element && !!e.target.closest(".my-record-title");
  const click = (e: MouseEvent) => {
    waitNoMore();
    const pointer = "pointerType" in e.nativeEvent ? e.nativeEvent.pointerType : undefined;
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
  // Two lines at most; while edited in place, the field beside the key.
  const heading = (name: ReactNode) => (
    <span className={`my-record-title my-task-text ${editTitle?.editing ? RECORD_TITLE_EDITING : RECORD_TITLE} ${compact ? "row-1 col-[1/-1] self-start" : "tasks-narrow:row-1 tasks-narrow:col-[1/-1] tasks-narrow:self-start"}`}>
      {r.rowIcon && <PageIcon name={r.rowIcon} size={15} className="mr-1.25 align-[-0.125rem]" />}
      {r.key && (
        <>
          <span className="sprint-row-id font-normal">{r.key}</span>{" "}
        </>
      )}
      {name}
      {repeats && (
        <span className={TASK_REPEAT} role="img" aria-label={repeats} title={repeats}>
          🔁
        </span>
      )}
    </span>
  );
  // #1110: narrow (and in the widget) the title and database stay one
  // button over both lines that lays them into the row's columns (subgrid):
  // the database below the title where a task's page starts.
  const main = compact ? RECORD_MAIN_COMPACT : RECORD_MAIN;
  const below = compact ? "row-2 col-1 justify-self-start min-w-0" : "tasks-narrow:row-2 tasks-narrow:col-1 tasks-narrow:justify-self-end tasks-narrow:min-w-0";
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
      className={`my-record-db inline-flex items-center gap-1.25 max-w-full text-secondary-text text-sm [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:whitespace-nowrap [&>:is(svg,img,span:first-child)]:shrink-0 ${onSource ? " my-task-source cursor-pointer rounded-[0.25rem] hover-any:text-primary hover-any:underline hover-any:underline-offset-2" : ""}${workspace ? "" : ` ${below}`}`}
      title={onSource ? t("In Seite verschieben …", "Move to page …") : undefined}
      onClick={pickTarget}
      onContextMenu={pickTarget}
    >
      <PageIcon name={shownPageIcon(r.icon, "database")} size={13} />
      <span>{r.database || t("Ohne Titel", "Untitled")}</span>
    </span>
  );
  const where = workspace ? (
    <span className={`flex flex-wrap items-center gap-x-2 gap-y-[0.1875rem] max-w-full min-w-0 ${below}`}>
      {database}
      {workspace}
    </span>
  ) : (
    database
  );
  return (
    <li
      {...row}
      {...menu}
      data-menu-open={menuOpen || undefined}
      data-task-key={taskKey}
      className={`my-record ${compact ? RECORD_ROW_COMPACT : RECORD_ROW}${checked ? " checked" : ""}${row?.className ? ` ${row.className}` : ""}`}
    >
      <input
        type="checkbox"
        className={`${ROW_CHECK} [align-self:start] mt-[calc((1.4em-1rem)/2)] ${compact ? "row-1 col-1" : "tasks-narrow:row-1 tasks-narrow:col-1 tasks-narrow:mr-[0.4375rem]"}`}
        aria-label={t(`${title} erledigt`, `${title} completed`)}
        checked={checked}
        disabled={busy}
        onChange={(e) => onToggle(e.target.checked)}
      />
      {editTitle?.editing ? (
        <div className={`my-record-main my-record-editing ${main} w-full`}>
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
          className={`my-record-main ${main}`}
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
      <span className={`my-record-meta flex items-center justify-end gap-2 min-w-0 ${compact ? "row-2 col-[3/-1] justify-self-end flex-wrap" : "row-1 col-3 tasks-narrow:row-2 tasks-narrow:justify-self-end tasks-narrow:flex-wrap"}`}>
        {/* The state with the icon of its property's type (#1121), the date
            with its calendar; the people without one (#1135): their avatars
            say enough. */}
        {r.status && !settling && (
          <span className={`${statusChipClass(r)} my-record-status gap-1 max-w-40 overflow-hidden`}>
            <PropertyChipIcon type="select" />
            <span className="min-w-0 overflow-hidden text-ellipsis">{r.status}</span>
          </span>
        )}
        <AssigneeChips people={r.people} disabled={busy} onAssign={onAssign} open={assignOpen} />
        {r.due &&
          (onDue ? (
            <button
              type="button"
              className={`task-due task-due-${dueState(r.due, checked)} ${DUE_CHIP_HIT}`}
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
            <span className={`task-due task-due-${dueState(r.due, checked)} m-0`}>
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

// The record's main part (a button; a block while its title is edited).
// Narrow, and always in the start page's widget (#1110), it spans both
// lines and lays the title and the database into the row's columns, with
// the row's gaps (RECORD_ROW, RECORD_ROW_COMPACT in task-classes.ts).
const RECORD_MAIN_BASE =
  "display-grid justify-stretch [justify-items:start] min-w-0 p-0 text-foreground text-left focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-2";
const RECORD_MAIN = `${RECORD_MAIN_BASE} grid-cols-[minmax(0,1fr)] gap-[0.1875rem] tasks-narrow:row-start-1 tasks-narrow:row-end-3 tasks-narrow:col-[2/-1] tasks-narrow:grid-cols-subgrid tasks-narrow:grid-rows-subgrid tasks-narrow:gap-x-1.5 tasks-narrow:gap-y-2 tasks-narrow:items-center`;
const RECORD_MAIN_COMPACT = `${RECORD_MAIN_BASE} row-start-1 row-end-3 col-[2/-2] grid-cols-subgrid grid-rows-subgrid gap-x-2 gap-y-0.5 items-center`;
const RECORD_TITLE_BASE = "max-w-full overflow-hidden [-webkit-box-orient:vertical] font-medium leading-[1.4] wrap-anywhere";
const RECORD_TITLE = `${RECORD_TITLE_BASE} [display:-webkit-box] [-webkit-line-clamp:2] [line-clamp:2]`;
const RECORD_TITLE_EDITING = `${RECORD_TITLE_BASE} flex items-baseline gap-1.25 w-full [-webkit-line-clamp:none] [line-clamp:none] [&>textarea]:flex-auto`;
// The fields and buttons of the record tools: 32px, 40px on touch screens;
// the fields 16px where iOS would zoom.
// tests/browser/mobile-edges.spec.ts measures these classes (16 px on phones).
const TOOL_FIELD = "h-8 text-md tasks-touch:h-10 tasks-field-touch:text-[1rem]";
const TOOL_BUTTON = "h-8 py-0 px-3 text-md tasks-touch:h-10";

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
      {people.length > 3 && <span className={PEOPLE_MORE}>+{people.length - 3}</span>}
    </>
  );
  if (!onAssign) return <span className={PEOPLE}>{chips}</span>;
  const names = people.map((p) => p.name).join(", ");
  return (
    <button
      type="button"
      className={`${PEOPLE} ${PEOPLE_BUTTON}`}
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
  return (
    <div
      className="record-filters flex flex-wrap items-center gap-2 m-0 pt-3 border-t border-t-border [--tw-border-style:dashed] text-md records-narrow:display-grid records-narrow:grid-cols-[auto_minmax(0,1fr)]"
      role="group"
      aria-label={t("Nur für Einträge aus Datenbanken", "Only for records from databases")}
    >
      <span className="inline-flex items-center gap-1.25 text-muted-foreground text-sm font-semibold whitespace-nowrap" aria-hidden="true">
        <Database size={14} />
        {t("Nur Datenbanken:", "Databases only:")}
      </span>
      <Select
        aria-label={t("Datenbank", "Database")}
        className="h-8 py-0 px-2.5 text-md tasks-touch:h-10 records-narrow:min-w-0"
        value={database}
        onChange={(e) => onDatabase(e.target.value)}
      >
        <option value="">{t("Alle Datenbanken", "All databases")}</option>
        {databases.map((d) => (
          <option key={d.id} value={d.id}>
            {d.title || t("Ohne Titel", "Untitled")}
          </option>
        ))}
      </Select>
      <span className="record-search relative flex items-center flex-[1_1_11.25rem] min-w-0 records-narrow:col-[1/-1]">
        <MagnifyingGlass size={14} aria-hidden="true" className="absolute left-2.5 text-muted-foreground pointer-events-none" />
        <input
          type="search"
          className={`w-full py-0 pr-2.5 pl-7.5 ${TOOL_FIELD}`}
          aria-label={t("Einträge durchsuchen", "Search records")}
          placeholder={t("Einträge durchsuchen …", "Search records …")}
          value={query}
          onChange={(e) => onQuery(e.target.value)}
        />
      </span>
      {naming === null ? (
        <button type="button" className={`button compact ${TOOL_BUTTON} records-narrow:col-[1/-1]`} onClick={() => setNaming("")}>
          <BookmarkSimple /> {t("Als Ansicht speichern", "Save as view")}
        </button>
      ) : (
        <form
          className="record-view-name flex items-center gap-1.5 records-narrow:col-[1/-1]"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!naming.trim()) return;
            if (await onSave(naming)) setNaming(null);
          }}
        >
          <input
            autoFocus
            className={`py-0 px-2.5 ${TOOL_FIELD} records-narrow:flex-1 records-narrow:min-w-0`}
            aria-label={t("Name der Ansicht", "View name")}
            placeholder={t("z. B. Meine Tickets", "e.g. My tickets")}
            maxLength={80}
            value={naming}
            onChange={(e) => setNaming(e.target.value)}
          />
          <button className={`button compact primary ${TOOL_BUTTON}`}>{t("Speichern", "Save")}</button>
          <button type="button" className="icon-button tasks-touch:h-10" aria-label={t("Abbrechen", "Cancel")} onClick={() => setNaming(null)}>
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
    <div className="record-view-tabs flex flex-wrap gap-1.5 mt-2 mx-0 mb-0" role="group" aria-label={t("Gespeicherte Ansichten", "Saved views")}>
      {views.map((v) => (
        <span key={v.id} className="inline-flex items-center">
          <button
            type="button"
            aria-pressed={active === v.id}
            className="chip-button inline-flex items-center gap-1.25 py-1 px-2.5 border border-border rounded-control text-sm-plus aria-pressed:border-primary aria-pressed:[background:var(--blue-light)] aria-pressed:text-accent-strong tasks-touch:min-h-10"
            onClick={() => onPick(active === v.id ? null : v)}
          >
            <BookmarkSimple aria-hidden /> {v.name}
          </button>
          <button
            type="button"
            className="icon-button chip-remove w-5.5 h-5.5 ml-[-0.25rem] tasks-touch:size-10 tasks-touch:ml-[-0.5rem]"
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
