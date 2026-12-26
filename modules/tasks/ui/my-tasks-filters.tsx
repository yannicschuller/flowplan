"use client";
// The row under "Aufgabe hinzufügen" (#612): "Filter (n)", "Eigenschaften"
// (#820), the search and "Liste / Board". Everything to filter is behind
// "Filter": a panel below the chip on larger screens, the bottom sheet on
// phones, with the same content. The filters that differ from the default
// show as chips below the row (modules/tasks/task-filter-count.ts), each
// removing its filter, with "Zurücksetzen" when there are several.
import { useRef, useState, type ReactNode } from "react";
import { FunnelSimple, SlidersHorizontal, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Modal } from "@/modules/ui/ui/ui";
import { ChipPopover } from "@/modules/ui/ui/chip-popover";
import { DUE_RANGES, type DueRange } from "@/modules/shared/due-range";
import { MY_TASKS_DEFAULTS, type MyTasksFilters, type TaskPerson, type TaskSource } from "@/modules/tasks/my-tasks-filter";
import { activeTaskFilters, type TaskFilterKey } from "@/modules/tasks/task-filter-count";
import { otherWidgetFilters } from "@/modules/tasks/home-task-filters";
import type { TaskPropertiesOfDatabase } from "@/modules/tasks/my-task-properties";
import { TaskPropertiesPicker } from "./task-properties";
import { DONE_LABEL } from "./task-classes";
import type { Layout, Scope } from "./my-tasks-prefs";

// A segment of the filters and of "Ansicht": on phones the segments share
// the row (the padding and size of .segmented label stay, as before).
const FILTER_LABEL =
  "[&:has(input:focus-visible)]:outline-2 [&:has(input:focus-visible)]:outline-primary [&:has(input:focus-visible)]:outline-offset-1 phone-sheet:flex-auto phone-sheet:min-w-0 phone-sheet:leading-[1.25] phone-sheet:text-center phone-sheet:text-balance tasks-touch:min-h-10";
// "Filter" and "Eigenschaften" as chips (desktop): the chip 36px high.
const MODE_CHIP = "[&>button]:h-9 [&>button]:py-0 [&>button]:px-3.5 [&>button]:text-md";
// The panels of "Filter" and "Eigenschaften".
const MODE_PANEL = "max-h-tasks-filters-panel [&>div]:p-3.5";
const FILTER_FIELD = "display-grid gap-1.5 min-w-0";
const FILTER_HEADING = "text-xs-plus font-semibold tracking-[0.02em] uppercase text-muted-foreground";

function Segmented<V extends string>({
  name,
  label,
  value,
  options,
  onPick,
  className,
  describedBy,
}: {
  name: string;
  label: string;
  value: V;
  // The value, its text and its hint.
  options: [V, string, string][];
  onPick: (v: V) => void;
  className: string;
  describedBy?: string;
}) {
  return (
    <span className={`segmented ${className}`} role="radiogroup" aria-label={label} aria-describedby={describedBy}>
      {options.map(([option, text, hint]) => (
        <label key={option} data-active={value === option} title={hint} className={FILTER_LABEL}>
          <input type="radio" name={name} checked={value === option} onChange={() => onPick(option)} />
          {text}
        </label>
      ))}
    </span>
  );
}

