"use client";
// Below the view tabs where a person may not change the view – reading mode,
// read-only rights (#1347): the view's saved filters as its baseline, the
// person's own filters as badges they edit and remove, and the view's
// ordering to look at. The badges are stored in the person's account
// (lib/personal-filters-server.ts); nobody else sees them.
import { useLayoutEffect, useRef, useState } from "react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import { MenuContent } from "./menu-sheet";
import { Funnel, FunnelSimple, Plus, X } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { ChipPopover } from "./chip-popover";
import { FilterConditionFields, useTimeZones } from "./database-filter-editor";
import { useFilterClock } from "./use-filter-clock";
import { FieldTypeIcon } from "./field-type-icon";
import { safeCollisionPadding } from "./safe-area";
import { browserZone } from "@/lib/date-values";
import { conditionReady, conditionTimeZone, effectiveFilterGroup, filterCount, hasRelativeFilters, operatorsFor } from "@/lib/database-filters";
import { filterChipText } from "@/lib/database-phone";
import { conditionOperators, recordNames } from "@/lib/rollup-records";
import { filterChipLabel } from "@/lib/view-toolbar";
import { MAX_PERSONAL_FILTERS, replacePersonalRule } from "@/lib/personal-filters";
import type { Field, Filter, FilterGroup, FilterNode, Row, User, View } from "@/lib/types";

