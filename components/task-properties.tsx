"use client";
// The properties of a task record in My tasks (#820, lib/my-task-
// properties.ts): its values as the database's board cards show them –
// coloured options, related records as links, people with their avatars,
// dates, numbers, checkboxes – compact below the record's row or card. And
// "Eigenschaften": which ones each database's records show, per person.
// Every chip starts with the icon of its property's type (#1121), as in the
// table's column headers – except people (#1135): their avatars or initials
// say enough.
import type { ReactNode } from "react";
import { useT } from "./i18n";
import { PropertyChipIcon } from "./field-type-icon";
import { Avatar, PageIcon } from "./ui";
import { choiceChipClass } from "@/lib/option-colors";
import { formatFieldDate, formatFieldNumber, formatTimestamp, isTimestampType } from "@/lib/field-format";
import { pageLocationHash } from "@/lib/page-location";
import type { TaskPropertiesOfDatabase, TaskPropertyField, TaskPropertyValue } from "@/lib/my-task-properties";
import { shownPageIcon } from "@/lib/page-link-icons";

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
}: {
  // The properties shown for the record's database, in their order.
  fields: TaskPropertyField[];
  values: Record<string, TaskPropertyValue> | undefined;
  onOpen: (pageId: string, rowId: string) => void;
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
          <span className="relation-links">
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
                <span className="relation-name">{x.title || untitled}</span>
              </a>
            ))}
          </span>
        );
      case "people":
        return (
          <span className="person-cells">
            {v.values.slice(0, 3).map((p) => (
              <span key={p.id} className="person-cell">
                <Avatar name={p.name} userId={p.id} small />
                <span className="person-cell-name">{p.name}</span>
              </span>
            ))}
          </span>
        );
      case "checkbox":
        return (
          <span className="my-task-prop-check">{f.name}</span>
        );
      default:
        if (f.type === "date" || isTimestampType(f.type))
          return (
            <span className="date-cell">
              <span className="date-cell-text">{valueText(f, v, untitled)}</span>
            </span>
          );
        return <span className="my-task-prop-text">{valueText(f, v, untitled)}</span>;
    }
  };
  return (
    <span className="card-properties my-task-props">
      {shown.map((f) => {
        const v = values[f.id];
        const text = valueText(f, v, untitled);
        return (
          <span key={f.id} className="my-task-prop" title={`${f.name}: ${text}`} data-type={f.type}>
            {v.kind !== "people" && <PropertyChipIcon type={f.type} />}
            {v.kind !== "checkbox" && <span className="sr-only">{f.name}: </span>}
            {chip(f, v)}
          </span>
        );
      })}
    </span>
  );
}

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
    return <p className="muted my-tasks-props-note">{t("Keine Einträge aus Datenbanken in der Liste.", "No records from databases in the list.")}</p>;
  return (
    <div className="my-tasks-props-body">
      <p className="muted my-tasks-props-note">
        {t(
          "Welche Eigenschaften die Einträge jeder Datenbank hier zeigen – nur für dich. Ohne Auswahl die der Karten im Board der Datenbank.",
          "Which properties each database's records show here – only for you. Unless you choose, those of the cards on the database's board.",
        )}
      </p>
      {databases.map((d) => {
        const title = d.title || t("Ohne Titel", "Untitled");
        return (
          <fieldset key={d.databaseId} className="my-tasks-props-db" disabled={busy}>
            <legend>
              <PageIcon name={shownPageIcon(d.icon, "database")} size={14} />
              <span>{title}</span>
            </legend>
            {d.fields.length ? (
              d.fields.map((f) => {
                const on = d.shown.includes(f.id);
                return (
                  <label key={f.id} className="my-tasks-done">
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
              <p className="muted my-tasks-props-note">{t("Keine weiteren Eigenschaften", "No further properties")}</p>
            )}
            {d.custom && (
              <button type="button" className="text-button my-tasks-props-reset" onClick={() => onChange(d.databaseId, null)}>
                {t("Wie im Board", "As on the board")}
              </button>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}
