"use client";
import { useLayoutSync, useSubscription } from "@/modules/ui/ui/effects";
import { reportDatabaseError } from "./database-action";
import { useThisRecord } from "./this-record-context";
import { resolveThisRecord } from "@/modules/database-model/this-record";
import { useCallback, useEffectEvent, useRef, useState, type ReactNode } from "react";
import {
  Columns,
  DotsSixVertical,
  Eye,
  EyeSlash,
  Funnel,
  Lightning,
  MagnifyingGlass,
  PencilSimple,
  Plus,
  Rows,
  SlidersHorizontal,
  SortAscending,
  Trash,
  X,
} from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { ChipPopover } from "@/modules/ui/ui/chip-popover";
import {
  FilterConditionFields,
  newFilterCondition,
  useTimeZones,
  withStartCondition,
} from "./database-filter-editor";
import { useFilterClock } from "./use-filter-clock";
import { FieldTypeIcon } from "./field-type-icon";
import { hasClockFormulas } from "@/modules/shared/formula";
import { queryRows } from "@/modules/database-model/database";
import {
  effectiveFilterGroup,
  filterCount,
  filterGroupSchema,
  hasRelativeFilters,
  MAX_FILTER_NODES,
  withoutUnfinished,
} from "@/modules/database-model/database-filters";
import { canGroupField } from "@/modules/database-model/database-groups";
import { filterSentence } from "@/modules/database-model/database-phone";
import {
  filterChipLabel,
  groupChipLabel,
  propertiesChipLabel,
  hasNestedFilterGroups,
  sortChipLabel,
  canHideField,
  viewHiddenFields,
} from "@/modules/databases/view-toolbar";
import type { Field, Filter, FilterGroup, Row, User, View } from "@/modules/shared/types";
import { hasSortByChoice, sortByOf } from "@/modules/database-model/sort-by";

type GroupSettings = NonNullable<View["groupSettings"]>;

// The icons of a database view's toolbar, in Notion's order: filter, sort,
// automations, search and the view settings (modules/screens/ui/view-settings-panel.tsx,
// which also holds grouping and the visible properties). Filter and sort open
// a small panel below their icon and apply changes at once; the other icons
// open the search field, the automations and the settings panel.
export function DatabaseToolbarChips<Result, FilterResult>({
  view,
  fields,
  rows,
  related,
  relatedSchemas,
  members,
  editable,
  updateView,
  saveFilters,
  onAdvancedFilters,
  onConfigure,
  configureOpen = false,
  onAutomations,
  filterRow = false,
  onFilterRow,
  phone = false,
  groupSettings,
  groupOpen,
  onGroupOpenChange,
  query,
  onQuery,
  searchIn = "",
  onSearchIn,
  searchFocus = 0,
  groupExtras,
  filterOpen,
  onFilterOpenChange,
  filterSeed,
  me,
}: {
  view: View;
  fields: Field[];
  rows: Row[];
  related: Record<string, Row[]>;
  relatedSchemas?: Record<string, Field[]>;
  members: Pick<User, "id" | "name">[];
  editable: boolean;
  updateView: (patch: Partial<View>) => Promise<Result>;
  saveFilters: (group: FilterGroup) => Promise<FilterResult>;
  onAdvancedFilters: () => void;
  // The view settings panel.
  onConfigure: () => void;
  configureOpen?: boolean;
  // The automations dialog (a database's editors only).
  onAutomations?: () => void;
  // The filter row under the tabs (FilterChipRow): shown, and the icon that
  // shows it. Without it (phones) the icon opens the filter panel.
  filterRow?: boolean;
  onFilterRow?: () => void;
  // Phones have no panel (the settings are a dialog): grouping and the
  // visible properties keep their chips there.
  phone?: boolean;
  groupSettings: GroupSettings;
  // The Group chip opened from elsewhere (a board's hint, #933).
  groupOpen?: boolean;
  onGroupOpenChange?: (open: boolean) => void;
  query: string;
  onQuery: (query: string) => void;
  // The one column searched (#1171, "" all of them) and its choice.
  searchIn?: string;
  onSearchIn?: (fieldId: string) => void;
  // Raised to open and focus the search field (⌘F / Ctrl+F, #1171).
  searchFocus?: number;
  // A board's group list, hide and colour switches (below the group options).
  groupExtras?: ReactNode;
  // The Filter chip opened from a column's menu, with a condition on that
  // property added when the filter has none for it.
  filterOpen?: boolean;
  onFilterOpenChange?: (open: boolean) => void;
  filterSeed?: string;
  // The reader: "Ich" in person filters (modules/database-model/me-filter.ts).
  me?: string;
}) {
  const t = useT();
  const filter = filterChipLabel(view, t),
    sort = sortChipLabel(view, fields, t),
    group = groupChipLabel(view, fields, t),
    properties = propertiesChipLabel(view, fields, t);
  const groupable = ["table", "list", "board", "gallery"].includes(view.type);
  const propertiesShown = ["table", "board", "gallery", "list", "calendar", "timeline"].includes(view.type);
  // A study view orders its cards by the schedule and studies its filtered
  // rows whatever is searched: sorting and searching do nothing there.
  const study = view.type === "study";
  const name = (base: string, chip: { label: string; active: boolean }) =>
    chip.active ? `${base} · ${chip.label}` : base;
  return (
    <>
      {onFilterRow && !phone ? (
        <button
          type="button"
          className={`toolbar-chip toolbar-chip-icon tip${filter.active ? " active" : ""}${filterRow ? " open" : ""}`}
          data-tip={name(t("Filtern", "Filter"), filter)}
          aria-label={name(t("Filtern", "Filter"), filter)}
          aria-pressed={filterRow}
          onClick={onFilterRow}
        >
          <Funnel size={15} />
        </button>
      ) : (
      <ChipPopover
        tooltip
        icon={<Funnel size={15} />}
        label={filter.label}
        name={name(t("Filtern", "Filter"), filter)}
        active={filter.active}
        panelLabel={t("Filter", "Filters")}
        panelClassName="chip-popover-filter"
        open={filterOpen}
        onOpenChange={onFilterOpenChange}
      >
        {(close) => (
          <FilterChipBody
            key={view.id}
            view={view}
            fields={fields}
            rows={rows}
            related={related}
            relatedSchemas={relatedSchemas}
            members={members}
            me={me}
            editable={editable}
            save={saveFilters}
            seed={filterSeed}
            onAdvanced={() => {
              close();
              onAdvancedFilters();
            }}
          />
        )}
      </ChipPopover>
      )}
      {!study && (
        <ChipPopover
          tooltip
          icon={<SortAscending size={15} />}
          label={sort.label}
          name={name(t("Sortieren", "Sort"), sort)}
          active={sort.active}
          panelLabel={t("Sortierung", "Sorting")}
          panelClassName="chip-popover-sort"
        >
          <SortChipBody view={view} fields={fields} editable={editable} updateView={updateView} />
        </ChipPopover>
      )}
      {phone && groupable && (
        <ChipPopover
          icon={<Rows size={15} />}
          label={group.label}
          name={name(t("Gruppieren", "Group||action"), group)}
          active={group.active}
          panelLabel={t("Gruppierung", "Grouping")}
          panelClassName="group-chip-popover"
          open={groupOpen}
          onOpenChange={onGroupOpenChange}
        >
          {(close) => (
            <GroupChipBody
              view={view}
              fields={fields}
              editable={editable}
              groupSettings={groupSettings}
              updateView={updateView}
              extras={groupExtras}
              onConfigure={() => {
                close();
                onConfigure();
              }}
            />
          )}
        </ChipPopover>
      )}
      {phone && propertiesShown && (
        <ChipPopover icon={<Columns size={15} />} label={properties.label} name={name(t("Eigenschaften", "Properties"), properties)} active={properties.active} panelLabel={t("Sichtbare Eigenschaften", "Visible properties")}>
          <PropertyVisibilityBody view={view} fields={fields} editable={editable} updateView={updateView} />
        </ChipPopover>
      )}
      {onAutomations && (
        <button
          type="button"
          className="toolbar-chip toolbar-chip-icon tip"
          data-tip={t("Automationen", "Automations")}
          aria-label={t("Automationen", "Automations")}
          onClick={onAutomations}
        >
          <Lightning size={16} />
        </button>
      )}
      {!study && <SearchChip query={query} onQuery={onQuery} fields={fields} searchIn={searchIn} onSearchIn={onSearchIn} focusRequest={searchFocus} />}
      <button
        type="button"
        className={`toolbar-chip toolbar-chip-icon tip${configureOpen ? " open" : ""}`}
        data-tip={t("Ansichtseinstellungen", "View settings")}
        aria-label={t("Ansichtseinstellungen", "View settings")}
        aria-expanded={configureOpen}
        aria-haspopup="dialog"
        onClick={onConfigure}
      >
        <SlidersHorizontal size={16} />
      </button>
    </>
  );
}

