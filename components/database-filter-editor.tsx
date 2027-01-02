"use client";
import { counted } from "@/lib/counted";
import { NumberTextInput } from "./number-text-input";
import { SLA_STATES, SLA_STATE_TEXT } from "@/lib/sla-schema";
import { useThisRecord } from "./this-record-context";
import { offersThisRecord, resolveThisRecord, THIS_RECORD, usesToken } from "@/lib/this-record";
import { ME_FILTER } from "@/lib/me-filter";
import { choiceChipClass, hasOwnOptions, optionColor } from "@/lib/option-colors";
import { isSectionValue, sectionOf, sectionValue } from "@/lib/option-sections";
import { OptionChecks, OptionItems } from "./option-groups";
import { useT } from "./i18n";
import { Select } from "./select";
import { DateField } from "./date-picker";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  dayLabel,
  filterCellDay,
  isRelativeOperator,
  relativeDateNames,
  relativeWindowLabel,
} from "@/lib/relative-dates";
import { MovingDate } from "./moving-date";
import { isMovingDate, movingDate } from "@/lib/moving-dates";
import { useReportDirty } from "./settings-draft";
import { useFilterClock } from "./use-filter-clock";
import { browserZone } from "@/lib/date-values";
import { hasClockFormulas } from "@/lib/formula";
import { Plus, Trash } from "@phosphor-icons/react";
import {
  conditionTimeZone,
  dateTypes,
  effectiveFilterGroup,
  filterCount,
  filterGroupSchema,
  filterNodeCount,
  hasRelativeFilters,
  isZonedDateCondition,
  MAX_FILTER_DEPTH,
  MAX_FILTER_NODES,
  movedByOperator,
  operatorNames,
  multiValueOperators,
  usesMovingDate,
  valuelessOperators,
  withoutUnfinished,
} from "@/lib/database-filters";
import { queryRows } from "@/lib/database";
import type {
  Field,
  Filter,
  FilterGroup,
  FilterNode,
  Row,
  User,
  View,
} from "@/lib/types";
import { linkedTitle } from "@/lib/cell-label";
import { comparesText, conditionOperators, rollupChoices, rollupDatabase } from "@/lib/rollup-records";
import { withoutButtons } from "@/lib/record-button";
import { serverMessage } from "@/lib/server-message";
// A fresh condition on the first property (or the one named), with its first
// operator.
export function newFilterCondition(fields: Field[], schemas?: Record<string, Field[]>, fieldId?: string): Filter & { kind: "condition" } {
  const field = fields.find((f) => f.id === fieldId) ?? fields[0],
    op = conditionOperators(field, { fields, schemas })[0],
    timeZone = conditionTimeZone({ op }, field, browserZone());
  return {
    kind: "condition",
    field: field.id,
    op,
    value: "",
    ...(timeZone ? { timeZone } : {}),
  };
}
// "Add filter" in a column header's menu (#1793): the filters open with one
// more condition, on that column.
export function withStartCondition(group: FilterGroup, fields: Field[], start?: string, schemas?: Record<string, Field[]>): FilterGroup {
  if (!start || filterNodeCount(group) >= MAX_FILTER_NODES) return group;
  return { ...group, rules: [...group.rules, newFilterCondition(fields, schemas, start)] };
}
// Time zones for relative conditions: the browser's and UTC first.
export function useTimeZones() {
  return useMemo(
    () =>
      [
        ...new Set([
          Intl.DateTimeFormat().resolvedOptions().timeZone,
          "UTC",
          ...Intl.supportedValuesOf("timeZone"),
        ]),
      ].sort(),
    [],
  );
}
// The controls of one condition: property, operator, value (and the second
// value of "between", the options of relative dates). Shared by the full
// filter editor and the toolbar's filter popover (`compact`: no captions,
// the controls carry their own labels).
export function FilterConditionFields({
  node,
  fields,
  rows = null,
  related,
  relatedSchemas,
  members,
  zones,
  filterNow,
  patch: patchNode,
  remove,
  compact = false,
  meName,
}: {
  node: Filter;
  fields: Field[];
  // The view's records, for the ones a rollup lists (#2003,
  // lib/rollup-records.ts); null while only some of them are loaded.
  rows?: Row[] | null;
  related: Record<string, Row[]>;
  relatedSchemas?: Record<string, Field[]>;
  members: Pick<User, "id" | "name">[];
  zones: string[];
  filterNow: number;
  patch: (values: Partial<Filter>) => void;
  remove?: ReactNode;
  compact?: boolean;
  // How "Me" is offered where no view is saved (the relation picker); null:
  // not at all (a rule that is the same for everyone).
  meName?: string | null;
}) {
  const t = useT();
  // Relative conditions and date conditions on date properties keep a time
  // zone, the browser's unless one is chosen (#176); others keep none.
  const patch = (values: Partial<Filter>) => {
    const next = { ...node, ...values };
    patchNode({
      ...values,
      timeZone: conditionTimeZone(
        next,
        fields.find((f) => f.id === next.field),
        browserZone(),
      ),
    });
  };
  const field = fields.find((f) => f.id === node.field),
    dateField = !!field && dateTypes.includes(field.type),
    moving = usesMovingDate(node, field),
    zoned = isZonedDateCondition(node, field) || moving,
    isEmpty = valuelessOperators.has(node.op),
    multi = multiValueOperators.has(node.op),
    records = { fields, related, schemas: relatedSchemas, members },
    listed = rollupDatabase(field, records),
    operators = conditionOperators(field, records);
  // "Dieser Eintrag" (#649): in a linked view in a record's content, a
  // relation to the record's database can stand for the record the view
  // sits in. Elsewhere a condition that has it keeps showing it.
  const thisRecord = useThisRecord();
  const selfChoice =
    field?.type === "relation" && (offersThisRecord(field, thisRecord) || usesToken(node))
      ? [
          {
            value: THIS_RECORD,
            name: offersThisRecord(field, thisRecord)
              ? t("Dieser Eintrag", "This record")
              : t("Dieser Eintrag (nur im Inhalt eines Eintrags)", "This record (only in a record's content)"),
          },
        ]
      : [];
  const choices =
    field && listed
      ? comparesText(node)
        ? null
        : rollupChoices(field, node, rows, records).map((r) => ({ value: r.id, name: linkedTitle(r, listed, records) || t("Ohne Titel", "Untitled") }))
      : field?.type === "relation"
      ? [
          ...selfChoice,
          ...(related[field.relationPage || ""] || []).map((r) => ({
            value: r.id,
            name: linkedTitle(r, field.relationPage, records) || t("Ohne Titel", "Untitled"),
          })),
        ]
      : field && ["select", "multiselect"].includes(field.type)
        ? (field.options || []).map((value) => ({ value, name: value }))
        : field && ["person", "created_by", "updated_by"].includes(field.type)
          ? [...(meName === null ? [] : [{ value: ME_FILTER, name: meName ?? t("Ich (wer die Ansicht ansieht)", "Me (whoever views it)") }]), ...members.map((m) => ({ value: m.id, name: m.name }))]
          : field?.type === "checkbox"
            ? [
                { value: "true", name: t("Abgehakt", "Checked") },
                { value: "false", name: t("Nicht abgehakt", "Not checked") },
              ]
            : field?.type === "sla"
              ? SLA_STATES.map((value) => ({ value, name: t(...SLA_STATE_TEXT[value]) }))
              : null;
  // Options in sections (#2144): a ticked section stands for its options,
  // also those it gets later. With "contains all" any of them will do, so
  // its options stay a choice of their own.
  const sectioned = !!field && hasOwnOptions(field) && !!field.optionSections?.length;
  const check = (value: string, name: string) => {
    const values = node.values || [];
    const covering = node.op !== "all_of" && !isSectionValue(value) ? field?.optionSections?.find((s) => s.options.includes(value) && values.includes(sectionValue(s.id))) : undefined;
    const own = node.op !== "all_of" ? sectionOf(field, value)?.options : undefined;
    return (
      <label className="checkbox-label" key={value}>
        <input
          type="checkbox"
          aria-label={isSectionValue(value) ? t(`${name} (ganzer Abschnitt)`, `${name} (whole section)`) : undefined}
          checked={!!covering || values.includes(value)}
          disabled={!!covering}
          onChange={(e) =>
            patch({
              values: e.target.checked ? [...values.filter((v) => !own?.includes(v)), value] : values.filter((v) => v !== value),
            })
          }
        />
        {field && optionColor(field, value) ? <span className={choiceChipClass(field, value)}>{name}</span> : name}
      </label>
    );
  };
  // Captions only in the full editor; the popover shows bare controls.
  const caption = (text: string, children: ReactNode) =>
    compact ? (
      <span className="filter-field">{children}</span>
    ) : (
      <label>
        {text}
        {children}
      </label>
    );
  return (
    <>
      {caption(
        t("Eigenschaft", "Property"),
        <Select
          aria-label={t("Filter-Eigenschaft", "Filter property")}
          value={node.field}
          onChange={(e) => {
            const f = fields.find((f) => f.id === e.target.value);
            patch({
              field: e.target.value,
              op: conditionOperators(f, records)[0],
              value: "",
              timeZone: undefined,
              days: undefined,
              values: undefined,
              to: undefined,
            });
          }}
        >
          {!field && (
            <option value={node.field}>{t("Gelöschte Eigenschaft", "Deleted property")}</option>
          )}
          {withoutButtons(fields).map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </Select>
      )}
      {caption(
        t("Bedingung", "Condition"),
        <Select
          aria-label={t("Filterbedingung", "Filter condition")}
          value={node.op}
          onChange={(e) => {
            const op = e.target.value as Filter["op"];
            // A period and a moving date turn into each other (#1863).
            const moved = movedByOperator(node, op),
              // A text typed for a rollup of records names none of them.
              typed = !!listed && comparesText(node) && !comparesText({ op, value: "" }),
              value = typed ? "" : (moved?.value ?? node.value);
            patch({
              op,
              ...(typed ? { value } : {}),
              values: multiValueOperators.has(op)
                ? node.values || (value ? [value] : [])
                : undefined,
              to: op === "between" ? node.to || "" : undefined,
              ...moved,
            });
          }}
        >
          {!operators.includes(node.op) && (
            <option value={node.op}>{t(operatorNames[node.op])}</option>
          )}
          {operators.map((op) => (
            <option key={op} value={op}>
              {t(operatorNames[op])}
            </option>
          ))}
        </Select>
      )}
      {caption(
        t("Wert", "Value"),
        isRelativeOperator(node.op) ? (
          <Select
            aria-label={t("Relativer Zeitraum", "Relative period")}
            value={node.value}
            onChange={(e) =>
              patch({
                value: e.target.value,
                days: ["past_days", "next_days"].includes(e.target.value)
                  ? node.days || 30
                  : undefined,
              })
            }
          >
            {Object.entries(relativeDateNames).map(([value, name]) => (
              <option key={value} value={value}>
                {t(name)}
              </option>
            ))}
          </Select>
        ) : multi && choices ? (
          <span
            className="filter-values"
            role="group"
            aria-label={t("Filterwerte", "Filter values")}
          >
            {sectioned ? (
              <OptionChecks
                field={field}
                item={(o) => check(o, o)}
                // The heading takes the whole section (#2144).
                head={(s) => check(sectionValue(s.id), s.name)}
                keep={(s) => !!node.values?.includes(sectionValue(s.id))}
              />
            ) : (
              choices.map((c) => check(c.value, c.name))
            )}
            {!choices.length && <span className="muted">{t("Keine Werte", "No values")}</span>}
          </span>
        ) : choices ? (
          <Select
            aria-label={t("Filterwert", "Filter value")}
            value={node.value}
            disabled={isEmpty}
            onChange={(e) => patch({ value: e.target.value })}
          >
            <option value="">{t("Auswählen …", "Select …")}</option>
            {node.value && !choices.some((c) => c.value === node.value) && !sectionOf(field, node.value) && (
              <option value={node.value}>{t("Nicht verfügbar", "Not available")}</option>
            )}
            {sectioned ? (
              <OptionItems field={field} whole value={node.value} />
            ) : (
              choices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.name}
                </option>
              ))
            )}
          </Select>
        ) : dateField ||
          moving ||
          ["before", "after", "on_or_before", "on_or_after"].includes(node.op) ? (
          // The shared date picker (#1137); for "between" on a date it
          // picks both ends at once. Or a moving value (#1863).
          <MovingDate label={t("Filterwert", "Filter value")} value={node.value || ""} disabled={isEmpty} onChange={(value) => patch({ value })}>
            <DateField
              label={t("Filterwert", "Filter value")}
              value={node.value || ""}
              disabled={isEmpty}
              onChange={(value) => patch({ value })}
              range={
                node.op === "between" && dateField && !moving
                  ? { from: node.value || "", to: node.to || "", onChange: (value, to) => patch({ value, to }) }
                  : null
              }
            />
          </MovingDate>
        ) : field?.type === "number" ? (
          // A decimal comma counts whatever the browser's language (#1411).
          <NumberTextInput
            explain
            aria-label={t("Filterwert", "Filter value")}
            maxLength={500}
            value={node.value}
            disabled={isEmpty}
            onValue={(n) => patch({ value: n === null ? "" : String(n) })}
          />
        ) : (
          <input
            aria-label={t("Filterwert", "Filter value")}
            type="text"
            maxLength={500}
            value={node.value}
            disabled={isEmpty}
            onChange={(e) => patch({ value: e.target.value })}
          />
        ),
      )}
      {node.op === "between" &&
        caption(
          t("Bis", "To||range"),
          dateField || moving ? (
            <MovingDate label={t("Filterwert bis", "Filter value to")} value={node.to || ""} onChange={(to) => patch({ to })}>
              <DateField
                label={t("Filterwert bis", "Filter value to")}
                value={node.to || ""}
                onChange={(to) => patch({ to })}
                range={moving ? null : { from: node.value || "", to: node.to || "", onChange: (value, to) => patch({ value, to }) }}
              />
            </MovingDate>
          ) : (
            <NumberTextInput explain aria-label={t("Filterwert bis", "Filter value to")} value={node.to || ""} onValue={(n) => patch({ to: n === null ? "" : String(n) })} />
          ),
        )}
      {remove}
      {(isRelativeOperator(node.op) || zoned) && (
        <div className="relative-filter-options">
          {isRelativeOperator(node.op) && ["past_days", "next_days"].includes(node.value) && (
            <label>
              {t("Anzahl Tage", "Number of days")}
              <input
                aria-label={t("Anzahl Tage", "Number of days")}
                type="number"
                min={1}
                max={36600}
                step={1}
                value={node.days ?? ""}
                onChange={(e) =>
                  patch({
                    days: e.target.value ? Number(e.target.value) : undefined,
                  })
                }
              />
            </label>
          )}
          <label>
            {t("Zeitzone", "Time zone")}
            <Select
              aria-label={t("Filter-Zeitzone", "Filter time zone")}
              value={node.timeZone || "UTC"}
              onChange={(e) => patch({ timeZone: e.target.value })}
            >
              {[
                ...new Set([
                  ...(node.timeZone ? [node.timeZone] : []),
                  ...zones,
                ]),
              ].map((zone) => (
                <option key={zone} value={zone}>
                  {zone}
                </option>
              ))}
            </Select>
          </label>
          {isRelativeOperator(node.op) || moving ? (
            <p className="muted">
              {moving
                ? [node.value, ...(node.op === "between" ? [node.to] : [])]
                    .filter(isMovingDate)
                    .map((value) => dayLabel(filterCellDay(movingDate(value, node.timeZone || "UTC", new Date(filterNow)))))
                    .join(" – ")
                : relativeWindowLabel(
                    node.value,
                    node.timeZone || "UTC",
                    node.days,
                    new Date(filterNow),
                  )}
              {t(". Wochen beginnen montags. Datumswerte ohne Uhrzeit bleiben Kalendertage; Zeitstempel werden in der gewählten Zeitzone ausgewertet.", ". Weeks start on Monday. Dates without a time stay calendar days; timestamps are evaluated in the chosen time zone.")}
            </p>
          ) : (
            <p className="muted">
              {t("Datumswerte ohne Uhrzeit bleiben Kalendertage; Zeitstempel zählen für den Tag, auf den sie in der gewählten Zeitzone fallen.", "Dates without a time stay calendar days; timestamps count for the day they fall on in the chosen time zone.")}
            </p>
          )}
        </div>
      )}
    </>
  );
}
export default function DatabaseFilterEditor({
  view,
  version,
  fields,
  rows,
  related,
  relatedSchemas,
  members,
  editable,
  onSave,
  onClose,
  onDirty,
  me,
  start,
  partial,
  rule = false,
}: {
  // The conditions of a required property (#1953,
  // components/field-required.tsx) instead of a view's filters.
  rule?: boolean;
  view: View;
  version: number;
  fields: Field[];
  rows: Row[];
  related: Record<string, Row[]>;
  relatedSchemas?: Record<string, Field[]>;
  members: User[];
  editable: boolean;
  onSave: (group: FilterGroup, version: number) => Promise<unknown>;
  onClose: () => void;
  onDirty?: (dirty: boolean) => void;
  // The reader: "Ich" in person filters (lib/me-filter.ts).
  me?: string;
  // Opens with a new condition on this property (#1793).
  start?: string;
  // Only some of the records are loaded (a large database).
  partial?: boolean;
}) {
  const t = useT();
  const [draft, setDraft] = useState(() => withStartCondition(effectiveFilterGroup(view), fields, start, relatedSchemas)),
    [baseVersion, setBaseVersion] = useState(version),
    [dirty, setDirty] = useState(() => !!start),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const remote = JSON.stringify(effectiveFilterGroup(view));
  useEffect(() => {
    if (!dirty) {
      setDraft(JSON.parse(remote));
      setBaseVersion(version);
    }
  }, [remote, version, dirty]);
  // The condition it opened with is no change of theirs yet.
  const [opened] = useState(() => JSON.stringify(draft));
  useReportDirty(dirty && !busy && JSON.stringify(draft) !== opened, onDirty);
  const stale = dirty && version !== baseVersion;
  const draftValidation = filterGroupSchema.safeParse(draft);
  const count = filterCount(draft),
    nodes = filterNodeCount(draft);
  const filterNow = useFilterClock(
    hasRelativeFilters(draft) || hasClockFormulas(fields, relatedSchemas),
  );
  const zones = useTimeZones();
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
  function update(
    path: number[],
    replace: (node: FilterNode) => FilterNode | null,
  ) {
    function walk(node: FilterNode, at: number): FilterNode | null {
      if (at === path.length) return replace(node);
      if (node.kind !== "group") return node;
      return {
        ...node,
        rules: node.rules.flatMap((r, index) =>
          index === path[at]
            ? [walk(r, at + 1)].filter((r): r is FilterNode => r !== null)
            : [r],
        ),
      };
    }
    setDraft((previous) => walk(previous, 0) as FilterGroup);
    setDirty(true);
    setError("");
  }
  function patch(path: number[], values: Partial<Filter>) {
    update(path, (node) => ({ ...node, ...values }));
  }
  function condition(node: Filter & { kind: "condition" }, path: number[]) {
    const label = t(`Bedingung ${path.map((i) => i + 1).join(".")}`, `Condition ${path.map((i) => i + 1).join(".")}`);
    return (
      <div
        key={path.join(".")}
        role="group"
        aria-label={label}
        className="advanced-filter-condition"
      >
        <FilterConditionFields
          node={node}
          fields={fields}
          rows={partial ? null : rows}
          related={related}
          relatedSchemas={relatedSchemas}
          members={members}
          zones={zones}
          filterNow={filterNow}
          meName={rule ? null : undefined}
          patch={(values) => patch(path, values)}
          remove={
            <button
              className="icon-button"
              type="button"
              aria-label={t(`${label} entfernen`, `Remove ${label}`)}
              onClick={() => update(path, () => null)}
            >
              <Trash size={17} />
            </button>
          }
        />
      </div>
    );
  }
  function group(node: FilterGroup, path: number[] = []): ReactNode {
    const depth = path.length + 1,
      label = path.length
        ? t(`Filtergruppe ${path.map((i) => i + 1).join(".")}`, `Filter group ${path.map((i) => i + 1).join(".")}`)
        : rule
          ? t("Bedingungen", "Conditions")
          : t("Alle Filter", "All filters");
    return (
      <fieldset
        className="advanced-filter-group"
        aria-label={label}
        key={path.join(".")}
      >
        <legend>{label}</legend>
        <div className="filter-group-header">
          <label>
            {t("Verknüpfung der Bedingungen", "How conditions combine")}
            <Select
              aria-label={t(`${label}: Verknüpfung`, `${label}: combination`)}
              value={node.join}
              onChange={(e) =>
                update(path, (n) => ({
                  ...n,
                  join: e.target.value as "and" | "or",
                }))
              }
            >
              <option value="and">{t("Alle Bedingungen (UND)", "All conditions (AND)")}</option>
              <option value="or">{t("Mindestens eine (ODER)", "Any condition (OR)")}</option>
            </Select>
          </label>
          {path.length > 0 && (
            <button
              className="icon-button"
              type="button"
              aria-label={t(`${label} entfernen`, `Remove ${label}`)}
              onClick={() => update(path, () => null)}
            >
              <Trash size={17} />
            </button>
          )}
        </div>
        {node.rules.length === 0 && (
          <p className="muted">
            {rule && !path.length
              ? t("Ohne Bedingung ist die Eigenschaft in jedem Eintrag Pflicht.", "Without a condition the property is required in every record.")
              : t("Diese Gruppe enthält noch keine Bedingungen und schränkt die Ergebnisse nicht ein.", "This group has no conditions yet and does not limit the results.")}
          </p>
        )}
        {node.rules.map((rule, index) =>
          rule.kind === "group"
            ? group(rule, [...path, index])
            : condition(rule, [...path, index]),
        )}
        <div className="filter-group-actions">
          <button
            type="button"
            className="button compact"
            disabled={nodes >= MAX_FILTER_NODES}
            onClick={() =>
              update(path, (n) =>
                n.kind === "group"
                  ? {
                      ...n,
                      rules: [
                        ...n.rules,
                        newFilterCondition(fields, relatedSchemas),
                      ],
                    }
                  : n,
              )
            }
          >
            <Plus size={15} />
            {t("Bedingung hinzufügen", "Add condition")}
          </button>
          <button
            type="button"
            className="button compact"
            disabled={depth >= MAX_FILTER_DEPTH || nodes + 2 > MAX_FILTER_NODES}
            onClick={() =>
              update(path, (n) =>
                n.kind === "group"
                  ? {
                      ...n,
                      rules: [
                        ...n.rules,
                        {
                          kind: "group",
                          join: node.join === "and" ? "or" : "and",
                          rules: [newFilterCondition(fields, relatedSchemas)],
                        },
                      ],
                    }
                  : n,
              )
            }
          >
            <Plus size={15} />
            {t("Gruppe hinzufügen", "Add group")}
          </button>
        </div>
      </fieldset>
    );
  }
  return (
    <>
      <div className="advanced-filter-editor">
        <p className="muted">
          {rule
            ? t("Die Eigenschaft ist nur in Einträgen Pflicht, die zu diesen Bedingungen passen. Gespeichert wird mit der Eigenschaft.", "The property is required only in records that match these conditions. They are saved with the property.")
            : t("Bedingungen und Gruppen kombinieren. Änderungen werden mit „Anwenden“ gespeichert.", "Combine conditions and groups. Changes are saved with “Apply”.")}
        </p>
        <div className="filter-preview" role="status">
          {partial
            ? t(`${preview} von ${rows.length} geladenen Einträgen passen`, `${preview} of ${rows.length} loaded records match`)
            : rows.length === 1 ? t(`${preview} von 1 Eintrag passt`, `${preview} of 1 record matches`) : t(`${preview} von ${rows.length} Einträgen passen`, `${preview} of ${rows.length} records match`)} · {counted(t, "conditions", count)}
        </div>
        {stale && (
          <div className="filter-conflict" role="alert">
            {t("Die Ansicht wurde inzwischen geändert. Dein Entwurf bleibt erhalten. Lade vor dem Speichern den aktuellen Stand.", "The view was changed in the meantime. Your draft is kept. Load the current state before saving.")}
            <button
              type="button"
              className="button compact"
              onClick={() => {
                setDirty(false);
                setDraft(JSON.parse(remote));
                setBaseVersion(version);
                setError("");
              }}
            >
              {t("Entwurf verwerfen und neu laden", "Discard draft and reload")}
            </button>
          </div>
        )}
        <fieldset className="schema-settings" disabled={!editable || busy}>
          {group(draft)}
        </fieldset>
      </div>
      {/* Beside the content, not in it: then the buttons, and why they do not
          save, stay at the dialog's foot while a long filter scrolls
          (.modal > .modal-actions). */}
      <div className="modal-actions filter-editor-actions">
        {!draftValidation.success && (
          <p role="alert">
            {t("Bitte einen gültigen Zeitraum, eine Zeitzone und 1 bis 36.600 ganze Tage angeben.", "Please enter a valid period, a time zone and 1 to 36,600 whole days.")}
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <button
          type="button"
          className="button danger"
          disabled={!editable || busy || nodes === 1}
          onClick={() => {
            setDraft({ kind: "group", join: "and", rules: [] });
            setDirty(true);
          }}
        >
          {rule ? t("Alle Bedingungen entfernen", "Remove all conditions") : t("Alle Filter entfernen", "Remove all filters")}
        </button>
        <button type="button" className="button" onClick={onClose}>
          {editable ? t("Abbrechen", "Cancel") : t("Schließen", "Close")}
        </button>
        {editable && (
          <button
            type="button"
            className="button primary"
            disabled={busy || stale || !dirty || !draftValidation.success}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                const result = await onSave(withoutUnfinished(draft, draft), baseVersion);
                if (result) {
                  onClose();
                } else
                  setError(
                    t("Filter wurden nicht gespeichert. Dein Entwurf bleibt erhalten.", "Filters were not saved. Your draft is kept."),
                  );
              } catch (e) {
                setError(serverMessage((e as Error).message));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? t("Wird gespeichert …", "Saving …") : t("Anwenden", "Apply")}
          </button>
        )}
      </div>
    </>
  );
}
