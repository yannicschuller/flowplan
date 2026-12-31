"use client";
// "Pflichtfeld" in a property's settings (#443, lib/field-required.ts) and
// the mark of a required property that has no value yet.
// "Nur wenn …" (#1953): the conditions it depends on, in the filter editor
// of the views.
import { useState } from "react";
import { Funnel, WarningCircle } from "@phosphor-icons/react";
import { canBeRequired, conditionFields, isConditional, missingCount } from "@/lib/field-required";
import { cellText } from "@/lib/cell-text";
import { filterCount } from "@/lib/database-filters";
import { filterChipText } from "@/lib/database-phone";
import { cleanDefault } from "@/lib/field-defaults";
import type { Field, FilterGroup, Row, User, View } from "@/lib/types";
import DatabaseFilterEditor from "./database-filter-editor";
import { useT } from "./i18n";
import { SettingsBlock, SettingsGroup, SettingsRow, SettingsToggle } from "./settings-dialog";
import { ThisRecordContext } from "./this-record-context";
import { Modal } from "./ui";

export function FieldRequiredEditor({
  draft,
  fields,
  rows,
  related,
  relatedSchemas,
  members,
  disabled,
  onChange,
  onConditions,
}: {
  draft: Field;
  // The database's properties, for the conditions.
  fields: Field[];
  rows: Row[];
  related: Record<string, Row[]>;
  relatedSchemas?: Record<string, Field[]>;
  members: User[];
  disabled: boolean;
  onChange: (required: boolean) => void;
  onConditions: (group: FilterGroup | null) => void;
}) {
  const t = useT();
  if (!canBeRequired(draft)) return null;
  const on = !!draft.required;
  // Records already empty stay so (no migration); the switch says how many.
  const empty = on ? missingCount(draft, rows, fields) : 0;
  const hasDefault = !!cleanDefault(draft);
  return (
    <SettingsGroup
      className="field-required"
      title={t("Pflichtfeld", "Required")}
    >
      <SettingsToggle
        role="switch"
        label={t("Darf nicht leer sein", "Cannot be empty")}
        hint={
          hasDefault
            ? t("Neue Einträge bekommen den Standardwert; leeren lässt sich der Wert nicht.", "New records get the default value; the value cannot be cleared.")
            : draft.type === "select"
              ? t("Neue Einträge ohne eigenen Wert bekommen die erste Option; leeren lässt sich der Wert nicht.", "New records without a value of their own get the first option; the value cannot be cleared.")
              : t("Neue Einträge ohne Wert werden als fehlend markiert; leeren lässt sich der Wert nicht.", "New records without a value are marked as missing; the value cannot be cleared.")
        }
        checked={on}
        disabled={disabled}
        onChange={onChange}
      />
      {on && (
        <RequiredWhen draft={draft} fields={fields} rows={rows} related={related} relatedSchemas={relatedSchemas} members={members} disabled={disabled} onConditions={onConditions} />
      )}
      {empty > 0 && (
        <SettingsBlock>
          <p className="field-required-notice" role="status">
            <WarningCircle size={14} weight="fill" aria-hidden />
            {empty === 1
              ? t("1 Eintrag hat noch keinen Wert.", "1 record has no value yet.")
              : t(`${empty} Einträge haben noch keinen Wert.`, `${empty} records have no value yet.`)}
          </p>
        </SettingsBlock>
      )}
    </SettingsGroup>
  );
}

// The conditions: one line that opens the editor while there are none, else
// what they say with "Bearbeiten".
function RequiredWhen({
  draft,
  fields,
  rows,
  related,
  relatedSchemas,
  members,
  disabled,
  onConditions,
}: Omit<Parameters<typeof FieldRequiredEditor>[0], "onChange">) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const offered = conditionFields(draft, fields);
  const group: FilterGroup = draft.requiredWhen ?? { kind: "group", join: "and", rules: [] };
  const conditional = isConditional(draft);
  const name = draft.name.trim() || t("Neue Eigenschaft", "New property");
  if (!offered.length && !conditional) return null;
  // Most rules look at a select; the first condition starts there.
  const start = conditional ? undefined : (offered.find((f) => f.type === "select") ?? offered.at(-1))?.id;
  const words = (node: FilterGroup): string =>
    node.rules
      .filter((rule) => filterCount(rule) > 0)
      .map((rule) => {
        if (rule.kind === "group") return filterCount(rule) > 1 ? `(${words(rule)})` : words(rule);
        const target = fields.find((f) => f.id === rule.field);
        const record = (value: string) =>
          target?.type === "relation" ? cellText(related[target.relationPage || ""]?.find((r) => r.id === value)?.cells[relatedSchemas?.[target.relationPage || ""]?.[0]?.id ?? "title"]) || t("Ohne Titel", "Untitled") : undefined;
        return filterChipText({ index: 0, field: rule.field, condition: rule }, fields, t, members, record);
      })
      .join(node.join === "and" ? t(" und ", " and ") : t(" oder ", " or "));
  return (
    <>
      {conditional ? (
        <SettingsRow label={t("Nur wenn", "Only if")} hint={words(group)} inline>
          <button type="button" className="button compact" disabled={disabled} aria-label={t("Bedingungen bearbeiten", "Edit conditions")} onClick={() => setOpen(true)}>
            {t("Bearbeiten", "Edit")}
          </button>
        </SettingsRow>
      ) : (
        <SettingsBlock>
          <button type="button" className="text-button" disabled={disabled} onClick={() => setOpen(true)}>
            <Funnel size={14} aria-hidden />
            {t("Nur wenn …", "Only if …")}
          </button>
        </SettingsBlock>
      )}
      <Modal sheet open={open} onClose={() => setOpen(false)} title={t(`„${name}“ ist Pflicht, wenn …`, `“${name}” is required if …`)} wide dirty={unsaved}>
        {open && (
          // "This record" belongs to a view's filters, not here.
          <ThisRecordContext.Provider value={null}>
            <DatabaseFilterEditor
              rule
              view={{ id: draft.id, name: draft.name, type: "table", filters: [], sorts: [], filterGroup: group } as View}
              version={0}
              fields={offered}
              rows={rows}
              related={related}
              relatedSchemas={relatedSchemas}
              members={members}
              editable={!disabled}
              start={start}
              onClose={() => setOpen(false)}
              onDirty={setUnsaved}
              onSave={async (next) => {
                onConditions(filterCount(next) ? next : null);
                return true;
              }}
            />
          </ThisRecordContext.Provider>
        )}
      </Modal>
    </>
  );
}

// An empty required property: a small mark with its meaning for screen
// readers (and as a tooltip); `label` shows the words next to it.
export function RequiredMissing({ label = false }: { label?: boolean }) {
  const t = useT();
  const text = t("Wert fehlt (Pflichtfeld)", "Value missing (required)");
  return (
    <span className="required-missing" title={text}>
      <WarningCircle size={14} weight="fill" aria-hidden />
      {label ? <span>{text}</span> : <span className="sr-only">{text}</span>}
    </span>
  );
}
// The asterisk after a required property's name.
export function RequiredMark() {
  const t = useT();
  return (
    <span className="required-mark" title={t("Pflichtfeld", "Required")}>
      <span aria-hidden>*</span>
      <span className="sr-only">{t("Pflichtfeld", "Required")}</span>
    </span>
  );
}