// The filters with an empty condition on the property a "Filter" named.
function seededFilters(base: FilterGroup, seed: string | undefined, fields: Field[], editable: boolean): FilterGroup {
  const field = seed ? fields.find((f) => f.id === seed) : undefined;
  if (!editable || !field || hasNestedFilterGroups(base) || base.rules.some((rule) => rule.kind === "condition" && rule.field === field.id)) return base;
  return withStartCondition(base, fields, field.id);
}

// The filter conditions of a view as the person edits them: changes show at
// once and are saved 400 ms after the last one (and when the panel or row goes
// away). A change that arrives from elsewhere replaces the draft unless
// something is waiting to be saved. A column menu's "Filter" (`seed`) starts
// with a condition on that property, saved once it is edited (#1793).
function useFilterDraft<Result>(view: View, save: (group: FilterGroup) => Promise<Result>, seeding: { seed?: string; fields: Field[]; editable: boolean }) {
  const { seed, fields, editable } = seeding;
  const remote = JSON.stringify(effectiveFilterGroup(view));
  const [initial] = useState(() => {
    const base: FilterGroup = JSON.parse(remote);
    const draft = seededFilters(base, seed, fields, editable);
    return { draft, seeded: draft !== base };
  });
  const [draft, setDraft] = useState<FilterGroup>(initial.draft);
  // The seeded condition is a change of ours, saved once it is edited.
  const dirty = useRef(initial.seeded),
    edited = useRef(false),
    latest = useRef(draft),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null),
    saveRef = useRef(save),
    lastRemote = useRef(remote),
    mayChange = useRef(editable),
    closed = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The filters as the panel opened (without a seeded condition).
  const [opened] = useState<FilterGroup>(() => JSON.parse(remote));
  // Keep the committed save handler for the debounce and unmount cleanup.
  useLayoutSync(() => {
    saveRef.current = save;
    mayChange.current = editable;
    if (remote === lastRemote.current) return;
    lastRemote.current = remote;
    if (!dirty.current || !edited.current) {
      // An untouched seeded condition stays at the end of the new filters.
      const stored: FilterGroup = JSON.parse(remote);
      const next = dirty.current ? seededFilters(stored, seed, fields, editable) : stored;
      dirty.current = next !== stored;
      latest.current = next;
      setDraft(next);
    }
  }, [remote, save, editable, seed, fields]);
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current || !edited.current) return;
    const next = latest.current;
    if (!filterGroupSchema.safeParse(next).success) return;
    dirty.current = false;
    saveRef.current(next).catch(reportDatabaseError);
  }, []);
  // Closing the panel saves what is still pending, without the conditions
  // that never got a value.
  useSubscription(() => {
    if (closed.current) clearTimeout(closed.current);
    return () => {
      // A tick later: React's strict mode unmounts and mounts once at first.
      closed.current = setTimeout(() => {
        const kept = withoutUnfinished(latest.current, opened);
        if (mayChange.current && JSON.stringify(kept) !== JSON.stringify(latest.current)) {
          latest.current = kept;
          dirty.current = true;
        }
        flush();
      });
    };
  }, [flush, opened]);
  const change = (next: FilterGroup) => {
    latest.current = next;
    dirty.current = edited.current = true;
    setDraft(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 400);
  };
  const seededIndex = seed ? initial.draft.rules.findIndex((rule) => rule.kind === "condition" && rule.field === seed) : -1;
  return { draft, change, seededIndex };
}

