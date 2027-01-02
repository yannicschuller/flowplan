"use client";
import { withoutButtons } from "@/lib/record-button";
import { useThisRecord } from "./this-record-context";
import { resolveThisRecord } from "@/lib/this-record";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Columns,
  Funnel,
  MagnifyingGlass,
  Plus,
  Rows,
  SlidersHorizontal,
  SortAscending,
  Trash,
  X,
} from "@phosphor-icons/react";
import { useT } from "./i18n";
import { focusKeys } from "./choice-keys";
import { Select } from "./select";
import { ChipPopover } from "./chip-popover";
import {
  FilterConditionFields,
  newFilterCondition,
  useTimeZones,
  withStartCondition,
} from "./database-filter-editor";
import { useFilterClock } from "./use-filter-clock";
import { hasClockFormulas } from "@/lib/formula";
import { queryRows } from "@/lib/database";
import {
  effectiveFilterGroup,
  filterCount,
  filterGroupSchema,
  hasRelativeFilters,
  MAX_FILTER_NODES,
  withoutUnfinished,
} from "@/lib/database-filters";
import { canGroupField } from "@/lib/database-groups";
import { filterSentence } from "@/lib/database-phone";
import { markFocus, returnFocus, type FocusMark } from "./dialog-focus";
import { focusSoon } from "./focus-after";
import { recordNames } from "@/lib/rollup-records";
import {
  filterChipLabel,
  groupChipLabel,
  hasNestedFilterGroups,
  propertiesChipLabel,
  sortChipLabel,
  canHideField,
  viewHiddenFields,
  viewToolsOf,
} from "@/lib/view-toolbar";
import type { Field, Filter, FilterGroup, Row, User, View } from "@/lib/types";
import { hasSortByChoice, sortByOf, type SortBy } from "@/lib/sort-by";

type GroupSettings = NonNullable<View["groupSettings"]>;

// The chips of a database view: sort | filter | group, properties and the
// view's settings, the groups apart by a thin line (#1347). Each chip opens
// a small panel below it that applies changes at once; the view settings
// dialog keeps what does not fit a chip (name, columns, …). The search sits
// at the end of the row with the view tabs (SearchChip).
export function DatabaseToolbarChips({
  view,
  fields,
  rows,
  related,
  relatedSchemas,
  members,
  editable,
  groupSettings,
  updateView,
  saveFilters,
  onAdvancedFilters,
  onConfigure,
  groupOpen,
  onGroupOpenChange,
  filterOpen,
  onFilterOpenChange,
  filterStart,
  me,
  partial,
}: {
  view: View;
  fields: Field[];
  rows: Row[];
  related: Record<string, Row[]>;
  relatedSchemas?: Record<string, Field[]>;
  members: Pick<User, "id" | "name">[];
  editable: boolean;
  groupSettings: GroupSettings;
  updateView: (patch: Partial<View>) => Promise<unknown>;
  saveFilters: (group: FilterGroup) => Promise<unknown>;
  onAdvancedFilters: () => void;
  onConfigure: () => void;
  // The Group chip opened from elsewhere (a board's hint, #933).
  groupOpen?: boolean;
  onGroupOpenChange?: (open: boolean) => void;
  // The Filter chip opened from a column header's menu, with a new
  // condition on that column (#1793).
  filterOpen?: boolean;
  onFilterOpenChange?: (open: boolean) => void;
  filterStart?: string;
  // The reader: "Ich" in person filters (lib/me-filter.ts).
  me?: string;
  // Only some of the records are loaded (a large database).
  partial?: boolean;
}) {
  const t = useT();
  const filter = filterChipLabel(view, t),
    sort = sortChipLabel(view, fields, t),
    group = groupChipLabel(view, fields, t),
    properties = propertiesChipLabel(view, fields, t);
  const tools = viewToolsOf(view.type, editable);
  const groupable = tools.includes("group"),
    study = !tools.includes("sort"),
    propertiesShown = tools.includes("properties");
  const name = (base: string, chip: { label: string; active: boolean }) =>
    chip.active ? `${base} · ${chip.label}` : base;
  return (
    <>
      {!study && (
        <ChipPopover
          icon={<SortAscending size={15} />}
          label={sort.label}
          name={name(t("Sortieren", "Sort"), sort)}
          active={sort.active}
          panelLabel={t("Sortierung", "Sorting")}
        >
          <SortChipBody view={view} fields={fields} editable={editable} updateView={updateView} />
        </ChipPopover>
      )}
      {!study && <span className="toolbar-divider" aria-hidden="true" />}
      <ChipPopover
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
            view={view}
            fields={fields}
            rows={rows}
            related={related}
            relatedSchemas={relatedSchemas}
            members={members}
            me={me}
            partial={partial}
            editable={editable}
            save={saveFilters}
            start={filterStart}
            onAdvanced={() => {
              close();
              onAdvancedFilters();
            }}
          />
        )}
      </ChipPopover>
      {(groupable || propertiesShown || editable) && <span className="toolbar-divider" aria-hidden="true" />}
      {groupable && (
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
              onConfigure={() => {
                close();
                onConfigure();
              }}
            />
          )}
        </ChipPopover>
      )}
      {/* One piece of the row: the icon alone never goes to a line of its own (#2081). */}
      {(propertiesShown || editable) && (
        <div className="toolbar-chip-pair">
          {propertiesShown && (
            <ChipPopover
              icon={<Columns size={15} />}
              label={properties.label}
              name={name(t("Eigenschaften", "Properties"), properties)}
              active={properties.active}
              panelLabel={t("Sichtbare Eigenschaften", "Visible properties")}
            >
              {(close) => (
                <PropertiesChipBody
                  view={view}
                  fields={fields}
                  editable={editable}
                  updateView={updateView}
                  onConfigure={() => {
                    close();
                    onConfigure();
                  }}
                />
              )}
            </ChipPopover>
          )}
          {editable && (
            <button
              type="button"
              className="toolbar-chip toolbar-chip-icon"
              title={t("Ansicht und Eigenschaften", "View and properties")}
              aria-label={t("Ansicht und Eigenschaften", "View and properties")}
              onClick={onConfigure}
            >
              <SlidersHorizontal size={16} />
            </button>
          )}
        </div>
      )}
    </>
  );
}

