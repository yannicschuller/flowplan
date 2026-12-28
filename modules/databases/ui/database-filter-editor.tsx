"use client";
import { databaseError } from "./database-action";
import { NumberTextInput } from "@/modules/database-model/ui/number-text-input";
import { SLA_STATES, SLA_STATE_TEXT } from "@/modules/shared/sla-schema";
import { useThisRecord } from "./this-record-context";
import { offersThisRecord, resolveThisRecord, THIS_RECORD, usesToken } from "@/modules/database-model/this-record";
import { ME_FILTER } from "@/modules/database-model/me-filter";
import { choiceChipClass, optionColor } from "@/modules/database-model/option-colors";
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { DateField } from "@/modules/ui/ui/date-picker";
import { useMemo, useState, type ReactNode } from "react";
import {
  isRelativeOperator,
  relativeDateNames,
  relativeWindowLabel,
} from "@/modules/database-model/relative-dates";
import { useFilterClock } from "./use-filter-clock";
import { isDateValueType } from "@/modules/database-model/date-field-types";
import { browserZone } from "@/modules/shared/date-values";
import { hasClockFormulas } from "@/modules/shared/formula";
import { Plus, Trash } from "@phosphor-icons/react";
import {
  conditionTimeZone,
  effectiveFilterGroup,
  filterCount,
  filterGroupSchema,
  filterNodeCount,
  hasRelativeFilters,
  isZonedDateCondition,
  MAX_FILTER_DEPTH,
  MAX_FILTER_NODES,
  operatorNames,
  operatorsFor,
  multiValueOperators,
  valuelessOperators,
  withoutUnfinished,
} from "@/modules/database-model/database-filters";
import { cellText, queryRows } from "@/modules/database-model/database";
import type {
  Field,
  Filter,
  FilterGroup,
  FilterNode,
  Row,
  MemberProfile,
  View,
} from "@/modules/shared/types";
// A fresh condition on the first property (or the one named), with its first
// operator.
export function newFilterCondition(fields: Field[], fieldId?: string): Filter & { kind: "condition" } {
  const field = fields.find((f) => f.id === fieldId) ?? fields[0],
    op = operatorsFor(field)[0],
    timeZone = conditionTimeZone({ op }, field, browserZone());
  return {
    kind: "condition",
    field: field.id,
    op,
    value: "",
    ...(!!timeZone && { timeZone }),
  };
}
// "Add filter" in a column header's menu (#1793): the filters open with one
// more condition, on that column.
export function withStartCondition(group: FilterGroup, fields: Field[], start?: string): FilterGroup {
  if (!start || filterNodeCount(group) >= MAX_FILTER_NODES) return group;
  return { ...group, rules: [...group.rules, newFilterCondition(fields, start)] };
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
  related,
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
  related: Record<string, Pick<Row, "id" | "cells">[]>;
  members: Pick<MemberProfile, "id" | "name">[];
  zones: string[];
  filterNow: number;
  patch: (values: Partial<Filter>) => void;
  remove?: ReactNode;
  compact?: boolean;
  // How "Me" is offered where no view is saved (the relation picker).
  meName?: string;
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
    zoned = isZonedDateCondition(node, field),
    isEmpty = valuelessOperators.has(node.op),
    multi = multiValueOperators.has(node.op),
    operators = operatorsFor(field);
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
    field?.type === "relation"
      ? [
          ...selfChoice,
          ...(related[field.relationPage || ""] || []).map((r) => ({
            value: r.id,
            name: cellText(r.cells.title) || t("Ohne Titel", "Untitled"),
          })),
        ]
      : field && ["select", "multiselect"].includes(field.type)
        ? (field.options || []).map((value) => ({ value, name: value }))
        : field && ["person", "created_by", "updated_by"].includes(field.type)
          ? [{ value: ME_FILTER, name: meName ?? t("Ich (wer die Ansicht ansieht)", "Me (whoever views it)") }, ...members.map((m) => ({ value: m.id, name: m.name }))]
          : field?.type === "checkbox"
            ? [
                { value: "true", name: t("Abgehakt", "Checked") },
                { value: "false", name: t("Nicht abgehakt", "Not checked") },
              ]
            : field?.type === "sla"
              ? SLA_STATES.map((value) => ({ value, name: t(...SLA_STATE_TEXT[value]) }))
              : null;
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
              op: operatorsFor(f)[0],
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
          {fields.map((f) => (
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
            const op = [node.op, ...operators].find((value) => value === e.target.value);
            if (!op) return;
            patch({
              op,
              values: multiValueOperators.has(op)
                ? node.values || (node.value ? [node.value] : [])
                : undefined,
              to: op === "between" ? node.to || "" : undefined,
              ...(isRelativeOperator(op)
                ? {
                    value: isRelativeOperator(node.op) ? node.value : "today",
                  }
                : isRelativeOperator(node.op)
                  ? { value: "", days: undefined }
                  : {}),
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
            className="filter-values flex flex-wrap gap-[theme(--spacing-fixed-4)_theme(--spacing-fixed-12)] overflow-auto"
            role="group"
            aria-label={t("Filterwerte", "Filter values")}
          >
            {choices.map((c) => (
              <label className="checkbox-label" key={c.value}>
                <input
                  type="checkbox"
                  checked={!!node.values?.includes(c.value)}
                  onChange={(e) =>
                    patch({
                      values: e.target.checked
                        ? [...(node.values || []), c.value]
                        : (node.values || []).filter((v) => v !== c.value),
                    })
                  }
                />
                {field && optionColor(field, c.value) ? <span className={choiceChipClass(field, c.value)}>{c.name}</span> : c.name}
              </label>
            ))}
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
            {node.value && !choices.some((c) => c.value === node.value) && (
              <option value={node.value}>{t("Nicht verfügbar", "Not available")}</option>
            )}
            {choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.name}
              </option>
            ))}
          </Select>
        ) : (field && isDateValueType(field.type)) ||
          ["before", "after", "on_or_before", "on_or_after"].includes(node.op) ? (
          // The shared date picker (#1137); for "between" on a date it
          // picks both ends at once.
          <DateField
            label={t("Filterwert", "Filter value")}
            value={node.value || ""}
            disabled={isEmpty}
            onChange={(value) => patch({ value })}
            range={
              node.op === "between" && field && isDateValueType(field.type)
                ? { from: node.value || "", to: node.to || "", onChange: (value, to) => patch({ value, to }) }
                : null
            }
          />
        ) : field?.type === "number" ? (
          // A decimal comma counts whatever the browser's language (#1411).
          <NumberTextInput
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
          field && isDateValueType(field.type) ? (
            <DateField
              label={t("Filterwert bis", "Filter value to")}
              value={node.to || ""}
              onChange={(to) => patch({ to })}
              range={{ from: node.value || "", to: node.to || "", onChange: (value, to) => patch({ value, to }) }}
            />
          ) : (
            <NumberTextInput aria-label={t("Filterwert bis", "Filter value to")} value={node.to || ""} onValue={(n) => patch({ to: n === null ? "" : String(n) })} />
          ),
        )}
      {remove}
      {(isRelativeOperator(node.op) || zoned) && (
        <div className="relative-filter-options p-[theme(--spacing-fixed-8)_theme(--spacing-fixed-10)] [background:var(--surface)] rounded-[theme(--spacing-fixed-5)] flex gap-fixed-10 flex-wrap min-w-[0]">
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
          {isRelativeOperator(node.op) ? (
            <p className="muted">
              {relativeWindowLabel(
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
export default function DatabaseFilterEditor<SaveResult>({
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
  me,
  start,
}: {
  view: View;
  version: number;
  fields: Field[];
  rows: Row[];
  related: Record<string, Row[]>;
  relatedSchemas?: Record<string, Field[]>;
  members: MemberProfile[];
  editable: boolean;
  onSave: (group: FilterGroup, version: number) => Promise<SaveResult>;
  onClose: () => void;
  // The reader: "Ich" in person filters (modules/database-model/me-filter.ts).
  me?: string;
  // Opens with a new condition on this property (#1793).
  start?: string;
}) {
  const t = useT();
  const [edit, setEdit] = useState<{ draft: FilterGroup; version: number } | null>(() =>
    start ? { draft: withStartCondition(effectiveFilterGroup(view), fields, start), version } : null,
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const remote = JSON.stringify(effectiveFilterGroup(view));
  const saved: FilterGroup = useMemo<FilterGroup>(() => JSON.parse(remote), [remote]);
  const draft = edit?.draft ?? saved;
  const baseVersion = edit?.version ?? version;
  const stale = version !== baseVersion;
  const draftValidation = filterGroupSchema.safeParse(draft);
  const count = filterCount(draft),
    nodes = filterNodeCount(draft);
  const filterNow = useFilterClock(
    hasRelativeFilters(draft) || hasClockFormulas(fields, relatedSchemas),
  );
  const zones = useTimeZones();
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
    setEdit((previous) => {
      const group = walk(previous?.draft ?? saved, 0);
      if (group?.kind !== "group") return previous;
      return { draft: group, version: previous?.version ?? version };
    });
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
        className="advanced-filter-condition display-grid gap-fixed-8 [align-items:end] m-[theme(--spacing-fixed-12)_0]"
      >
        <FilterConditionFields
          node={node}
          fields={fields}
          related={related}
          members={members}
          zones={zones}
          filterNow={filterNow}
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
        : t("Alle Filter", "All filters");
    return (
      <fieldset
        className="advanced-filter-group min-w-[0]"
        aria-label={label}
        key={path.join(".")}
      >
        <legend>{label}</legend>
        <div className="filter-group-header flex items-end gap-fixed-8">
          <label>
            {t("Verknüpfung", "Link")}
            <Select
              aria-label={t(`${label}: Verknüpfung`, `${label}: combination`)}
              value={node.join}
              onChange={(e) => {
                const join = e.target.value;
                if (join === "and" || join === "or") update(path, (n) => ({ ...n, join }));
              }}
            >
              <option value="and">{t("UND – alle Bedingungen", "AND – all conditions")}</option>
              <option value="or">{t("ODER – mindestens eine", "OR – at least one")}</option>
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
            {t("Diese Gruppe enthält noch keine Bedingungen und schränkt die Ergebnisse nicht ein.", "This group has no conditions yet and does not limit the results.")}
          </p>
        )}
        {node.rules.map((rule, index) =>
          rule.kind === "group"
            ? group(rule, [...path, index])
            : condition(rule, [...path, index]),
        )}
        <div className="filter-group-actions flex gap-fixed-8 mt-fixed-12">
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
                        newFilterCondition(fields),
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
                          rules: [newFilterCondition(fields)],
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
    <div className="advanced-filter-editor min-w-[0]">
      <p className="muted">
        {t("Bedingungen und Gruppen kombinieren. Änderungen werden mit „Anwenden“ gespeichert.", "Combine conditions and groups. Changes are saved with “Apply”.")}
      </p>
      <div className="filter-preview p-[theme(--spacing-fixed-10)_theme(--spacing-fixed-12)] [background:var(--blue-light)] rounded-[theme(--spacing-fixed-6)] text-primary" role="status">
        {preview} {t("von", "of")}{" "}{rows.length} {t("Einträgen passen ·", "records match ·")}{" "}{count} {t("Bedingungen", "Conditions")}
      </div>
      {stale && (
        <div className="filter-conflict p-fixed-12 m-[theme(--spacing-fixed-12)_0]" role="alert">
          {t("Die Ansicht wurde inzwischen geändert. Dein Entwurf bleibt erhalten. Lade vor dem Speichern den aktuellen Stand.", "The view was changed in the meantime. Your draft is kept. Load the current state before saving.")}
          <button
            type="button"
            className="button compact"
            onClick={() => {
              setEdit(null);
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
      {!draftValidation.success && (
        <p role="alert">
          {t("Bitte einen gültigen Zeitraum, eine Zeitzone und 1 bis 36.600 ganze Tage angeben.", "Please enter a valid period, a time zone and 1 to 36,600 whole days.")}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="modal-actions">
        <button
          type="button"
          className="button danger"
          disabled={!editable || busy || nodes === 1}
          onClick={() => {
            setEdit({ draft: { kind: "group", join: "and", rules: [] }, version: baseVersion });
          }}
        >
          {t("Alle Filter entfernen", "Remove all filters")}
        </button>
        <button type="button" className="button" onClick={onClose}>
          {editable ? t("Abbrechen", "Cancel") : t("Schließen", "Close")}
        </button>
        {editable && (
          <button
            type="button"
            className="button primary"
            disabled={busy || stale || !edit || !draftValidation.success}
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
                setError(databaseError(e));
              }
              setBusy(false);
            }}
          >
            {busy ? t("Wird gespeichert …", "Saving …") : t("Anwenden", "Apply")}
          </button>
        )}
      </div>
    </div>
  );
}
