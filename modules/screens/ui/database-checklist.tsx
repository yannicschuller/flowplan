"use client";
// The "Checkliste" view (#1050, modules/database-model/checklist-view.ts): a task database as
// a list to tick off – shopping, packing, next actions. One line per record
// with a large checkbox, the title and a few small properties; grouped by a
// select property in its option order (or not grouped); the done records
// folded into "Erledigt (n)" at the end of each group or of the view; a
// "+ Hinzufügen" line per group (Enter creates the record with the group's
// value and the view's filter values); "Erledigte löschen" and "Alle wieder
// öffnen" for the done records. Mobile first: the lines are tall enough to
// hit with a thumb. Ticking, adding and deleting go through the database
// view's record changes, so they wait in the offline queue without a
// connection (#370). Loaded only when a database shows this view.
import { useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { ArrowCounterClockwise, CaretDown, CaretRight, Plus, Trash } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { usePhoneGroupFolds } from "./database-phone";
import { cellText } from "@/modules/shared/cell-text";
import {
  canTick,
  checklistCanAdd,
  checklistConfig,
  checklistFoldedByDefault,
  checklistSections,
  doneFoldKey,
  groupFoldKeyOf,
  isTicked,
  type ChecklistBulk,
  type ChecklistRule,
  type ChecklistSection,
} from "@/modules/database-model/checklist-view";
import type { FeedFolds } from "@/modules/database-model/feed-folds";
import type { Field, Row, MemberProfile, View } from "@/modules/shared/types";

// The lines a paste into "+ Hinzufügen" turns into records, at most this many.
const PASTE_MAX = 50;

const empty = (value: Row["cells"][string]) => value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);

