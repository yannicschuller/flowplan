"use client";
// The properties of a task record in My tasks (#820, modules/tasks/my-task-
// properties.ts): its values as the database's board cards show them –
// coloured options, related records as links, people with their avatars,
// dates, numbers, checkboxes – compact below the record's row or card. And
// "Eigenschaften": which ones each database's records show, per person.
// Every chip starts with the icon of its property's type (#1121), as in the
// table's column headers – except people (#1135): their avatars or initials
// say enough.
import type { ReactNode } from "react";
import { useT } from "@/modules/i18n/ui/i18n";
import { PropertyChipIcon } from "@/modules/databases/ui/field-type-icon";
import { Avatar, PageIcon } from "@/modules/ui/ui/ui";
import { choiceChipClass } from "@/modules/database-model/option-colors";
import { formatFieldDate, formatFieldNumber, formatTimestamp, isTimestampType } from "@/modules/database-model/field-format";
import { pageLocationHash } from "@/modules/ui/page-location";
import type { TaskPropertiesOfDatabase, TaskPropertyField, TaskPropertyValue } from "@/modules/tasks/my-task-properties";
import { shownPageIcon } from "@/modules/document-model/page-link-icons";
import { DONE_LABEL } from "./task-classes";

// A value as words (the chip's title and for screen readers).
function valueText(f: TaskPropertyField, v: TaskPropertyValue, untitled: string): string {
  switch (v.kind) {
    case "options":
      return v.values.map((x) => x.text).join(", ");
    case "records":
      return v.values.map((x) => x.title || untitled).join(", ");
    case "people":
      return v.values.map((x) => x.name).join(", ");
    case "number":
      return formatFieldNumber(v.value, f);
    case "checkbox":
      return "✓";
    default:
      if (f.type === "date") return formatFieldDate(v.value, f);
      if (isTimestampType(f.type)) return formatTimestamp(v.value, f);
      return v.value;
  }
}

export function TaskPropertyChips({
  fields,
  values,
  onOpen,
  card = false,
}: {
  // The properties shown for the record's database, in their order.
  fields: TaskPropertyField[];
  values: Record<string, TaskPropertyValue> | undefined;
  onOpen: (pageId: string, rowId: string) => void;
  // On a card of the board (below its source, a row of their own).
  card?: boolean;
}) {
  const t = useT();
  if (!values) return null;
  const untitled = t("Ohne Titel", "Untitled");
  const shown = fields.filter((f) => values[f.id]);
  if (!shown.length) return null;
  const chip = (f: TaskPropertyField, v: TaskPropertyValue): ReactNode => {
    switch (v.kind) {
      case "options":
        return (
          <span className="tags">
            {v.values.map((x, i) => (
              <span key={x.text + i} className={choiceChipClass({ type: "select", optionColors: x.color ? { [x.text]: x.color } : undefined }, x.text)}>
                {x.text}
              </span>
            ))}
          </span>
        );
      case "records":
        return (
          <span className="relation-links inline-flex flex-wrap gap-y-fixed-4 gap-x-fixed-8">
            {v.values.map((x) => (
              <a
                key={x.rowId}
                href={pageLocationHash({ pageId: x.pageId, rowId: x.rowId })}
                className={x.icon ? "relation-with-icon" : undefined}
                onClick={(e) => {
                  // Ctrl/⌘- and middle clicks keep the link.
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                  e.preventDefault();
                  onOpen(x.pageId, x.rowId);
                }}
              >
                {x.icon && <PageIcon name={x.icon} size={13} className="relation-icon" />}
                {x.title || untitled}
              </a>
            ))}
          </span>
        );
      case "people":
        return (
          <span className="person-cells inline-flex flex-wrap items-center gap-y-fixed-4 gap-x-fixed-10 min-w-0 max-w-full">
            {v.values.slice(0, 3).map((p) => (
              <span key={p.id} className="person-cell">
                <Avatar name={p.name} userId={p.id} small />
                {p.name}
              </span>
            ))}
          </span>
        );
      case "checkbox":
        return (
          <span className="inline-flex items-center gap-1.25">{f.name}</span>
        );
      default:
        if (f.type === "date" || isTimestampType(f.type))
          return (
            <span className="date-cell inline-flex items-center gap-fixed-5 text-sm">
              <span className="date-cell-text">{valueText(f, v, untitled)}</span>
            </span>
          );
        return <span className="block max-w-55 overflow-hidden text-ellipsis whitespace-nowrap">{valueText(f, v, untitled)}</span>;
    }
  };
  return (
    <span className={`card-properties my-task-props col-[2/-1] min-w-0 gap-x-2 gap-y-1 text-sm text-secondary-text ${card ? " flex mt-1.5 pl-6" : ""}`}>
      {shown.map((f) => {
        const v = values[f.id];
        const text = valueText(f, v, untitled);
        return (
          <span key={f.id} className="my-task-prop inline-flex items-center gap-1 min-w-0 max-w-full [&_.tag:not(.tag-choice)]:text-xs [&>.chip-type-icon]:text-muted-foreground [&>.chip-type-icon]:opacity-100" title={`${f.name}: ${text}`} data-type={f.type}>
            {v.kind !== "people" && <PropertyChipIcon type={f.type} />}
            {v.kind !== "checkbox" && <span className="sr-only">{f.name}: </span>}
            {chip(f, v)}
          </span>
        );
      })}
    </span>
  );
}

const NOTE = "muted m-0 text-sm [.modal_&]:text-md";

// "Eigenschaften": per database the properties its records show here.
export function TaskPropertiesPicker({
  databases,
  busy,
  onChange,
}: {
  databases: TaskPropertiesOfDatabase[];
  busy: boolean;
  // `fields` null: back to the board's choice.
  onChange: (databaseId: string, fields: string[] | null) => void;
}) {
  const t = useT();
  if (!databases.length)
    return <p className={NOTE}>{t("Keine Einträge aus Datenbanken in der Liste.", "No records from databases in the list.")}</p>;
  return (
    <div className="my-tasks-props-body display-grid gap-3.5">
      <p className={NOTE}>
        {t(
          "Welche Eigenschaften die Einträge jeder Datenbank hier zeigen – nur für dich. Ohne Auswahl die der Karten im Board der Datenbank.",
          "Which properties each database's records show here – only for you. Unless you choose, those of the cards on the database's board.",
        )}
      </p>
      {databases.map((d) => {
        const title = d.title || t("Ohne Titel", "Untitled");
        return (
          <fieldset key={d.databaseId} className="display-grid gap-2 min-w-0 m-0 p-0 [border:0]" disabled={busy}>
            <legend className="inline-flex items-center gap-1.5 mb-2 p-0 font-semibold">
              <PageIcon name={shownPageIcon(d.icon, "database")} size={14} />
              <span>{title}</span>
            </legend>
            {d.fields.length ? (
              d.fields.map((f) => {
                const on = d.shown.includes(f.id);
                return (
                  <label key={f.id} className={DONE_LABEL}>
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() =>
                        onChange(
                          d.databaseId,
                          d.fields.filter((x) => (x.id === f.id ? !on : d.shown.includes(x.id))).map((x) => x.id),
                        )
                      }
                    />
                    {f.name}
                  </label>
                );
              })
            ) : (
              <p className={NOTE}>{t("Keine weiteren Eigenschaften", "No further properties")}</p>
            )}
            {d.custom && (
              <button type="button" className="text-button [justify-self:start] m-0" onClick={() => onChange(d.databaseId, null)}>
                {t("Wie im Board", "As on the board")}
              </button>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}