export function PersonalFilterBar({
  view,
  fields,
  rows,
  related,
  relatedSchemas,
  members,
  personal,
  onChange,
  onAdvanced,
}: {
  view: View;
  fields: Field[];
  rows: Row[];
  related: Record<string, Row[]>;
  relatedSchemas?: Record<string, Field[]>;
  members: Pick<User, "id" | "name">[];
  // The person's filters; undefined where they cannot be kept (then only
  // the view's own filters show).
  personal?: FilterGroup;
  onChange?: (next: FilterGroup) => void;
  // The advanced editor for the nested group at `index` (null: a new one).
  onAdvanced?: (index: number | null) => void;
}) {
  const t = useT();
  const zones = useTimeZones();
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  // A property was picked: the focus goes to its new badge's panel, not
  // back to "Filter hinzufügen".
  const picked = useRef(false);
  // A filter was removed: its button is gone, the focus goes on to "Filter
  // hinzufügen" (as in components/relation-filter-bar.tsx).
  const addButton = useRef<HTMLButtonElement>(null),
    removed = useRef(false);
  useLayoutEffect(() => {
    if (removed.current) addButton.current?.focus({ preventScroll: true });
    removed.current = false;
  }, [personal]);
  const rules = personal?.rules || [];
  const filterNow = useFilterClock(!!personal && hasRelativeFilters(personal));
  const saved = filterChipLabel(view, t);
  const savedCount = filterCount(effectiveFilterGroup(view));
  const filterable = fields.filter((f) => operatorsFor(f).length > 0);
  const records = { fields, related, schemas: relatedSchemas, members };
  const add = (field: Field) => {
    if (!personal || !onChange) return;
    const op = conditionOperators(field, records)[0];
    const timeZone = conditionTimeZone({ op }, field, browserZone());
    const condition: FilterNode = { kind: "condition", field: field.id, op, value: "", ...(timeZone ? { timeZone } : {}) };
    picked.current = true;
    onChange({ kind: "group", join: "and", rules: [...rules, condition] });
    setOpenIndex(rules.length);
  };
  return (
    <div className="personal-filter-bar" role="group" aria-label={t("Filter", "Filters")}>
      {savedCount > 0 && (
        <span className="personal-filter-saved" title={t("Gespeichert mit der Ansicht", "Saved with the view")}>
          <Funnel size={13} aria-hidden />
          {t(`Ansicht: ${saved.label}`, `View: ${saved.label}`)}
        </span>
      )}
      {rules.map((rule, index) => {
        const remove = (text: string) => (
          <button
            type="button"
            className="icon-button personal-filter-remove"
            aria-label={t(`Filter „${text}“ entfernen`, `Remove filter “${text}”`)}
            title={t("Filter entfernen", "Remove filter")}
            onClick={() => {
              removed.current = true;
              onChange?.(replacePersonalRule(personal!, index, null));
            }}
          >
            <X size={12} aria-hidden />
          </button>
        );
        if (rule.kind === "group") {
          const count = filterCount(rule);
          const text = count === 1 ? t("Erweiterter Filter · 1 Bedingung", "Advanced filter · 1 condition") : t(`Erweiterter Filter · ${count} Bedingungen`, `Advanced filter · ${count} conditions`);
          return (
            <span key={index} className="personal-filter-badge">
              <button type="button" className="toolbar-chip active" onClick={() => onAdvanced?.(index)}>
                <FunnelSimple size={14} aria-hidden />
                <span className="toolbar-chip-text">{text}</span>
              </button>
              {remove(text)}
            </span>
          );
        }
        const condition = rule as Filter & { kind: "condition" };
        const label = filterChipText({ index, field: condition.field, condition }, fields, t, members, recordNames(condition.field, records, t));
        return (
          <span key={index} className="personal-filter-badge">
            <ChipPopover
              icon={<FieldTypeIcon field={fields.find((f) => f.id === condition.field) || { type: "text", ai: undefined }} />}
              label={label}
              name={t(`Filter bearbeiten: ${label}`, `Edit filter: ${label}`)}
              active
              panelLabel={t("Filter", "Filter||noun")}
              panelClassName="chip-popover-filter"
              open={openIndex === index}
              onOpenChange={(open) => {
                setOpenIndex(open ? index : null);
                // Closed without a value: no filter, so no badge either. The focus
                // goes on to "Filter hinzufügen" when it was in the badge (Tab
                // leads from the panel to its remove button).
                if (open || conditionReady(condition)) return;
                if (document.activeElement?.closest(".personal-filter-badge")) removed.current = true;
                onChange?.(replacePersonalRule(personal!, index, null));
              }}
            >
              <div className="chip-panel">
                <div className="chip-condition">
                  <FilterConditionFields
                    compact
                    node={condition}
                    fields={fields}
                    rows={rows}
                    related={related}
                    relatedSchemas={relatedSchemas}
                    members={members}
                    zones={zones}
                    filterNow={filterNow}
                    patch={(values) => onChange?.(replacePersonalRule(personal!, index, { ...condition, ...values }))}
                    remove={null}
                  />
                </div>
              </div>
            </ChipPopover>
            {remove(label)}
          </span>
        );
      })}
      {personal && onChange && rules.length < MAX_PERSONAL_FILTERS && (
        <Dropdown.Root modal={false}>
          <Dropdown.Trigger asChild>
            <button ref={addButton} type="button" className="text-button personal-filter-add">
              <Plus size={13} aria-hidden />
              {t("Filter hinzufügen", "Add filter")}
            </button>
          </Dropdown.Trigger>
          <Dropdown.Portal>
            <MenuContent
              collisionPadding={safeCollisionPadding()}
              className="dropdown personal-filter-menu"
              align="start"
              sideOffset={4}
              onCloseAutoFocus={(e) => {
                if (!picked.current) return;
                picked.current = false;
                e.preventDefault();
              }}
            >
              {filterable.map((field) => (
                <Dropdown.Item key={field.id} className="dropdown-item" onSelect={() => add(field)}>
                  <FieldTypeIcon field={field} />
                  <span>{field.name}</span>
                </Dropdown.Item>
              ))}
              <Dropdown.Separator className="dropdown-separator" />
              <Dropdown.Item className="dropdown-item" onSelect={() => onAdvanced?.(null)}>
                <FunnelSimple size={15} aria-hidden />
                {t("Erweiterter Filter", "Advanced filter")}
              </Dropdown.Item>
            </MenuContent>
          </Dropdown.Portal>
        </Dropdown.Root>
      )}
      {!personal && savedCount === 0 && (
        <span className="muted">{t("Keine Filter – alle Einträge werden gezeigt.", "No filters – all records are shown.")}</span>
      )}
    </div>
  );
}

// The view's ordering, to look at (it is the view's: changing it needs
// editing).
export function ViewSortLine({ view, fields }: { view: View; fields: Field[] }) {
  const t = useT();
  const name = (id: string) => fields.find((f) => f.id === id)?.name || t("gelöschte Eigenschaft", "deleted property");
  return (
    <div className="personal-filter-bar view-sort-line" role="status">
      {view.sorts.length ? (
        <>
          <span className="muted">{t("Sortiert nach", "Sorted by")}</span>
          {view.sorts.map((s, i) => (
            <span key={i} className="personal-filter-saved">
              {name(s.field)} {s.direction === "desc" ? "↓" : "↑"}
              <span className="sr-only">{s.direction === "desc" ? t("Absteigend", "Descending") : t("Aufsteigend", "Ascending")}</span>
            </span>
          ))}
        </>
      ) : (
        <span className="muted">{t("Noch keine Sortierung – die Einträge stehen in ihrer Reihenfolge.", "No sorting yet – the records keep their order.")}</span>
      )}
    </div>
  );
}