// Filters: one flat list of conditions, saved shortly after each change.
// Nested groups (AND inside OR) belong to the full editor.
export function FilterChipBody<Result>({
  view,
  fields,
  rows,
  related,
  relatedSchemas,
  members,
  editable,
  save,
  onAdvanced,
  phone,
  me,
  seed,
}: {
  view: View;
  fields: Field[];
  rows: Row[];
  related: Record<string, Row[]>;
  relatedSchemas?: Record<string, Field[]>;
  members: Pick<User, "id" | "name">[];
  editable: boolean;
  save: (group: FilterGroup) => Promise<Result>;
  // The property of a column menu's "Filter": a condition on it is added
  // when the panel opens and the filter has none for it yet.
  seed?: string;
  onAdvanced: () => void;
  // The bottom sheet on phones (#992): each condition as a card headed by
  // its sentence, "Zurücksetzen" and "Fertig" at the sheet's foot.
  phone?: { onDone: () => void };
  me?: string;
}) {
  const t = useT();
  const { draft, change, seededIndex } = useFilterDraft(view, save, { seed, fields, editable });
  const zones = useTimeZones();
  const filterNow = useFilterClock(
    hasRelativeFilters(draft) || hasClockFormulas(fields, relatedSchemas),
  );
  // "Relation = this record" counts for the record the view sits in (#649).
  const thisRecord = useThisRecord();
  const preview = queryRows(
    rows,
    fields,
    resolveThisRecord({ ...view, filters: [], filterGroup: draft }, fields, thisRecord),
    "",
    related,
    relatedSchemas,
    new Date(filterNow),
    { me },
  ).length;
  const conditions = draft.rules.filter(
    (rule): rule is Filter & { kind: "condition" } => rule.kind === "condition",
  );
  const valid = filterGroupSchema.safeParse(draft).success;
  const clear = () => change({ kind: "group", join: "and", rules: [] });
  const status = t(`${preview} von ${rows.length} Einträgen`, `${preview} of ${rows.length} records`);
  const footer = phone && (
    <div className="phone-sheet-footer position-sticky z-4 flex items-center justify-end gap-fixed-8 [border-top:theme(--spacing-fixed-1)_solid_var(--border)] [background:var(--modal-bg,_var(--bg))]">
      <span className="phone-sheet-footer-text mr-auto text-muted-foreground [font-size:var(--text-md)] [font-variant-numeric:tabular-nums]" role="status">
        {status}
      </span>
      {editable && draft.rules.length > 0 && (
        <button type="button" className="button" onClick={clear}>
          {t("Zurücksetzen", "Reset")}
        </button>
      )}
      <button type="button" className="button primary" onClick={phone.onDone}>
        {t("Fertig", "Done")}
      </button>
    </div>
  );
  if (hasNestedFilterGroups(draft) && phone)
    return (
      <>
        <div className="chip-panel">
          <p className="muted">
            {t(`${filterCount(draft)} Bedingungen in verschachtelten Gruppen – diese Ansicht wird im erweiterten Editor gefiltert.`, `${filterCount(draft)} conditions in nested groups – this view is filtered in the advanced editor.`)}
          </p>
          <button type="button" className="button" onClick={onAdvanced}>
            {t("Erweitert …", "Advanced …")}
          </button>
        </div>
        {footer}
      </>
    );
  if (hasNestedFilterGroups(draft))
    return (
      <div className="chip-panel">
        <p className="muted">
          {t(`${filterCount(draft)} Bedingungen in verschachtelten Gruppen – diese Ansicht wird im erweiterten Editor gefiltert.`, `${filterCount(draft)} conditions in nested groups – this view is filtered in the advanced editor.`)}
        </p>
        <div className="chip-panel-actions items-center">
          <button type="button" className="button compact" onClick={onAdvanced}>
            {t("Erweitert …", "Advanced …")}
          </button>
          {editable && (
            <button
              type="button"
              className="text-button danger"
              onClick={() => change({ kind: "group", join: "and", rules: [] })}
            >
              {t("Alle Filter entfernen", "Remove all filters")}
            </button>
          )}
        </div>
      </div>
    );
  return (
    <fieldset className="chip-panel" disabled={!editable}>
      {conditions.length > 1 && (
        <Select
          className="chip-join"
          aria-label={t("Verknüpfung", "Link")}
          value={draft.join}
          onChange={(e) => {
            const join = e.target.value;
            if (join === "and" || join === "or") change({ ...draft, join });
          }}
        >
          <option value="and">{t("Alle Bedingungen treffen zu (UND)", "All conditions apply (AND)")}</option>
          <option value="or">{t("Mindestens eine trifft zu (ODER)", "At least one applies (OR)")}</option>
        </Select>
      )}
      {conditions.length === 0 && (
        <p className="muted">{t("Noch keine Filter – alle Einträge werden gezeigt.", "No filters yet – all records are shown.")}</p>
      )}
      {conditions.map((node, index) => {
        const label = t(`Bedingung ${index + 1}`, `Condition ${index + 1}`);
        const removeButton = (
          <button
            type="button"
            className="icon-button"
            aria-label={t(`${label} entfernen`, `Remove ${label}`)}
            onClick={() => change({ ...draft, rules: draft.rules.filter((_, i) => i !== index) })}
          >
            <Trash size={phone ? 18 : 16} />
          </button>
        );
        if (phone)
          return (
            <div key={index} role="group" aria-label={label} className="phone-condition flex flex-col [background:var(--bg)] overflow-hidden">
              <div className="phone-condition-head flex items-center gap-fixed-8 min-h-fixed-48 p-[theme(--spacing-fixed-2)_theme(--spacing-fixed-4)_theme(--spacing-fixed-2)_theme(--spacing-fixed-14)] [border-bottom:theme(--spacing-fixed-1)_solid_color-mix(in_srgb,_var(--border)_80%,_transparent)]">
                <strong>{filterSentence({ index, field: node.field, condition: node }, fields, t, members)}</strong>
                {removeButton}
              </div>
              <div className="chip-condition">
                <FilterConditionFields
                  compact
                  node={node}
                  fields={fields}
                  related={related}
                  members={members}
                  zones={zones}
                  filterNow={filterNow}
                  patch={(values) =>
                    change({
                      ...draft,
                      rules: draft.rules.map((rule, i) => (i === index ? { ...rule, ...values } : rule)),
                    })
                  }
                  remove={null}
                />
              </div>
            </div>
          );
        return (
          <div key={index} role="group" aria-label={label} className="chip-condition" data-focus-value={index === seededIndex ? "" : undefined}>
            <FilterConditionFields
              compact
              node={node}
              fields={fields}
              related={related}
              members={members}
              zones={zones}
              filterNow={filterNow}
              patch={(values) =>
                change({
                  ...draft,
                  rules: draft.rules.map((rule, i) => (i === index ? { ...rule, ...values } : rule)),
                })
              }
              remove={
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t(`${label} entfernen`, `Remove ${label}`)}
                  onClick={() => change({ ...draft, rules: draft.rules.filter((_, i) => i !== index) })}
                >
                  <Trash size={16} />
                </button>
              }
            />
          </div>
        );
      })}
      {!valid && (
        <p role="alert" className="chip-panel-alert m-[0] [font-size:var(--text-sm)] text-danger">
          {t("Bitte einen gültigen Zeitraum, eine Zeitzone und 1 bis 36.600 ganze Tage angeben.", "Please enter a valid period, a time zone and 1 to 36,600 whole days.")}
        </p>
      )}
      {phone && (
        <>
          <button
            type="button"
            className="phone-add-condition flex items-center justify-center gap-fixed-8 min-h-fixed-48"
            disabled={!editable || draft.rules.length + 1 >= MAX_FILTER_NODES}
            onClick={() => change({ ...draft, rules: [...draft.rules, newFilterCondition(fields)] })}
          >
            <Plus size={16} />
            {t("Bedingung hinzufügen", "Add condition")}
          </button>
          <button type="button" className="text-button phone-filter-advanced" onClick={onAdvanced}>
            {t("Erweiterter Filter mit Gruppen …", "Advanced filter with groups …")}
          </button>
          {footer}
        </>
      )}
      {!phone && (<>
      <div className="chip-panel-actions items-center">
        <button
          type="button"
          className="button compact"
          disabled={!editable || draft.rules.length + 1 >= MAX_FILTER_NODES}
          onClick={() => change({ ...draft, rules: [...draft.rules, newFilterCondition(fields)] })}
        >
          <Plus size={14} />
          {t("Bedingung hinzufügen", "Add condition")}
        </button>
        <button type="button" className="text-button" onClick={onAdvanced}>
          {t("Erweitert …", "Advanced …")}
        </button>
        {editable && conditions.length > 0 && (
          <button
            type="button"
            className="text-button danger"
            onClick={() => change({ kind: "group", join: "and", rules: [] })}
          >
            {t("Alle entfernen", "Remove all")}
          </button>
        )}
      </div>
      <p className="chip-panel-status muted" role="status">
        {status}
      </p>
      </>)}
    </fieldset>
  );
}