// Filters: one flat list of conditions, saved shortly after each change.
// Nested groups (AND inside OR) belong to the full editor.
export function FilterChipBody({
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
  start,
  partial,
}: {
  view: View;
  fields: Field[];
  rows: Row[];
  related: Record<string, Row[]>;
  relatedSchemas?: Record<string, Field[]>;
  members: Pick<User, "id" | "name">[];
  editable: boolean;
  save: (group: FilterGroup) => Promise<unknown>;
  onAdvanced: () => void;
  // The bottom sheet on phones (#992): each condition as a card headed by
  // its sentence, "Alle entfernen" and "Fertig" at the sheet's foot.
  phone?: { onDone: () => void };
  me?: string;
  // Opens with a new condition on this property (#1793).
  start?: string;
  partial?: boolean;
}) {
  const t = useT();
  const remote = JSON.stringify(effectiveFilterGroup(view));
  const [draft, setDraft] = useState<FilterGroup>(() => withStartCondition(JSON.parse(remote), fields, start, relatedSchemas));
  // The new condition is a change of ours, saved once it is edited.
  const dirty = useRef(!!start),
    edited = useRef(false),
    latest = useRef(draft),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null),
    saveRef = useRef(save);
  saveRef.current = save;
  // The view changed elsewhere: shown unless a change of ours is pending.
  useEffect(() => {
    if (!dirty.current) {
      const next = JSON.parse(remote) as FilterGroup;
      latest.current = next;
      setDraft(next);
    }
  }, [remote]);
  const flush = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current || !edited.current) return;
    const next = latest.current;
    if (!filterGroupSchema.safeParse(next).success) return;
    dirty.current = false;
    void saveRef.current(next);
  };
  // Closing the panel saves what is still pending, without the conditions
  // that never got a value.
  const opened = useRef<FilterGroup>(null);
  opened.current ??= JSON.parse(remote) as FilterGroup;
  const mayChange = useRef(editable);
  mayChange.current = editable;
  const closed = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (closed.current) clearTimeout(closed.current);
    return () => {
      // A tick later: React's strict mode unmounts and mounts once at first.
      closed.current = setTimeout(() => {
        const kept = withoutUnfinished(latest.current, opened.current ?? undefined);
        if (mayChange.current && JSON.stringify(kept) !== JSON.stringify(latest.current)) {
          latest.current = kept;
          dirty.current = true;
        }
        flush();
      });
    };
  }, []);
  const change = (next: FilterGroup) => {
    latest.current = next;
    dirty.current = edited.current = true;
    setDraft(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, 400);
  };
  const zones = useTimeZones();
  const filterNow = useFilterClock(
    hasRelativeFilters(draft) || hasClockFormulas(fields, relatedSchemas),
  );
  // "Relation = this record" counts for the record the view sits in (#649).
  const thisRecord = useThisRecord();
  const preview = useMemo(
    () =>
      queryRows(
        rows,
        fields,
        resolveThisRecord({ ...view, filters: [], filterGroup: draft }, fields, thisRecord),
        "",
        related,
        relatedSchemas,
        new Date(filterNow),
        { me },
      ).length,
    [rows, fields, view, draft, related, relatedSchemas, filterNow, thisRecord, me],
  );
  const conditions = draft.rules.filter(
    (rule): rule is Filter & { kind: "condition" } => rule.kind === "condition",
  );
  const valid = filterGroupSchema.safeParse(draft).success;
  const clear = () => change({ kind: "group", join: "and", rules: [] });
  const status = partial
    ? t(`${preview} von ${rows.length} geladenen Einträgen`, `${preview} of ${rows.length} loaded records`)
    : t(`${preview} von ${rows.length} Einträgen`, `${preview} of ${rows.length} records`);
  const footer = phone && (
    <div className="phone-sheet-footer">
      <span className="phone-sheet-footer-text" role="status">
        {status}
      </span>
      {editable && draft.rules.length > 0 && (
        <button type="button" className="button" onClick={clear}>
          {t("Alle entfernen", "Remove all")}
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
        <div className="chip-panel-actions">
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
          aria-label={t("Verknüpfung der Bedingungen", "How conditions combine")}
          value={draft.join}
          onChange={(e) => change({ ...draft, join: e.target.value as "and" | "or" })}
        >
          <option value="and">{t("Alle Bedingungen (UND)", "All conditions (AND)")}</option>
          <option value="or">{t("Mindestens eine (ODER)", "Any condition (OR)")}</option>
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
            <div key={index} role="group" aria-label={label} className="phone-condition">
              <div className="phone-condition-head">
                <strong>{filterSentence({ index, field: node.field, condition: node }, fields, t, members, recordNames(node.field, { fields, related, schemas: relatedSchemas, members }, t))}</strong>
                {removeButton}
              </div>
              <div className="chip-condition">
                <FilterConditionFields
                  compact
                  node={node}
                  fields={fields}
                  rows={partial ? null : rows}
                  related={related}
                  relatedSchemas={relatedSchemas}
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
          <div key={index} role="group" aria-label={label} className="chip-condition" data-focus-value={start && index === conditions.length - 1 ? "" : undefined}>
            <FilterConditionFields
              compact
              node={node}
              fields={fields}
              rows={partial ? null : rows}
              related={related}
              relatedSchemas={relatedSchemas}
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
        <p role="alert" className="chip-panel-alert">
          {t("Bitte einen gültigen Zeitraum, eine Zeitzone und 1 bis 36.600 ganze Tage angeben.", "Please enter a valid period, a time zone and 1 to 36,600 whole days.")}
        </p>
      )}
      {phone && (
        <>
          <button
            type="button"
            className="phone-add-condition"
            disabled={!editable || draft.rules.length + 1 >= MAX_FILTER_NODES}
            onClick={() => change({ ...draft, rules: [...draft.rules, newFilterCondition(fields, relatedSchemas)] })}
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
      <div className="chip-panel-actions">
        <button
          type="button"
          className="button compact"
          disabled={!editable || draft.rules.length + 1 >= MAX_FILTER_NODES}
          onClick={() => change({ ...draft, rules: [...draft.rules, newFilterCondition(fields, relatedSchemas)] })}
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

// Sorting: property and direction per rule, several rules in order.
export function SortChipBody({
  view,
  fields,
  editable,
  updateView,
  phone = false,
}: {
  view: View;
  fields: Field[];
  editable: boolean;
  updateView: (patch: Partial<View>) => Promise<unknown>;
  // In the phone's sheet: added like a filter's condition, and "Alle
  // entfernen" stands at the sheet's foot (components/database-phone.tsx).
  phone?: boolean;
}) {
  const t = useT();
  // A button has no value to sort by (#2087).
  fields = withoutButtons(fields);
  const unused = fields.find((f) => !view.sorts.some((s) => s.field === f.id)) || fields[0];
  return (
    <fieldset className="chip-panel" disabled={!editable}>
      {view.sorts.length === 0 && (
        <p className="muted">{t("Noch keine Sortierung – die Einträge stehen in ihrer Reihenfolge.", "No sorting yet – the records keep their order.")}</p>
      )}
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
            onChange={(e) =>
              updateView({
                sorts: view.sorts.map((x, j) =>
                  j === i ? { ...x, direction: e.target.value as "asc" | "desc" } : x,
                ),
              })
            }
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
                  sorts: view.sorts.map((x, j) => (j === i ? { ...x, by: e.target.value as SortBy } : x)),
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
      <div className="chip-panel-actions">
        <button
          type="button"
          className={phone ? "phone-add-condition" : "button compact"}
          disabled={view.sorts.length >= 20}
          onClick={() =>
            updateView({ sorts: [...view.sorts, { field: unused.id, direction: "asc" }] })
          }
        >
          <Plus size={phone ? 16 : 14} />
          {t("Sortierung hinzufügen", "Add sorting")}
        </button>
        {!phone && view.sorts.length > 0 && (
          <button type="button" className="text-button danger" onClick={() => updateView({ sorts: [] })}>
            {t("Alle entfernen", "Remove all")}
          </button>
        )}
      </div>
    </fieldset>
  );
}

// Grouping: the property, sub-groups, empty groups and their order. Deeper
// levels live in the view settings.
export function GroupChipBody({
  view,
  fields,
  editable,
  groupSettings,
  updateView,
  onConfigure,
}: {
  view: View;
  fields: Field[];
  editable: boolean;
  groupSettings: GroupSettings;
  updateView: (patch: Partial<View>) => Promise<unknown>;
  onConfigure: () => void;
}) {
  const t = useT();
  const groupField = fields.find((f) => f.id === view.groupBy);
  const subField = fields.find((f) => f.id === view.subGroupBy);
  const pick = (value: string) =>
    // The same again keeps the folded groups and their order.
    value !== (view.groupBy || "") &&
    updateView({
      groupBy: value,
      ...(view.subGroupBy === value || !value ? { subGroupBy: undefined, groupLevels: undefined } : {}),
      // A grouped table is no tree any more.
      ...(value && view.tree ? { tree: undefined } : {}),
      groupSettings: { ...groupSettings, collapsed: [], order: [] },
    });
  return (
    <fieldset className="chip-panel chip-options group-chip-panel" disabled={!editable} onKeyDown={focusKeys}>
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
            // Saved for everyone: the arrow keys only move, Enter or Space chooses.
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              pick(f.id);
            }}
            onChange={() => pick(f.id)}
          />
          <span>{f.name}</span>
        </label>
      ))}
      {groupField && (
        <div className="chip-panel group-chip-more">
          <div className="chip-options-separator" role="presentation" />
          <label>
            {view.type === "board" ? t("Swimlanes nach", "Swimlanes by") : t("Untergruppen nach", "Sub-groups by")}
            <Select
              aria-label={view.type === "board" ? t("Swimlanes nach", "Swimlanes by") : t("Untergruppen nach", "Sub-groups by")}
              value={subField?.id || ""}
              onChange={(e) =>
                updateView({
                  subGroupBy: e.target.value || undefined,
                  ...(!e.target.value || view.groupLevels?.includes(e.target.value)
                    ? { groupLevels: undefined }
                    : {}),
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
          </label>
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
              onChange={(e) =>
                updateView({
                  groupSettings: { ...groupSettings, sort: e.target.value as "manual" | "asc" | "desc" },
                })
              }
            >
              <option value="manual">
                {groupSettings.order?.length ? t("Eigene Reihenfolge", "Custom order") : t("Eigenschaftsreihenfolge", "Property order")}
              </option>
              <option value="asc">{t("Bezeichnung aufsteigend", "Label ascending")}</option>
              <option value="desc">{t("Bezeichnung absteigend", "Label descending")}</option>
            </Select>
          </label>
          <div className="chip-panel-actions">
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

// Visible properties of the view; order and widths stay in the settings.
export function PropertiesChipBody({
  view,
  fields,
  editable,
  updateView,
  onConfigure,
}: {
  view: View;
  fields: Field[];
  editable: boolean;
  updateView: (patch: Partial<View>) => Promise<unknown>;
  onConfigure: () => void;
}) {
  const t = useT();
  // The title cannot be hidden (#710).
  const hidden = viewHiddenFields(view, fields);
  const ordered = [...fields].sort((a, b) => {
    const order = view.fieldOrder || fields.map((f) => f.id);
    return (
      (order.includes(a.id) ? order.indexOf(a.id) : 999) -
      (order.includes(b.id) ? order.indexOf(b.id) : 999)
    );
  });
  return (
    <fieldset className="chip-panel" disabled={!editable}>
      <div className="chip-property-list">
        {ordered.map((f) => (
          <label className="checkbox-label" key={f.id}>
            <input
              type="checkbox"
              checked={!hidden.includes(f.id)}
              disabled={!canHideField(fields, f.id)}
              aria-describedby={canHideField(fields, f.id) ? undefined : `chip-title-shown-${view.id}`}
              onChange={(e) =>
                updateView({
                  hiddenFields: e.target.checked ? hidden.filter((x) => x !== f.id) : [...hidden, f.id],
                })
              }
            />
            {canHideField(fields, f.id) ? (
              f.name
            ) : (
              // The title cannot be hidden (#710), and says why.
              <span>
                {f.name}
                <small className="muted" id={`chip-title-shown-${view.id}`}>
                  {t("Der Titel bleibt sichtbar – über ihn öffnest du einen Eintrag.", "The title stays visible – it is how you open a record.")}
                </small>
              </span>
            )}
          </label>
        ))}
      </div>
      <div className="chip-panel-actions">
        {hidden.length > 0 && (
          <button type="button" className="text-button" onClick={() => updateView({ hiddenFields: [] })}>
            {t("Alle anzeigen", "Show all")}
          </button>
        )}
        <button type="button" className="text-button" onClick={onConfigure}>
          {t("Reihenfolge und Breiten …", "Order and widths …")}
        </button>
      </div>
    </fieldset>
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
  const chip = useRef<HTMLButtonElement>(null);
  const opener = useRef<FocusMark>([]);
  // Folded from inside: the button that opens it again has the focus, or
  // what asked for a search that goes away as a whole.
  const foldBack = () => {
    if (onFold) returnFocus(opener.current, box.current);
    fold();
    if (!onFold) focusSoon(() => chip.current);
  };
  // Focus within the chip (the field or the column choice) keeps it open.
  const inside = (el: EventTarget | null) => el instanceof Node && !!box.current?.contains(el);
  const expanded = open || !!query || !!scope;
  useEffect(() => {
    if (!open) return;
    opener.current = markFocus(box.current);
    input.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!focusRequest) return;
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
  useEffect(() => {
    if (!expanded) return;
    const down = () => {
      pressing.current = true;
    };
    const up = () => {
      pressing.current = false;
      if (!foldAfterPress.current) return;
      foldAfterPress.current = false;
      // After the click that belongs to this press.
      setTimeout(() => {
        if (!inside(document.activeElement) && !input.current?.value) fold();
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
    // `inside` and `fold` read refs and setters only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded]);
  if (!expanded && plain)
    return (
      <button
        ref={chip}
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
      <button ref={chip} type="button" className="toolbar-chip" onClick={() => setOpen(true)}>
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
    <div ref={box} className={`toolbar-chip toolbar-chip-search${query ? " active" : ""}${onSearchIn ? " scoped" : ""}`} onBlur={blur}>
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
            foldBack();
          }
        }}
      />
      <button
        type="button"
        className="toolbar-chip-clear"
        aria-label={t("Suche leeren", "Clear search")}
        onClick={() => {
          onQuery("");
          foldBack();
        }}
      >
        <X size={13} />
      </button>
    </div>
  );
}
