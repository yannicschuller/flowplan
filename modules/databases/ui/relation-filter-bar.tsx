"use client";
// The filter of a relation's picker (#1694, modules/databases/ui/cell-input.tsx
// RelationPicker): one small button below the search; then a chip per
// condition, "Add filter" and "Clear filter". The controls of a condition
// are those of the database's own filters. They open in the picker itself,
// not in a panel above it: a table cell would clip one, and the cell's
// editor, a record's panel and the sheet on phones each close when the focus
// or a press goes elsewhere. data-layer: Escape closes the controls only
// (modules/ui/ui/layer-host.ts). The settings of a relation show the same bar
// for the filter the picker opens with (#1709,
// modules/databases/ui/relation-default-filter.tsx).
import { useCallback, useId, useRef, useState, type KeyboardEvent } from "react";
import { CaretDown, Funnel, Plus, X } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { cn } from "@/modules/ui/cn";
import { api } from "@/modules/ui/ui/ui";
import { useLayoutSync } from "@/modules/ui/ui/effects";
import { useAbortableTask } from "@/modules/ui/ui/use-abortable-task";
import { FilterConditionFields, newFilterCondition, useTimeZones } from "./database-filter-editor";
import { FieldTypeIcon } from "./field-type-icon";
import { escapeForLayer } from "@/modules/ui/ui/layer-host";
import { ThisRecordContext } from "./this-record-context";
import { useFilterClock } from "./use-filter-clock";
import type { RelationFilterBarProps } from "./use-relation-filter";
import { hasRelativeFilters } from "@/modules/database-model/database-filters";
import { filterChipText } from "@/modules/database-model/database-phone";
import { ME_FILTER } from "@/modules/database-model/me-filter";
import { EMPTY_PERSONAL, MAX_PERSONAL_FILTERS, readyPersonal, replacePersonalRule } from "@/modules/database-model/personal-filters";
import { SLA_STATE_TEXT, SLA_STATES } from "@/modules/shared/sla-schema";
import type { MatchingAnswer } from "@/modules/database-model/relation-matching-schema";
import type { Filter } from "@/modules/shared/types";

type Titles = { id: string; title: string }[];
type Condition = Filter & { kind: "condition" };

// "Add filter" and "Clear filter": quiet beside the chips.
const QUIET = "text-button personal-filter-add h-(--control-sm) rounded-control px-1 text-sm text-muted-foreground hover:bg-hover hover:text-foreground pointer-coarse:h-(--control-touch)";

