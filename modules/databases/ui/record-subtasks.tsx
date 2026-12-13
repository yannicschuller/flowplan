"use client";
import type { Hosts } from "@/modules/ui/host-slots";
import { useState } from "react";
import { Plus, TreeStructure } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { cellText } from "@/modules/shared/cell-text";
import { pageLocationHash } from "@/modules/ui/page-location";
import { doneRule, isDone } from "@/modules/database-model/database-settings-schema";
import { parseTitleInput, titleDisplayText } from "@/modules/database-model/title-input";
import type { Database, Field, Row } from "@/modules/shared/types";

// The subtasks of a record (records whose parent it is), with their state
// and a field to add one; plus the record it belongs to.
export function RecordSubtasks({
  pageId,
  row,
  rows,
  database,
  parent,
  editable,
  act,
}: {
  pageId: string;
  row: Row;
  rows: Row[];
  database: Database;
  parent: Field;
  editable: boolean;
  act: Parameters<Hosts["databaseView"]["default"]>[0]["mutate"];
}) {
  const t = useT();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const titleField = database.fields[0];
  // A title of another type than text (#529) reads as in the table.
  const titleOf = (r: Row) => titleDisplayText(titleField, r.cells[titleField.id]) || t("Ohne Titel", "Untitled");
  const rule = doneRule(database.fields, database.settings);
  const parentOf = (r: Row) => {
    const ids = r.cells[parent.id];
    return Array.isArray(ids) ? ids[0] : undefined;
  };
  const children = rows.filter((r) => parentOf(r) === row.id);
  const above = rows.find((r) => r.id === parentOf(row));
  const finished = children.filter((c) => isDone(rule, c.cells)).length;
  if (!children.length && !editable && !above) return null;
  const link = (r: Row) => pageLocationHash({ pageId, rowId: r.id });
  return (
    <section className="settings-section record-subtasks" aria-label={t("Unteraufgaben", "Subtasks")}>
      <h3>
        <TreeStructure aria-hidden /> {t("Unteraufgaben", "Subtasks")}
        {children.length > 0 && rule && (
          <span className="muted">
            {" "}
            · {finished}/{children.length} {t("erledigt", "done")}
          </span>
        )}
      </h3>
      {above && (
        <p className="muted">
          {t("Gehört zu", "Belongs to")} <a href={link(above)}>{titleOf(above)}</a>
        </p>
      )}
      {children.length > 0 && (
        <ul>
          {children.map((c) => (
            <li key={c.id} data-done={isDone(rule, c.cells)}>
              <a href={link(c)}>{titleOf(c)}</a>
              {rule && <span className="muted">{cellText(c.cells[rule.field.id]) || ""}</span>}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <form
          className="subtask-add flex flex-wrap gap-fixed-6"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!title.trim()) return;
            // A date or number title is sent as its value (#529).
            const typed = parseTitleInput(titleField, title, { t });
            if (!typed.ok) return setError(typed.error);
            setBusy(true);
            try {
              if (await act({ action: "row.create", cells: { [titleField.id]: typed.value, [parent.id]: [row.id] } })) setTitle("");
            } finally {
              setBusy(false);
            }
          }}
        >
          <input
            aria-label={t("Neue Unteraufgabe", "New subtask")}
            placeholder={t("Unteraufgabe hinzufügen …", "Add subtask …")}
            value={title}
            maxLength={500}
            disabled={busy}
            aria-invalid={error ? true : undefined}
            onChange={(e) => {
              setTitle(e.target.value);
              setError("");
            }}
          />
          <button className="icon-button" aria-label={t("Hinzufügen", "Add")} disabled={busy || !title.trim()}>
            <Plus />
          </button>
          {error && (
            <span className="cell-required-error block [font-size:var(--text-sm)] text-(--required-missing) whitespace-normal" role="alert">
              {error}
            </span>
          )}
        </form>
      )}
    </section>
  );
}