// The filters of a view as a row under the tabs (the toolbar's filter icon
// shows it): one chip per condition, which opens that condition in a small
// panel, and a "+ Filter" chip that picks the property of the next one.
// Conditions in nested groups (only the advanced editor makes them) show as
// one chip with the whole filter panel.
export function FilterChipRow<Result>({
  view,
  fields,
  related,
  relatedSchemas,
  rows,
  members,
  editable,
  save,
  onAdvanced,
  pickerOpen,
  onPickerOpenChange,
  me,
  seed,
  onSeedUsed,
}: {
  view: View;
  fields: Field[];
  related: Record<string, Row[]>;
  relatedSchemas?: Record<string, Field[]>;
  rows: Row[];
  members: Pick<User, "id" | "name">[];
  editable: boolean;
  save: (group: FilterGroup) => Promise<Result>;
  onAdvanced: () => void;
  // The "+ Filter" panel, opened from the toolbar's icon.
  pickerOpen: boolean;
  onPickerOpenChange: (open: boolean) => void;
  me?: string;
  // A column menu's "Filter": the row shows a condition on that property
  // with its panel open. `onSeedUsed`: the row that used it went away.
  seed?: string;
  onSeedUsed?: () => void;
}) {
  const t = useT();
  const { draft, change, seededIndex } = useFilterDraft(view, save, { seed, fields, editable });
  // The condition whose panel is open (its place in the list).
  const [openRule, setOpenRule] = useState<number | null>(seededIndex >= 0 ? seededIndex : null);
  // The seed is spent once the row goes (another view, the row hidden):
  // the next row starts without it.
  const spendSeed = useCallback(() => () => onSeedUsed?.(), [onSeedUsed]);
  const zones = useTimeZones();
  const filterNow = useFilterClock(hasRelativeFilters(draft) || hasClockFormulas(fields, relatedSchemas));
  const nested = hasNestedFilterGroups(draft);
  const conditions = draft.rules.filter((rule): rule is Filter & { kind: "condition" } => rule.kind === "condition");
  const clear = () => change({ kind: "group", join: "and", rules: [] });
  return (
    <div ref={spendSeed} className="filter-row" role="group" aria-label={t("Aktive Filter", "Active filters")}>
      {nested ? (
        <ChipPopover
          icon={<Funnel size={14} />}
          label={t(`${filterCount(draft)} Bedingungen`, `${filterCount(draft)} conditions`)}
          active
          open={pickerOpen}
          onOpenChange={onPickerOpenChange}
          panelLabel={t("Filter", "Filters")}
          panelClassName="chip-popover-filter"
        >
          {(close) => (
            <FilterChipBody
              view={view}
              fields={fields}
              rows={rows}
              related={related}
              relatedSchemas={relatedSchemas}
              members={members}
              me={me}
              editable={editable}
              save={save}
              onAdvanced={() => {
                close();
                onAdvanced();
              }}
            />
          )}
        </ChipPopover>
      ) : (
        draft.rules.map((node, index) => {
          if (node.kind !== "condition") return null;
          const field = fields.find((f) => f.id === node.field);
          const sentence = filterSentence({ index, field: node.field, condition: node }, fields, t, members);
          return (
            <ChipPopover
              key={index}
              icon={field ? <FieldTypeIcon field={field} /> : <Funnel size={14} />}
              label={sentence}
              active
              panelLabel={t(`Filter: ${sentence}`, `Filter: ${sentence}`)}
              panelClassName="chip-popover-filter filter-row-panel"
              open={openRule === index}
              onOpenChange={(open) => setOpenRule((current) => (open ? index : current === index ? null : current))}
            >
              {(close) => (
                <fieldset className="chip-panel" disabled={!editable}>
                  {conditions.length > 1 && (
                    <Select
                      className="chip-join"
                      aria-label={t("Verknüpfung", "Link")}
                      value={draft.join}
                      onChange={(e) => {
                        const join = e.target.value;
                        if (join === "and" || join === "or") change({ ...draft, join });
                      }}
                    >
                      <option value="and">{t("Alle Bedingungen treffen zu (UND)", "All conditions apply (AND)")}</option>
                      <option value="or">{t("Mindestens eine trifft zu (ODER)", "At least one applies (OR)")}</option>
                    </Select>
                  )}
                  {/* No button to remove it here: its last control is the value. */}
                  <div className="chip-condition" data-focus-value={index === seededIndex ? "last" : undefined}>
                    <FilterConditionFields
                      compact
                      node={node}
                      fields={fields}
                      related={related}
                      members={members}
                      zones={zones}
                      filterNow={filterNow}
                      patch={(values) =>
                        change({ ...draft, rules: draft.rules.map((rule, i) => (i === index ? { ...rule, ...values } : rule)) })
                      }
                      remove={null}
                    />
                  </div>
                  {!filterGroupSchema.safeParse(draft).success && (
                    <p role="alert" className="chip-panel-alert m-[0] [font-size:var(--text-sm)] text-danger">
                      {t("Bitte einen gültigen Zeitraum, eine Zeitzone und 1 bis 36.600 ganze Tage angeben.", "Please enter a valid period, a time zone and 1 to 36,600 whole days.")}
                    </p>
                  )}
                  <div className="chip-panel-actions items-center">
                    <button
                      type="button"
                      className="text-button danger"
                      onClick={() => {
                        close();
                        change({ ...draft, rules: draft.rules.filter((_, i) => i !== index) });
                      }}
                    >
                      <Trash size={14} /> {t("Filter löschen", "Delete filter")}
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        close();
                        onAdvanced();
                      }}
                    >
                      {t("Erweitert …", "Advanced …")}
                    </button>
                  </div>
                </fieldset>
              )}
            </ChipPopover>
          );
        })
      )}
      {editable && !nested && draft.rules.length + 1 < MAX_FILTER_NODES && fields.length > 0 && (
        <ChipPopover
          icon={<Plus size={14} />}
          label={t("Filter", "Filter")}
          name={t("Filter hinzufügen", "Add filter")}
          panelLabel={t("Filter hinzufügen", "Add filter")}
          panelClassName="chip-popover-sort"
          open={pickerOpen}
          onOpenChange={onPickerOpenChange}
        >
          {(close) => (
            <>
              <PropertyPicker
                fields={fields}
                label={t("Filtern nach …", "Filter by …")}
                onPick={(id) => {
                  const field = fields.find((f) => f.id === id);
                  if (!field) return;
                  close();
                  change({ ...draft, rules: [...draft.rules, newFilterCondition([field])] });
                  setOpenRule(draft.rules.length);
                }}
              />
              <div className="chip-panel-actions items-center">
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    close();
                    onAdvanced();
                  }}
                >
                  {t("Erweitert …", "Advanced …")}
                </button>
              </div>
            </>
          )}
        </ChipPopover>
      )}
      {editable && draft.rules.length > 0 && (
        <button type="button" className="text-button danger filter-row-clear" onClick={clear}>
          {t("Alle entfernen", "Remove all")}
        </button>
      )}
    </div>
  );
}