export function RelationFilterBar({ name, source, group, onChange, members, error, onRetry, search }: RelationFilterBarProps) {
  const t = useT();
  const zones = useTimeZones();
  const filterNow = useFilterClock(hasRelativeFilters(group));
  const panelId = useId();
  const [open, setOpen] = useState<number | null>(null);
  const panel = useRef<HTMLDivElement>(null),
    add = useRef<HTMLButtonElement>(null),
    chips = useRef<(HTMLButtonElement | null)[]>([]);
  const { fields, pageId } = source;
  // Only conditions here, no groups.
  const rules = group.rules.flatMap((rule): Condition[] => (rule.kind === "condition" ? [rule] : []));
  const condition = open === null ? undefined : rules[open];

  // Controls that open take the focus, controls that go hand it on: a cell's
  // editor closes once the focus has left it. `focusAddAt`: how many
  // conditions are left once "Add filter" takes it.
  const focusAddAt = useRef<number | null>(null);
  const count = rules.length;
  useLayoutSync(() => {
    if (open !== null) panel.current?.querySelector<HTMLElement>("select")?.focus({ preventScroll: true });
  }, [open]);
  useLayoutSync(() => {
    if (focusAddAt.current === count) add.current?.focus({ preventScroll: true });
    focusAddAt.current = null;
  }, [count]);

  // The records the linked database's own relations can hold, to choose from
  // (only read once a condition needs them).
  const [titles, setTitles] = useState<Record<string, Titles | "error">>({});
  const relation = fields.find((f) => f.id === condition?.field && f.type === "relation")?.id;
  const wanted = relation && !titles[relation] ? relation : undefined;
  const readTitles = useCallback(
    async (signal: AbortSignal) => {
      if (!wanted) return null;
      const answer = await api<MatchingAnswer>(`/api/pages/${pageId}/matching`, { relation: wanted }, {}, signal);
      return { [wanted]: answer.titles || [] };
    },
    [wanted, pageId],
  );
  useAbortableTask(readTitles, {
    onSuccess: (found) => {
      if (found) setTitles((all) => ({ ...all, ...found }));
    },
    onError: () => {
      if (wanted) setTitles((all) => ({ ...all, [wanted]: "error" }));
    },
  });
  const known = (field: string): Titles => {
    const found = titles[field];
    return Array.isArray(found) ? found : [];
  };
  const target = fields.find((f) => f.id === relation)?.relationPage;
  const related = relation && target ? { [target]: known(relation).map((r) => ({ id: r.id, cells: { title: r.title } })) } : {};

  function addCondition() {
    // The search already finds records by the title (the first property).
    onChange({ ...group, rules: [...rules, newFilterCondition([...fields.slice(1), fields[0]])] });
    setOpen(rules.length);
  }
  function remove(index: number) {
    focusAddAt.current = count - 1;
    setOpen((at) => (at === null || at === index ? null : at > index ? at - 1 : at));
    onChange(replacePersonalRule(group, index, null));
  }
  function done(focus: HTMLElement | null | undefined) {
    focus?.focus({ preventScroll: true });
    setOpen(null);
  }
  function panelKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.nativeEvent.isComposing) return;
    // Enter in a value: done, on with the records.
    if (e.key === "Enter" && !e.defaultPrevented && e.target instanceof HTMLInputElement && e.target.type !== "checkbox") {
      e.preventDefault();
      e.stopPropagation();
      done(search?.current ?? add.current);
      return;
    }
    // A select or date picker that only closed its own list keeps the controls.
    if (e.key !== "Escape" || (e.defaultPrevented && !escapeForLayer(e.nativeEvent))) return;
    e.preventDefault();
    e.stopPropagation();
    done(open === null ? null : chips.current[open]);
  }

  // A condition in words; one without its value yet says so.
  function label(rule: Condition, index: number) {
    const field = fields.find((f) => f.id === rule.field);
    if (field && !readyPersonal({ ...EMPTY_PERSONAL, rules: [rule] }).rules.length) return `${field.name}: …`;
    const nameOf = (value: string) => {
      if (value === ME_FILTER) return t("Ich", "Me");
      if (field?.type === "relation") return known(field.id).find((r) => r.id === value)?.title || t("Ohne Titel", "Untitled");
      const state = field?.type === "sla" ? SLA_STATES.find((s) => s === value) : undefined;
      return state && t(...SLA_STATE_TEXT[state]);
    };
    return filterChipText({ index, field: rule.field, condition: rule }, fields, t, members, nameOf);
  }

  return (
    <div className="relation-filter mt-1 text-sm" role="group" aria-label={t(`${name}: Filter`, `${name}: filter`)}>
      <div className="relation-filter-chips flex flex-wrap items-center gap-1.5">
        {rules.map((rule, index) => {
          const text = label(rule, index);
          return (
            <span key={index} className="personal-filter-badge">
              <button
                ref={(el) => {
                  chips.current[index] = el;
                }}
                type="button"
                className={cn("toolbar-chip active min-w-0 pointer-coarse:min-h-(--control-touch)", open === index && "open")}
                aria-label={t(`Filter bearbeiten: ${text}`, `Edit filter: ${text}`)}
                aria-expanded={open === index}
                aria-controls={open === index ? panelId : undefined}
                onClick={() => setOpen(open === index ? null : index)}
              >
                <FieldTypeIcon field={fields.find((f) => f.id === rule.field) || { type: "text", ai: undefined }} />
                <span className="toolbar-chip-text">{text}</span>
                <CaretDown size={11} className="toolbar-chip-caret" aria-hidden />
              </button>
              <button
                type="button"
                className="icon-button personal-filter-remove pointer-coarse:size-(--control-touch)"
                aria-label={t(`Filter ${index + 1} entfernen`, `Remove filter ${index + 1}`)}
                title={t("Filter entfernen", "Remove filter")}
                onClick={() => remove(index)}
              >
                <X size={12} aria-hidden />
              </button>
            </span>
          );
        })}
        {rules.length < MAX_PERSONAL_FILTERS && (
          <button ref={add} type="button" className={QUIET} onClick={addCondition}>
            {rules.length ? <Plus size={13} aria-hidden /> : <Funnel size={13} aria-hidden />}
            {rules.length ? t("Filter hinzufügen", "Add filter") : t("Filtern", "Filter")}
          </button>
        )}
        {rules.length > 0 && (
          <button
            type="button"
            className={QUIET}
            onClick={() => {
              focusAddAt.current = 0;
              setOpen(null);
              onChange(EMPTY_PERSONAL);
            }}
          >
            {t("Filter aufheben", "Clear filter")}
          </button>
        )}
      </div>
      {condition && open !== null && (
        // As many controls side by side as fit: a table cell is narrow.
        <div
          ref={panel}
          key={open}
          id={panelId}
          className="relation-filter-panel mt-2 mb-1 display-grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2 [&_.filter-field]:block [&_.filter-field]:min-w-0 [&_.filter-values]:max-h-30 [&_.fp-select]:w-full [&_.fp-select]:min-w-0 [&_.relative-filter-options]:bg-transparent [&_.relative-filter-options]:p-0 [&_input:not([type=checkbox])]:w-full [&_input:not([type=checkbox])]:min-w-0 [&_label]:m-0 [&_label]:text-sm"
          role="group"
          aria-label={t(`Filter bearbeiten: ${label(condition, open)}`, `Edit filter: ${label(condition, open)}`)}
          data-layer=""
          onKeyDown={panelKey}
        >
          {/* "This record" belongs to a view's saved filters, not here. */}
          <ThisRecordContext.Provider value={null}>
            <FilterConditionFields
              compact
              node={condition}
              fields={fields}
              related={related}
              members={members}
              zones={zones}
              filterNow={filterNow}
              meName={t("Ich", "Me")}
              patch={(values) => onChange(replacePersonalRule(group, open, { ...condition, ...values }))}
              remove={null}
            />
          </ThisRecordContext.Provider>
          {relation && !Array.isArray(titles[relation]) && (
            <p className="muted col-span-full m-0" role="status">
              {titles[relation] === "error" ? t("Die Einträge konnten nicht geladen werden.", "The records could not be loaded.") : t("Einträge werden geladen …", "Loading records …")}
            </p>
          )}
        </div>
      )}
      {error && (
        <p className="error field-error" role="alert">
          {t("Der Filter wirkt gerade nicht, alle Einträge werden gezeigt.", "The filter is not applied right now, all records are shown.")} {error}{" "}
          <button type="button" className="text-button" onClick={onRetry}>
            {t("Erneut versuchen", "Try again")}
          </button>
        </p>
      )}
    </div>
  );
}