// The names and hints of the filters' choices.
// `pageName`: the own page as it is called now (#1771).
function filterTexts(t: (de: string, en: string) => string, pageName: string) {
  const rangeNames = {
    any: [t("Beliebig", "Any date"), t("Mit und ohne Datum", "With or without a date")],
    overdue: [t("Überfällig", "Overdue"), t("Fällig vor heute und noch offen", "Due before today and still open")],
    today: [t("Heute", "Today"), t("Heute fällig, dazu alles Überfällige", "Due today, plus everything overdue")],
    week: [t("Nächste 7 Tage", "Next 7 days"), t("Bis in 7 Tagen fällig, dazu alles Überfällige", "Due within 7 days, plus everything overdue")],
    dated: [t("Mit Datum", "With a date"), t("Alles mit Fälligkeit", "Everything with a due date")],
    undated: [t("Ohne Datum", "No date"), t("Alles ohne Fälligkeit", "Everything without a due date")],
  } satisfies Record<DueRange, [string, string]>;
  const sourceOptions: [TaskSource, string, string][] = [
    ["all", t("Alle", "All"), t("Aufgaben aus Dokumenten und Einträge aus Datenbanken", "Tasks from documents and records from databases")],
    ["documents", t("Dokumente", "Documents"), t(`Aufgaben mit Kästchen in Dokumenten, Journalen und deiner Seite „${pageName}“`, `Tasks with a checkbox in documents, journals and your page “${pageName}”`)],
    ["databases", t("Datenbanken", "Databases"), t("Einträge aus Datenbanken mit Status oder Erledigt-Häkchen", "Records from databases with a status or a done checkbox")],
  ];
  const personOptions: [TaskPerson, string, string][] = [
    ["mine", t("Mir zugewiesen", "Assigned to me"), t("Dir mit @ gegebene, eigene und Journal-Aufgaben; Einträge, in denen du in einer Personen-Eigenschaft stehst", "Tasks given to you with @, your own and journal tasks; records that list you in a person property")],
    ["all", t("Alle", "All"), t("Dazu alle Einträge aus Datenbanken, die du sehen kannst", "Plus every record from databases you can see")],
    ["own", t("Eigene", "My own||tasks"), t(`Nur deine Seite „${pageName}“`, `Only your page “${pageName}”`)],
  ];
  return { rangeNames, sourceOptions, personOptions };
}