// A search field above a list of properties (type icon and name): the one
// picked is handed to `onPick` (the sort and the filter row).
function PropertyPicker({
  fields,
  label,
  onPick,
}: {
  fields: Field[];
  label: string;
  onPick: (fieldId: string) => void;
}) {
  const t = useT();
  const [text, setText] = useState("");
  const needle = text.trim().toLocaleLowerCase();
  const list = needle ? fields.filter((f) => f.name.toLocaleLowerCase().includes(needle)) : fields;
  return (
    <div className="property-picker">
      <input
        autoFocus
        type="search"
        className="property-picker-search"
        aria-label={label}
        placeholder={label}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && list[0]) {
            e.preventDefault();
            onPick(list[0].id);
          }
        }}
      />
      <div className="property-picker-list" role="group" aria-label={t("Eigenschaften", "Properties")}>
        {list.map((f) => (
          <button type="button" className="property-picker-item" key={f.id} onClick={() => onPick(f.id)}>
            <FieldTypeIcon field={f} />
            <span>{f.name}</span>
          </button>
        ))}
        {list.length === 0 && <p className="muted">{t("Keine passende Eigenschaft.", "No matching property.")}</p>}
      </div>
    </div>
  );
}

// A "Sort by …" field above the list of properties: the one picked is
// added as a rule (ascending; the direction is set on its row).
function SortPicker<Result>({
  view,
  fields,
  updateView,
  onPicked,
}: {
  view: View;
  fields: Field[];
  updateView: (patch: Partial<View>) => Promise<Result>;
  onPicked: () => void;
}) {
  const t = useT();
  const free = fields.filter((f) => !view.sorts.some((s) => s.field === f.id));
  return (
    <PropertyPicker
      fields={free}
      label={t("Sortieren nach …", "Sort by …")}
      onPick={(field) => {
        onPicked();
        updateView({ sorts: [...view.sorts, { field, direction: "asc" }] }).catch(reportDatabaseError);
      }}
    />
  );
}