export default function DatabaseChecklist({
  databaseId,
  view,
  fields,
  rows,
  rule,
  folds,
  members,
  related,
  editable,
  readOnlyFields,
  display,
  onOpen,
  onTick,
  onAdd,
  onBulk,
  onAddDoneProperty,
  orderHandle,
  rowEvents,
}: {
  databaseId: string;
  view: View;
  fields: Field[];
  // The view's records: filtered, searched and in its order.
  rows: Row[];
  // The database's done rule; null: no "done" (anymore), a note instead.
  rule: ChecklistRule | null;
  // This person's folds of the database (modules/database-model/feed-folds.ts).
  folds?: FeedFolds;
  members: MemberProfile[];
  related: Record<string, Row[]>;
  // May change records (else read-only).
  editable: boolean;
  readOnlyFields?: string[];
  display: (row: Row, field: Field) => ReactNode;
  onOpen: (id: string) => void;
  onTick: (row: Row, ticked: boolean) => Promise<void>;
  // A new record from a group's add line (title and group value).
  onAdd: (title: string, section: ChecklistSection | null) => void;
  onBulk: (kind: ChecklistBulk, rows: Row[]) => Promise<void>;
  // People who may change the properties: add a checkbox "Erledigt".
  onAddDoneProperty?: () => void;
  orderHandle: (row: Row, groupKey?: string) => ReactNode;
  rowEvents: (row: Row, groupKey?: string) => HTMLAttributes<HTMLElement>;
}) {
  const t = useT();
  const fold = usePhoneGroupFolds(databaseId, view.id, folds, checklistFoldedByDefault);
  // Ticks show optimistically, but rows.bulk needs the saved versions.
  // Allow several ticks together and keep them separate from a bulk change.
  const [pendingTicks, setPendingTicks] = useState(0);
  const [bulkBusy, setBulkBusy] = useState(false);
  const bulkDisabled = pendingTicks > 0 || bulkBusy;
  async function tick(row: Row, checked: boolean) {
    setPendingTicks((n) => n + 1);
    try {
      await onTick(row, checked);
    } finally {
      setPendingTicks((n) => n - 1);
    }
  }
  async function bulk(kind: ChecklistBulk, list: Row[]) {
    setBulkBusy(true);
    try {
      await onBulk(kind, list);
    } finally {
      setBulkBusy(false);
    }
  }
  if (!rule)
    return (
      <div className="empty-state text-center items-center checklist-no-rule" role="note">
        <p>
          {t(
            "Eine Checkliste hakt Einträge ab: Dafür braucht die Datenbank eine Checkbox „Erledigt“ oder einen Status mit einer Option wie „Erledigt“.",
            "A checklist ticks records off: the database needs a checkbox “Done” or a status with an option like “Done”.",
          )}
        </p>
        {onAddDoneProperty && (
          <button type="button" className="button primary compact" onClick={onAddDoneProperty}>
            {t("Checkbox „Erledigt“ hinzufügen", "Add a “Done” checkbox")}
          </button>
        )}
      </div>
    );
  const config = checklistConfig(view);
  const { sections, done: doneAtEnd, grouped } = checklistSections(rows, fields, view, rule, { t, related, members });
  const meta = config.meta.map((id) => fields.find((f) => f.id === id)).filter((f): f is Field => !!f && f.id !== fields[0]?.id);
  const canAdd = editable && checklistCanAdd(fields);
  const allDone = rows.filter((r) => isTicked(rule, r));
  const changeable = allDone.filter((r) => canTick(r, { editable, readOnlyFields }, rule));
  const deletable = allDone.filter((r) => editable && r.role !== "viewer");
  const openCount = rows.length - allDone.length;
  const who = { editable, readOnlyFields };
  const line = (row: Row, groupKey: string | undefined, ticked: boolean) => {
    const title = cellText(row.cells[fields[0]?.id]) || t("Ohne Titel", "Untitled");
    const tickable = canTick(row, who, rule);
    const shown = meta.filter((f) => !empty(row.cells[f.id]));
    const events = rowEvents(row, groupKey);
    return (
      <li
        key={row.id}
        {...events}
        className={`checklist-item flex items-center gap-fixed-2 min-h-fixed-48 [border-bottom:theme(--spacing-fixed-1)_solid_color-mix(in_srgb,_var(--border)_60%,_transparent)]${ticked ? " checklist-item-done" : ""} ${events.className || ""}`}
        data-row-id={row.id}
        {...(groupKey !== undefined ? { "data-row-group": groupKey } : {})}
      >
        <label className="checklist-check m-0 inline-flex flex-none items-center justify-center size-fixed-48">
          <input
            type="checkbox"
            checked={ticked}
            disabled={!tickable || bulkBusy}
            aria-label={ticked ? t(`${title} wieder öffnen`, `Mark ${title} as open`) : t(`${title} abhaken`, `Tick off ${title}`)}
            onChange={(e) => tick(row, e.target.checked)}
          />
        </label>
        <button type="button" className="checklist-title flex items-start justify-center min-w-[0] min-h-fixed-48 p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-6)] text-start" onClick={() => onOpen(row.id)}>
          <span className="checklist-title-text wrap-anywhere">{title}</span>
          {shown.length > 0 && (
            <span className="checklist-meta flex flex-wrap gap-[theme(--spacing-fixed-2)_theme(--spacing-fixed-10)] text-muted-foreground [font-size:var(--text-sm)]">
              {shown.map((f) => (
                <span key={f.id} className="checklist-meta-value inline-flex max-w-full overflow-hidden whitespace-nowrap text-ellipsis" title={f.name}>
                  {display(row, f)}
                </span>
              ))}
            </span>
          )}
        </button>
        {!ticked && tickable && orderHandle(row, groupKey)}
      </li>
    );
  };
  const doneList = (key: string, list: Row[], groupKey: string | undefined, label: string) => {
    if (!list.length) return null;
    const open = !fold.folded(doneFoldKey(key));
    const id = `checklist-done-${view.id}-${sections.findIndex((s) => s.key === key)}`;
    return (
      <div className="checklist-done mt-fixed-2">
        <button
          type="button"
          className="checklist-done-toggle items-center gap-fixed-6 min-h-fixed-40 p-[theme(--spacing-fixed-4)_theme(--spacing-fixed-6)]"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => fold.setFolded(doneFoldKey(key), open)}
        >
          {open ? <CaretDown size={14} aria-hidden /> : <CaretRight size={14} aria-hidden />}
          {label} ({list.length})
        </button>
        {open && (
          <ul id={id} className="checklist-items m-[0] p-[0] [list-style:none]" aria-label={label}>
            {list.map((r) => line(r, groupKey, true))}
          </ul>
        )}
      </div>
    );
  };
  return (
    <section className="database-checklist" aria-label={t("Checkliste", "Checklist")}>
      <div className="checklist-toolbar flex flex-wrap items-center justify-between gap-[theme(--spacing-fixed-8)_theme(--spacing-fixed-12)] mb-fixed-8">
        <p className="checklist-count muted" role="status">
          {t(`${openCount} offen · ${allDone.length} erledigt`, `${openCount} open · ${allDone.length} completed`)}
        </p>
        {(changeable.length > 0 || deletable.length > 0) && (
          <div className="checklist-bulk flex flex-wrap gap-fixed-6">
            {changeable.length > 0 && (
              <button type="button" className="button compact" disabled={bulkDisabled} onClick={() => bulk("reopen", changeable)}>
                <ArrowCounterClockwise size={14} aria-hidden /> {t("Alle wieder öffnen", "Mark all as open")}
              </button>
            )}
            {deletable.length > 0 && (
              <button type="button" className="button compact danger" disabled={bulkDisabled} onClick={() => bulk("delete", deletable)}>
                <Trash size={14} aria-hidden /> {t("Erledigte löschen", "Delete completed")}
              </button>
            )}
          </div>
        )}
      </div>
      {sections.map((section, index) => {
        const groupKey = grouped ? section.key : undefined;
        const folded = grouped && fold.folded(groupFoldKeyOf(section.key));
        const bodyId = `checklist-group-${view.id}-${index}`;
        return (
          <div key={section.key} className={`checklist-group${grouped ? "" : " checklist-ungrouped"}`}>
            {grouped && (
              <h3 className="checklist-group-header">
                <button
                  type="button"
                  aria-expanded={!folded}
                  aria-controls={bodyId}
                  onClick={() => fold.setFolded(groupFoldKeyOf(section.key), !folded)}
                >
                  {folded ? <CaretRight size={15} aria-hidden /> : <CaretDown size={15} aria-hidden />}
                  <span className={section.value === null ? "muted" : undefined}>{section.label}</span>
                  <span className="checklist-group-count muted">{section.open.length}</span>
                </button>
              </h3>
            )}
            {!folded && (
              <div id={bodyId}>
                {section.open.length > 0 && (
                  <ul className="checklist-items m-[0] p-[0] [list-style:none]" aria-label={grouped ? section.label : t("Offen", "Open||task status")}>
                    {section.open.map((r) => line(r, groupKey, false))}
                  </ul>
                )}
                {canAdd && (
                  <AddLine
                    label={grouped ? t(`Eintrag zu ${section.label} hinzufügen`, `Add a record to ${section.label}`) : t("Eintrag hinzufügen", "Add a record")}
                    onAdd={(title) => onAdd(title, grouped ? section : null)}
                  />
                )}
                {doneList(section.key, section.done, groupKey, t("Erledigt", "Completed"))}
              </div>
            )}
          </div>
        );
      })}
      {doneList("*", doneAtEnd, undefined, t("Erledigt", "Completed"))}
      {!rows.length && !canAdd && <p className="muted checklist-empty">{t("Nichts auf der Liste.", "Nothing on the list.")}</p>}
    </section>
  );
}

// "+ Hinzufügen": Enter creates the record and keeps the field for the next
// one; several pasted lines become one record each.
function AddLine({ label, onAdd }: { label: string; onAdd: (title: string) => void }) {
  const t = useT();
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  return (
    <form
      className="checklist-add flex items-center gap-fixed-2 min-h-fixed-48 ps-fixed-15 text-muted-foreground"
      onSubmit={(e) => {
        e.preventDefault();
        const title = text.trim();
        if (!title) return;
        onAdd(title);
        setText("");
        input.current?.focus();
      }}
    >
      <Plus size={18} aria-hidden />
      <input
        ref={input}
        value={text}
        maxLength={2000}
        enterKeyHint="enter"
        aria-label={label}
        placeholder={t("Hinzufügen", "Add")}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          const lines = e.clipboardData
            .getData("text/plain")
            .split(/\r?\n/)
            .map((l) => l.replace(/^\s*(?:[-*•]|\[[ xX]?\])\s*/, "").trim())
            .filter(Boolean);
          if (lines.length < 2) return;
          e.preventDefault();
          for (const title of lines.slice(0, PASTE_MAX)) onAdd(title);
        }}
      />
    </form>
  );
}