export function MyTasksFilterRow({
  phone,
  everywhere,
  workspaceCount,
  pageName,
  filters,
  onFilters,
  onScope,
  unassigned,
  unassignedBusy,
  onUnassigned,
  wantRecords,
  databases,
  database,
  query,
  onDatabase,
  onQuery,
  recordTools,
  pageLink,
  properties,
  search,
  layout,
  onLayout,
}: {
  phone: boolean;
  everywhere: boolean;
  // "Dieser / Alle Arbeitsbereiche" only with more than one (#564).
  workspaceCount: number;
  pageName: string;
  filters: MyTasksFilters;
  onFilters: (patch: Partial<MyTasksFilters>) => void;
  onScope: (scope: Scope) => void;
  unassigned: boolean;
  unassignedBusy: boolean;
  onUnassigned: (on: boolean) => void;
  // The records take part; their databases, for the chip's name.
  wantRecords: boolean;
  databases: { id: string; title: string }[];
  database: string;
  query: string;
  onDatabase: (id: string) => void;
  onQuery: (query: string) => void;
  // The records' database, search and "Ansicht speichern" (one workspace).
  recordTools: ReactNode;
  pageLink: ReactNode;
  properties: { choices: TaskPropertiesOfDatabase[]; busy: boolean; onChange: (databaseId: string, fields: string[] | null) => void } | null;
  search: ReactNode;
  layout: Layout;
  onLayout: (layout: Layout) => void;
}) {
  const t = useT();
  const { source, person, range, done } = filters;
  // "Filter": its panel (larger screens) or sheet (phones).
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [propsOpen, setPropsOpen] = useState(false);
  // The row with "Filter" and the chips of the filters set, for the focus
  // after a chip is removed.
  const filterRow = useRef<HTMLDivElement>(null);
  const { rangeNames, sourceOptions, personOptions } = filterTexts(t, pageName);
  const nameOf = <V extends string>(options: [V, string, string][], value: V) => options.find(([option]) => option === value)?.[1] ?? value;
  // In the sheet (phones) 44px high, elsewhere 40px on touch screens.
  const checkHeight = phone ? "min-h-11" : "tasks-touch:min-h-10";
  const databaseName = (id: string) => {
    const known = databases.find((d) => d.id === id);
    return known ? known.title || t("Ohne Titel", "Untitled") : t("Datenbank", "Database");
  };
  // The filters that differ from the default: the count on "Filter" and
  // the chips below the row, each with its text and how it goes.
  const active = activeTaskFilters({ everywhere, source, person, range, done, unassigned, database, query, records: wantRecords });
  const chipOf = {
    scope: () => [t("Alle Arbeitsbereiche", "All workspaces"), () => onScope("here")],
    source: () => [t(`Quelle: ${nameOf(sourceOptions, source)}`, `Source: ${nameOf(sourceOptions, source)}`), () => onFilters({ source: "all" })],
    person: () => [t(`Person: ${nameOf(personOptions, person)}`, `Person: ${nameOf(personOptions, person)}`), () => onFilters({ person: "mine" })],
    range: () => [t(`Fällig: ${rangeNames[range][0]}`, `Due: ${rangeNames[range][0]}`), () => onFilters({ range: "any" })],
    done: () => [t("Erledigte zeigen", "Show completed"), () => onFilters({ done: false })],
    unassigned: () => [t("Ohne Person aus meinen Seiten", "Unassigned from my pages"), () => onUnassigned(false)],
    database: () => [t(`Datenbank: ${databaseName(database)}`, `Database: ${databaseName(database)}`), () => onDatabase("")],
    query: () => [t(`Suche: „${query.trim()}“`, `Search: “${query.trim()}”`), () => onQuery("")],
  } satisfies Record<TaskFilterKey, () => [string, () => void]>;
  // A removed chip hands the focus to the one now in its place, the last
  // one or "Filter", so the keyboard does not land on the page.
  const refocus = (index: number) =>
    requestAnimationFrame(() => {
      const row = filterRow.current;
      if (!row) return;
      const chips = row.querySelectorAll<HTMLButtonElement>(".my-tasks-active-filters button");
      (chips[Math.min(index, chips.length - 1)] || row.querySelector<HTMLButtonElement>(".my-tasks-more button, button.my-tasks-more"))?.focus();
    });
  const resetFilters = () => {
    if (everywhere) onScope("here");
    onFilters(MY_TASKS_DEFAULTS);
    onDatabase("");
    onQuery("");
    if (unassigned) onUnassigned(false);
    refocus(0);
  };
  const filterName = active.length ? t(`Filter, ${active.length} gesetzt`, `Filters, ${active.length} set`) : t("Filter", "Filters");
  const filterLabel = active.length ? `${t("Filter", "Filters")} (${active.length})` : t("Filter", "Filters");
  // The content of "Filter", the same in the panel and in the sheet.
  const filterBody = (
    <div className="display-grid gap-3.5">
      {workspaceCount > 1 && (
        <div className={FILTER_FIELD}>
          <span className={FILTER_HEADING} aria-hidden="true">
            {t("Arbeitsbereiche", "Workspaces")}
          </span>
          <Segmented
            name="my-tasks-everywhere"
            label={t("Arbeitsbereiche", "Workspaces")}
            value={everywhere ? "all" : "here"}
            options={[
              ["here", t("Dieser Arbeitsbereich", "This workspace"), t("Nur die Aufgaben dieses Arbeitsbereichs, die der anderen darunter", "Only this workspace's tasks, the others' below")],
              ["all", t("Alle Arbeitsbereiche", "All workspaces"), t("Die Aufgaben aller deiner Arbeitsbereiche in einer Liste", "The tasks of all your workspaces in one list")],
            ]}
            onPick={onScope}
            className="my-tasks-workspace-scope phone-sheet:w-full"
          />
        </div>
      )}
      <div className={FILTER_FIELD}>
        <span className={FILTER_HEADING} aria-hidden="true">
          {t("Quelle", "Source")}
        </span>
        <Segmented name="my-tasks-source" label={t("Quelle", "Source")} value={source} options={sourceOptions} onPick={(value) => onFilters({ source: value })} className="my-tasks-source phone-sheet:w-full" />
      </div>
      <div className={FILTER_FIELD}>
        <span className={FILTER_HEADING} aria-hidden="true">
          {t("Person", "Person")}
        </span>
        <Segmented name="my-tasks-person" label={t("Person", "Person")} value={person} options={personOptions} onPick={(value) => onFilters({ person: value })} className="my-tasks-person phone-sheet:w-full" />
      </div>
      <div className={FILTER_FIELD}>
        <span className={FILTER_HEADING} aria-hidden="true">
          {t("Fälligkeit", "Due")}
        </span>
        <Segmented
          name="my-tasks-range"
          label={t("Fälligkeit", "Due")}
          value={range}
          options={DUE_RANGES.map((option): [DueRange, string, string] => [option, rangeNames[option][0], rangeNames[option][1]])}
          onPick={(value) => onFilters({ range: value })}
          className="my-tasks-range flex-wrap w-auto max-w-full phone-sheet:w-full"
          describedBy="my-tasks-range-hint"
        />
        <small id="my-tasks-range-hint" className="my-tasks-range-hint text-sm text-muted-foreground">
          {rangeNames[range][1]}
        </small>
      </div>
      <div className="display-grid gap-2">
        <label className={`${DONE_LABEL} ${checkHeight}`}>
          <input type="checkbox" checked={done} onChange={(e) => onFilters({ done: e.target.checked })} />
          {t("Erledigte zeigen", "Show completed")}
        </label>
        <label
          className={`${DONE_LABEL} ${checkHeight}`}
          title={t(
            "Offene Aufgaben ohne @Person und ohne Datum aus Seiten, die du erstellt hast – auf allen Geräten",
            "Open tasks without an @person and without a date from pages you created – on all your devices",
          )}
        >
          <input type="checkbox" checked={unassigned} disabled={unassignedBusy} onChange={(e) => onUnassigned(e.target.checked)} />
          {t("Auch Aufgaben ohne Person aus meinen Seiten", "Also unassigned tasks from my pages")}
        </label>
      </div>
      {recordTools}
      {pageLink}
    </div>
  );
  const propertiesBody = properties && <TaskPropertiesPicker databases={properties.choices} busy={properties.busy} onChange={properties.onChange} />;
  return (
    <div className="mb-3" ref={filterRow}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {phone ? (
          <>
            <button
              type="button"
              className={`toolbar-chip my-tasks-more inline-flex items-center px-3 text-md tasks-touch:h-10 ${active.length ? " active" : ""}`}
              aria-haspopup="dialog"
              aria-expanded={filtersOpen}
              aria-label={filterName}
              onClick={() => setFiltersOpen(true)}
            >
              <FunnelSimple size={15} aria-hidden />
              <span className="toolbar-chip-text">{filterLabel}</span>
            </button>
            <Modal open={filtersOpen} sheet title={t("Filter", "Filters")} onClose={() => setFiltersOpen(false)}>
              {filterBody}
            </Modal>
          </>
        ) : (
          <ChipPopover
            icon={<FunnelSimple size={15} aria-hidden />}
            label={filterLabel}
            name={filterName}
            active={active.length > 0}
            panelLabel={t("Filter", "Filters")}
            className={`my-tasks-more ${MODE_CHIP} tasks-touch:[&>button]:h-10`}
            panelClassName={MODE_PANEL}
            open={filtersOpen}
            onOpenChange={setFiltersOpen}
          >
            {filterBody}
          </ChipPopover>
        )}
        {properties &&
          (phone ? (
            <>
              <button type="button" className="toolbar-chip my-tasks-props" aria-haspopup="dialog" aria-expanded={propsOpen} onClick={() => setPropsOpen(true)}>
                <SlidersHorizontal size={15} aria-hidden />
                <span className="toolbar-chip-text">{t("Eigenschaften", "Properties")}</span>
              </button>
              <Modal open={propsOpen} sheet title={t("Eigenschaften", "Properties")} onClose={() => setPropsOpen(false)}>
                {propertiesBody}
              </Modal>
            </>
          ) : (
            <ChipPopover
              icon={<SlidersHorizontal size={15} aria-hidden />}
              label={t("Eigenschaften", "Properties")}
              name={t("Eigenschaften der Einträge", "Properties of records")}
              active={properties.choices.some((d) => d.custom)}
              panelLabel={t("Eigenschaften der Einträge", "Properties of records")}
              className={`my-tasks-props ${MODE_CHIP}`}
              panelClassName={`w-[min(22.5rem,calc(100vw-1.5rem))] ${MODE_PANEL}`}
              open={propsOpen}
              onOpenChange={setPropsOpen}
            >
              {propertiesBody}
            </ChipPopover>
          ))}
        {search}
        <Segmented
          name="my-tasks-layout"
          label={t("Ansicht", "View")}
          value={layout}
          options={[
            ["list", t("Liste", "List"), t("Die Aufgaben untereinander, nach Fälligkeit gruppiert", "The tasks one below the other, grouped by due date")],
            ["board", t("Board", "Board"), t("Eine Spalte je Fälligkeit; zum Verschieben ziehen oder „Verschieben nach …“", "A column per due date; drag or use “Move to …” to move a task")],
          ]}
          onPick={onLayout}
          className="my-tasks-layout ml-auto bg-transparent p-0 phone-sheet:w-auto [&>label]:min-h-8 [&>label]:px-2.5 [&>label]:py-1 [&>label]:text-base [&>label]:font-normal [&>label[data-active=true]]:bg-surface [&>label[data-active=true]]:font-semibold [&>label[data-active=true]]:shadow-none hover-any:[&>label[data-active=false]:hover]:bg-hover hover-any:[&>label[data-active=false]:hover]:text-foreground tasks-touch:[&>label]:min-h-11"
        />
      </div>
      {active.length > 0 && (
        <div className="my-tasks-active-filters flex flex-wrap items-center gap-1.5 mt-2.5" role="group" aria-label={t("Gesetzte Filter", "Filters set")}>
          {active.map((key, index) => {
            const [text, remove] = chipOf[key]();
            return (
              <button
                key={key}
                type="button"
                className="toolbar-chip my-tasks-active-filter inline-flex items-center gap-1.5 max-w-65 [&>span]:overflow-hidden [&>span]:text-ellipsis [&>span]:whitespace-nowrap [&>svg]:flex-none [&>svg]:text-muted-foreground [&:hover>svg]:text-foreground tasks-touch:h-10"
                aria-label={t(`Filter entfernen: ${text}`, `Remove filter: ${text}`)}
                disabled={key === "unassigned" && unassignedBusy}
                onClick={() => {
                  remove();
                  refocus(index);
                }}
              >
                <span className="toolbar-chip-text">{text}</span>
                <X size={12} aria-hidden="true" />
              </button>
            );
          })}
          {active.length > 1 && (
            <button type="button" className="text-button text-sm-plus" onClick={resetFilters}>
              {t("Zurücksetzen", "Reset")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// #1029: the start page's widget has one filter chip next to its title: the
// due range on it, "+n" for the other filters set; the same choices as
// "Filter" of My tasks (source, person, due range, completed ones), kept in
// the widget's settings.
export function MyTasksWidgetFilter({
  phone,
  pageName,
  filters,
  onFilters,
  uid,
}: {
  phone: boolean;
  pageName: string;
  filters: MyTasksFilters;
  onFilters: (patch: Partial<MyTasksFilters>) => void;
  // Ids and radio groups of their own: a start page may hold two widgets.
  uid: (name: string) => string;
}) {
  const t = useT();
  const { source, person, range, done } = filters;
  const [open, setOpen] = useState(false);
  const { rangeNames, sourceOptions, personOptions } = filterTexts(t, pageName);
  const more = otherWidgetFilters(filters);
  const label = more ? `${rangeNames[range][0]} +${more}` : rangeNames[range][0];
  const name = t(`Filter: ${label}`, `Filters: ${label}`);
  const set = more > 0 || range !== MY_TASKS_DEFAULTS.range;
  const hint = uid("my-tasks-range-hint");
  const body = (
    <div className="display-grid gap-3.5">
      <div className={FILTER_FIELD}>
        <span className={FILTER_HEADING} aria-hidden="true">
          {t("Fälligkeit", "Due")}
        </span>
        <Segmented
          name={uid("my-tasks-range")}
          label={t("Fälligkeit", "Due")}
          value={range}
          options={DUE_RANGES.map((option): [DueRange, string, string] => [option, rangeNames[option][0], rangeNames[option][1]])}
          onPick={(value) => onFilters({ range: value })}
          className="my-tasks-range flex-wrap w-auto max-w-full phone-sheet:w-full"
          describedBy={hint}
        />
        <small id={hint} className="my-tasks-range-hint text-sm text-muted-foreground">
          {rangeNames[range][1]}
        </small>
      </div>
      <div className={FILTER_FIELD}>
        <span className={FILTER_HEADING} aria-hidden="true">
          {t("Quelle", "Source")}
        </span>
        <Segmented name={uid("my-tasks-source")} label={t("Quelle", "Source")} value={source} options={sourceOptions} onPick={(value) => onFilters({ source: value })} className="my-tasks-source phone-sheet:w-full" />
      </div>
      <div className={FILTER_FIELD}>
        <span className={FILTER_HEADING} aria-hidden="true">
          {t("Person", "Person")}
        </span>
        <Segmented name={uid("my-tasks-person")} label={t("Person", "Person")} value={person} options={personOptions} onPick={(value) => onFilters({ person: value })} className="my-tasks-person phone-sheet:w-full" />
      </div>
      <div className="display-grid gap-2">
        <label className={`${DONE_LABEL} ${phone ? "min-h-11" : "tasks-touch:min-h-10"}`}>
          <input type="checkbox" checked={done} onChange={(e) => onFilters({ done: e.target.checked })} />
          {t("Erledigte zeigen", "Show completed")}
        </label>
      </div>
    </div>
  );
  // The chip is small (26px) and its text is cut at 170px, beside the widget's title.
  const chipSize = "[&>button]:h-6.5 [&>button]:max-w-42 [&>button]:px-2 [&>button]:text-sm [&_.toolbar-chip-text]:overflow-hidden [&_.toolbar-chip-text]:text-ellipsis [&_.toolbar-chip-text]:whitespace-nowrap";
  return phone ? (
    <>
      <button
        type="button"
        className={`toolbar-chip my-tasks-more my-tasks-widget-filter h-6.5 max-w-42 px-2 text-sm [&_.toolbar-chip-text]:overflow-hidden [&_.toolbar-chip-text]:text-ellipsis [&_.toolbar-chip-text]:whitespace-nowrap${set ? " active" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={name}
        onClick={() => setOpen(true)}
      >
        <FunnelSimple size={14} aria-hidden />
        <span className="toolbar-chip-text">{label}</span>
      </button>
      <Modal open={open} sheet title={t("Filter", "Filters")} onClose={() => setOpen(false)}>
        {body}
      </Modal>
    </>
  ) : (
    <ChipPopover
      icon={<FunnelSimple size={14} aria-hidden />}
      label={label}
      name={name}
      active={set}
      panelLabel={t("Filter", "Filters")}
      className={`my-tasks-more my-tasks-widget-filter ${chipSize}`}
      panelClassName={MODE_PANEL}
      open={open}
      onOpenChange={setOpen}
    >
      {body}
    </ChipPopover>
  );
}
