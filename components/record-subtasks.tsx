"use client";
import { useRef, useState } from "react";
import { Plus, TreeStructure } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { opensKeyboard } from "./dialog-focus";
import { cellText } from "@/lib/cell-text";
import { pageLocationHash } from "@/lib/page-location";
import { doneRule, isDone } from "@/lib/database-settings-schema";
import { parseTitleInput, titleDisplayText } from "@/lib/title-input";
import type { Database, Field, Row } from "@/lib/types";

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
  act: (b: Record<string, unknown>) => Promise<unknown>;
}) {
  const t = useT();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState("");
  const titleField = database.fields[0];
  // A title of another type than text (#529) reads as in the table.
  const titleOf = (r: Row) => titleDisplayText(titleField, r.cells[titleField.id]) || t("Ohne Titel", "Untitled");
  const rule = doneRule(database.fields, database.settings);
  const parentOf = (r: Row) => (Array.isArray(r.cells[parent.id]) ? (r.cells[parent.id] as string[])[0] : undefined);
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
          className="subtask-add"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy || !title.trim()) return;
            // A date or number title is sent as its value (#529).
            const typed = parseTitleInput(titleField, title, { t });
            if (!typed.ok) return setError(typed.error);
            setBusy(true);
            // The next one can be typed while this one is saved.
            setTitle("");
            if (input.current && !opensKeyboard(input.current)) input.current.focus();
            let created: unknown = null;
            try {
              created = await act({ action: "row.create", cells: { [titleField.id]: typed.value, [parent.id]: [row.id] } });
            } finally {
              if (!created) setTitle((next) => next || title);
              setBusy(false);
            }
          }}
        >
          <input
            ref={input}
            aria-label={t("Neue Unteraufgabe", "New subtask")}
            placeholder={t("Unteraufgabe hinzufügen …", "Add subtask …")}
            value={title}
            maxLength={500}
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
            <span className="cell-required-error" role="alert">
              {error}
            </span>
          )}
        </form>
      )}
    </section>
  );
}