// Sorting: a property to start with (or "+ Add sort" for the next one), then
// one row per rule with its direction, in order.
export function SortChipBody<Result>({
  view,
  fields,
  editable,
  updateView,
}: {
  view: View;
  fields: Field[];
  editable: boolean;
  updateView: (patch: Partial<View>) => Promise<Result>;
}) {
  const t = useT();
  const [adding, setAdding] = useState(false);
  const free = fields.some((f) => !view.sorts.some((s) => s.field === f.id));
  const picking = editable && free && view.sorts.length < 20 && (view.sorts.length === 0 || adding);
  return (
    <fieldset className="chip-panel" disabled={!editable}>
      {view.sorts.map((s, i) => (
        <div
          className={`chip-condition${hasSortByChoice(fields.find((f) => f.id === s.field)) ? " sort-by-choice" : ""}`}
          role="group"
          aria-label={t(`Sortierung ${i + 1}`, `Sorting ${i + 1}`)}
          key={i}
        >
          <Select
            value={s.field}
            aria-label={t("Sortier-Eigenschaft", "Sort property")}
            onChange={(e) =>
              updateView({
                // Another property starts with the options' order (#1105).
                sorts: view.sorts.map((x, j) => (j === i ? { field: e.target.value, direction: x.direction } : x)),
              })
            }
          >
            {!fields.some((f) => f.id === s.field) && (
              <option value={s.field}>{t("Gelöschte Eigenschaft", "Deleted property")}</option>
            )}
            {fields.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
          <Select
            value={s.direction}
            aria-label={t("Sortierrichtung", "Sort direction")}
            onChange={(e) => {
              const direction = e.target.value;
              if (direction !== "asc" && direction !== "desc") return;
              return updateView({ sorts: view.sorts.map((x, j) => j === i ? { ...x, direction } : x) });
            }}
          >
            <option value="asc">{t("Aufsteigend", "Ascending")}</option>
            <option value="desc">{t("Absteigend", "Descending")}</option>
          </Select>
          {hasSortByChoice(fields.find((f) => f.id === s.field)) && (
            // Select and multi-select (#1105): the options' order, as the
            // board's columns, or alphabetical by name.
            <Select
              value={sortByOf(s)}
              aria-label={t("Sortieren nach", "Sort by")}
              onChange={(e) =>
                updateView({
                  sorts: view.sorts.map((x, j) => (j === i ? { ...x, by: e.target.value === "name" ? "name" : "options" } : x)),
                })
              }
            >
              <option value="options">{t("Reihenfolge der Optionen", "Order of options")}</option>
              <option value="name">{t("Alphabetisch", "Alphabetical")}</option>
            </Select>
          )}
          <button
            type="button"
            className="icon-button"
            aria-label={t("Sortierung entfernen", "Remove sorting")}
            onClick={() => updateView({ sorts: view.sorts.filter((_, j) => i !== j) })}
          >
            <Trash size={16} />
          </button>
        </div>
      ))}
      {picking && <SortPicker view={view} fields={fields} updateView={updateView} onPicked={() => setAdding(false)} />}
      {!picking && view.sorts.length > 0 && (
        <div className="chip-panel-actions items-center">
          <button
            type="button"
            className="button compact"
            disabled={!free || view.sorts.length >= 20}
            onClick={() => setAdding(true)}
          >
            <Plus size={14} />
            {t("Sortierung hinzufügen", "Add sort")}
          </button>
          <button type="button" className="text-button danger" onClick={() => updateView({ sorts: [] })}>
            {t("Alle entfernen", "Remove all")}
          </button>
        </div>
      )}
    </fieldset>
  );
}

// Grouping: the property, sub-groups, empty groups and their order. Deeper
// levels live in the view settings.
export function GroupChipBody<Result>({
  view,
  fields,
  editable,
  groupSettings,
  updateView,
  onConfigure,
  extras,
}: {
  view: View;
  fields: Field[];
  editable: boolean;
  groupSettings: GroupSettings;
  updateView: (patch: Partial<View>) => Promise<Result>;
  onConfigure: () => void;
  extras?: ReactNode;
}) {
  const t = useT();
  const groupField = fields.find((f) => f.id === view.groupBy);
  const subField = fields.find((f) => f.id === view.subGroupBy);
  const pick = (value: string) =>
    updateView({
      groupBy: value,
      ...((view.subGroupBy === value || !value) && { subGroupBy: undefined, groupLevels: undefined }),
      // A grouped table is no tree any more.
      ...(!!value && view.tree && { tree: undefined }),
      groupSettings: { ...groupSettings, collapsed: [], order: [], hidden: [] },
    });
  return (
    <fieldset className="chip-panel chip-options group-chip-panel" disabled={!editable}>
      {/* The properties to group by as a list of choices (design review):
          one tap groups; the further options follow below once grouped. */}
      <legend className="sr-only">{t("Gruppieren nach", "Group by")}</legend>
      <p className="chip-options-heading" aria-hidden="true">
        {t("Gruppieren nach", "Group by")}
      </p>
      {[{ id: "", name: view.type === "board" ? t("Automatisch", "Automatic") : t("Keine Gruppierung", "No grouping") }, ...fields.filter(canGroupField)].map((f) => (
        <label key={f.id || "none"} data-active={(view.groupBy || "") === f.id}>
          <input
            type="radio"
            name={`group-by-${view.id}`}
            checked={(view.groupBy || "") === f.id}
            onChange={() => pick(f.id)}
          />
          <span>{f.name}</span>
        </label>
      ))}
      {groupField && (
        <div className="chip-panel group-chip-more">
          <div className="chip-options-separator h-fixed-1 m-[theme(--spacing-fixed-6)_theme(--spacing-fixed-2)] [background:var(--border)]" role="presentation" />
          {/* A gallery's sections have no second level. */}
          {view.type !== "gallery" && <label>
            {view.type === "board" ? t("Swimlanes nach", "Swimlanes by") : t("Untergruppen nach", "Sub-groups by")}
            <Select
              aria-label={view.type === "board" ? t("Swimlanes nach", "Swimlanes by") : t("Untergruppen nach", "Sub-groups by")}
              value={subField?.id || ""}
              onChange={(e) =>
                updateView({
                  subGroupBy: e.target.value || undefined,
                  ...((!e.target.value || view.groupLevels?.includes(e.target.value)) &&
                      { groupLevels: undefined }),
                  groupSettings: {
                    ...groupSettings,
                    // Subgroup collapse keys are only meaningful per field.
                    collapsed: groupSettings.collapsed.filter((key) => !key.startsWith('["sub"')),
                  },
                })
              }
            >
              <option value="">
                {view.type === "board" ? t("Keine Swimlanes", "No swimlanes") : t("Keine Untergruppen", "No sub-groups")}
              </option>
              {fields
                .filter((f) => canGroupField(f) && f.id !== groupField.id)
                .map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
            </Select>
          </label>}
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={groupSettings.hideEmpty}
              onChange={(e) => updateView({ groupSettings: { ...groupSettings, hideEmpty: e.target.checked } })}
            />
            {t("Leere Gruppen ausblenden", "Hide empty groups")}
          </label>
          <label>
            {t("Gruppen sortieren", "Sort groups")}
            <Select
              aria-label={t("Gruppen sortieren", "Sort groups")}
              value={groupSettings.sort}
              onChange={(e) => {
                const sort = e.target.value;
                if (sort !== "manual" && sort !== "asc" && sort !== "desc") return;
                return updateView({ groupSettings: { ...groupSettings, sort } });
              }}
            >
              <option value="manual">
                {groupSettings.order?.length ? t("Eigene Reihenfolge", "Custom order") : t("Eigenschaftsreihenfolge", "Property order")}
              </option>
              <option value="asc">{t("Bezeichnung aufsteigend", "Label ascending")}</option>
              <option value="desc">{t("Bezeichnung absteigend", "Label descending")}</option>
            </Select>
          </label>
          {extras}
          <div className="chip-panel-actions items-center">
            {!!groupSettings.order?.length && (
              <button
                type="button"
                className="text-button"
                onClick={() => updateView({ groupSettings: { ...groupSettings, order: [] } })}
              >
                {t("Gruppenreihenfolge zurücksetzen", "Reset group order")}
              </button>
            )}
            {subField && (
              <button type="button" className="text-button" onClick={onConfigure}>
                {t("Weitere Ebenen …", "More levels …")}
              </button>
            )}
          </div>
        </div>
      )}
    </fieldset>
  );
}

// The property list of a view's settings: the ones shown (in their order,
// dragged by the handle, or with Alt+↑ / Alt+↓ on it) above the hidden ones,
// an eye each, "Hide all" and "Show all".
export function PropertyVisibilityBody<Result>({
  view,
  fields,
  editable,
  updateView,
  onEditField,
}: {
  view: View;
  fields: Field[];
  editable: boolean;
  updateView: (patch: Partial<View>) => Promise<Result>;
  // The property's own dialog (rename, type, delete), where properties may be changed.
  onEditField?: (field: Field) => void;
}) {
  const t = useT();
  // The title cannot be hidden (#710).
  const hidden = viewHiddenFields(view, fields);
  const order = view.fieldOrder || fields.map((f) => f.id);
  const ordered = [...fields].sort(
    (a, b) => (order.includes(a.id) ? order.indexOf(a.id) : 999) - (order.includes(b.id) ? order.indexOf(b.id) : 999),
  );
  const shown = ordered.filter((f) => !hidden.includes(f.id));
  const off = ordered.filter((f) => hidden.includes(f.id));
  const [drag, setDrag] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);
  // `id` goes before `before`, or after the last shown property.
  const reorder = (id: string, before: string | null) => {
    if (before === id) return;
    const ids = ordered.map((f) => f.id).filter((x) => x !== id);
    const last = shown.filter((f) => f.id !== id).at(-1);
    const at = before ? ids.indexOf(before) : last ? ids.indexOf(last.id) + 1 : ids.length;
    ids.splice(at < 0 ? ids.length : at, 0, id);
    if (ids.join() !== ordered.map((f) => f.id).join()) updateView({ fieldOrder: ids }).catch(reportDatabaseError);
  };
  const toggle = (f: Field, show: boolean) =>
    updateView({ hiddenFields: show ? hidden.filter((x) => x !== f.id) : [...hidden, f.id] }).catch(reportDatabaseError);
  const row = (f: Field, index: number, isShown: boolean) => {
    const mayHide = canHideField(fields, f.id);
    const mark = drop?.id === f.id ? (drop.after ? " drop-after" : " drop-before") : "";
    return (
      <li
        key={f.id}
        className={`property-row${drag === f.id ? " dragging" : ""}${mark}`}
        draggable={editable && isShown}
        onDragStart={(e) => {
          setDrag(f.id);
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", f.id);
        }}
        onDragOver={(e) => {
          if (!drag || !isShown || drag === f.id) return;
          e.preventDefault();
          const box = e.currentTarget.getBoundingClientRect();
          const after = e.clientY > box.top + box.height / 2;
          setDrop((now) => (now?.id === f.id && now.after === after ? now : { id: f.id, after }));
        }}
        onDrop={(e) => {
          e.preventDefault();
          if (drag && drop) reorder(drag, drop.after ? (shown[shown.findIndex((x) => x.id === drop.id) + 1]?.id ?? null) : drop.id);
          setDrag(null);
          setDrop(null);
        }}
        onDragEnd={() => {
          setDrag(null);
          setDrop(null);
        }}
      >
        {isShown ? (
          <button
            type="button"
            className="property-handle"
            disabled={!editable}
            aria-label={t(`${f.name} verschieben (Alt+↑ / Alt+↓)`, `Move ${f.name} (Alt+↑ / Alt+↓)`)}
            onKeyDown={(e) => {
              if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
              e.preventDefault();
              if (e.key === "ArrowUp") {
                if (index > 0) reorder(f.id, shown[index - 1].id);
              } else if (index < shown.length - 1) reorder(f.id, shown[index + 2]?.id ?? null);
              // The row moves; its handle keeps the focus.
              const button = e.currentTarget;
              requestAnimationFrame(() => button.isConnected && button.focus({ preventScroll: true }));
            }}
          >
            <DotsSixVertical size={14} aria-hidden="true" />
          </button>
        ) : (
          <span className="property-handle" aria-hidden="true" />
        )}
        <FieldTypeIcon field={f} />
        <span className="property-name">
          {f.name}
          {!mayHide && (
            // The title cannot be hidden (#710), and says why.
            <small className="muted" id={`panel-title-shown-${view.id}`}>
              {t("Der Titel bleibt sichtbar – über ihn öffnest du einen Eintrag.", "The title stays visible – it is how you open a record.")}
            </small>
          )}
        </span>
        {editable && onEditField && (
          <button
            type="button"
            className="icon-button property-edit"
            aria-label={t(`${f.name} bearbeiten`, `Edit ${f.name}`)}
            title={t("Eigenschaft bearbeiten oder löschen", "Edit or delete the property")}
            onClick={() => onEditField(f)}
          >
            <PencilSimple size={14} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="icon-button property-eye"
          disabled={!editable || !mayHide}
          aria-label={isShown ? t(`${f.name} ausblenden`, `Hide ${f.name}`) : t(`${f.name} anzeigen`, `Show ${f.name}`)}
          aria-describedby={mayHide ? undefined : `panel-title-shown-${view.id}`}
          onClick={() => toggle(f, !isShown)}
        >
          {isShown ? <Eye size={16} aria-hidden="true" /> : <EyeSlash size={16} aria-hidden="true" />}
        </button>
      </li>
    );
  };
  const hideable = shown.filter((f) => canHideField(fields, f.id));
  return (
    <div className="property-visibility chip-property-list display-grid min-w-[0]">
      <div className="property-section-head">
        <h4>{t("Angezeigt", "Shown")}</h4>
        {editable && hideable.length > 0 && (
          <button type="button" className="text-button" onClick={() => updateView({ hiddenFields: [...new Set([...hidden, ...hideable.map((f) => f.id)])] }).catch(reportDatabaseError)}>
            {t("Alle ausblenden", "Hide all")}
          </button>
        )}
      </div>
      <ul className="property-list" aria-label={t("Angezeigte Eigenschaften", "Shown properties")}>
        {shown.map((f, i) => row(f, i, true))}
      </ul>
      {off.length > 0 && (
        <>
          <div className="property-section-head">
            <h4>{t("Ausgeblendet", "Hidden")}</h4>
            {editable && (
              <button type="button" className="text-button" onClick={() => updateView({ hiddenFields: [] }).catch(reportDatabaseError)}>
                {t("Alle anzeigen", "Show all")}
              </button>
            )}
          </div>
          <ul className="property-list" aria-label={t("Ausgeblendete Eigenschaften", "Hidden properties")}>
            {off.map((f, i) => row(f, i, false))}
          </ul>
        </>
      )}
    </div>
  );
}

// The column the search looks in (#1171): all of them, or one.
export function SearchScope({
  fields,
  value,
  onChange,
  className = "",
}: {
  fields: Pick<Field, "id" | "name">[];
  value: string;
  onChange: (fieldId: string) => void;
  className?: string;
}) {
  const t = useT();
  return (
    <Select
      className={`search-scope ${className}`.trim()}
      aria-label={t("Suchen in", "Search in")}
      title={t("Suchen in", "Search in")}
      value={fields.some((f) => f.id === value) ? value : ""}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{t("Alle Spalten", "All columns")}</option>
      {fields.map((f) => (
        <option key={f.id} value={f.id}>
          {f.name || t("Ohne Namen", "Unnamed")}
        </option>
      ))}
    </Select>
  );
}

// Search within the view: a chip that turns into the search field, with
// the column to search in (#1171) when `onSearchIn` is given.
// `startOpen`: shown as the field right away and focused, `onFold` when it
// folds back (a compact linked database's search, #852). `focusRequest`:
// each new value opens the field and focuses it (⌘F / Ctrl+F).
export function SearchChip({
  query,
  onQuery,
  startOpen = false,
  onFold,
  fields = [],
  searchIn = "",
  onSearchIn,
  focusRequest = 0,
  plain = false,
}: {
  query: string;
  onQuery: (query: string) => void;
  // Folded to a plain icon, without the chip's outline (reading mode, #1347).
  plain?: boolean;
  startOpen?: boolean;
  onFold?: () => void;
  fields?: Pick<Field, "id" | "name">[];
  searchIn?: string;
  onSearchIn?: (fieldId: string) => void;
  focusRequest?: number;
}) {
  const t = useT();
  const scope = onSearchIn ? fields.find((f) => f.id === searchIn) : undefined;
  const [open, setOpen] = useState(!!query || startOpen || !!scope);
  const fold = () => {
    setOpen(false);
    onFold?.();
  };
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // Focus within the chip (the field or the column choice) keeps it open.
  const inside = (el: EventTarget | null) => el instanceof Node && !!box.current?.contains(el);
  const expanded = open || !!query || !!scope;
  useLayoutSync(() => {
    if (open) input.current?.focus();
  }, [open]);
  useSubscription(() => {
    if (!focusRequest) return () => {};
    setOpen(true);
    const frame = requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [focusRequest]);
  // An empty field folds back into the chip when it loses focus. When a
  // press elsewhere took the focus, it folds only once the press is over:
  // on a narrow screen the open field takes a row of the toolbar, and
  // folding it right at the press would move what was pressed away from
  // under the pointer before the click.
  const pressing = useRef(false);
  const foldAfterPress = useRef(false);
  const foldWhenReleased = useEffectEvent(fold);
  useSubscription(() => {
    if (!expanded) return () => {};
    const down = () => {
      pressing.current = true;
    };
    const up = () => {
      pressing.current = false;
      if (!foldAfterPress.current) return;
      foldAfterPress.current = false;
      // After the click that belongs to this press.
      setTimeout(() => {
        if (!inside(document.activeElement) && !input.current?.value) foldWhenReleased();
      });
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
    };
    // `inside` reads a ref only.
  }, [expanded]);
  if (!expanded && plain)
    return (
      <button
        type="button"
        className="icon-button quiet-tool"
        aria-label={t("Suchen", "Search")}
        title={t("Suchen", "Search")}
        onClick={() => setOpen(true)}
      >
        <MagnifyingGlass size={17} />
      </button>
    );
  if (!expanded)
    return (
      <button type="button" className="toolbar-chip tip" data-tip={t("Suchen", "Search")} onClick={() => setOpen(true)}>
        <MagnifyingGlass size={15} />
        <span className="toolbar-chip-text">{t("Suchen", "Search")}</span>
      </button>
    );
  const blur = (e: React.FocusEvent) => {
    if (query || scope || inside(e.relatedTarget)) return;
    if (pressing.current) foldAfterPress.current = true;
    else fold();
  };
  return (
    <div ref={box} className={`toolbar-chip toolbar-chip-search items-center cursor-text${query ? " active" : ""}${onSearchIn ? " scoped" : ""}`} onBlur={blur}>
      <MagnifyingGlass size={15} />
      {onSearchIn && (
        <SearchScope
          fields={fields}
          value={searchIn}
          onChange={(id) => {
            onSearchIn(id);
            input.current?.focus();
          }}
        />
      )}
      <input
        ref={input}
        aria-label={scope ? t(`In „${scope.name}“ suchen`, `Search in “${scope.name}”`) : t("Datenbank durchsuchen", "Search database")}
        placeholder={scope ? t(`In „${scope.name}“ …`, `In “${scope.name}” …`) : t("Suchen …", "Search …")}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            // A first Escape empties the field, a second one (or an empty
            // field) folds it and leaves the column choice.
            if (query) {
              onQuery("");
              return;
            }
            onSearchIn?.("");
            fold();
            input.current?.blur();
          }
        }}
      />
      <button
        type="button"
        className="toolbar-chip-clear w-fixed-20 h-fixed-20 p-[0]"
        aria-label={t("Suche leeren", "Clear search")}
        onClick={() => {
          onQuery("");
          fold();
        }}
      >
        <X size={13} />
      </button>
    </div>
  );
}
