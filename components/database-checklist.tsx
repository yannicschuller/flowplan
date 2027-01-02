"use client";
// The "Checkliste" view (#1050, lib/checklist-view.ts): a task database as
// a list to tick off – shopping, packing, next actions. One line per record
// with a large checkbox, the title and a few small properties; grouped by a
// select property in its option order (or not grouped); the done records
// folded into "Erledigt (n)" at the end of each group or of the view; a
// "+ Hinzufügen" line per group (Enter creates the record with the group's
// value and the view's filter values); "Erledigte in den Papierkorb" and
// "Alle wieder öffnen" for the done records. Mobile first: the lines are
// tall enough to hit with a thumb. Ticking, adding and deleting go through
// the database view's record changes, so they wait in the offline queue
// without a connection (#370). Loaded only when a database shows this view.
import { useId, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { ArrowCounterClockwise, CaretDown, CaretRight, Plus, Trash } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { showNotice } from "./ui";
import { usePhoneGroupFolds } from "./database-phone";
import {
  checklistGroupField,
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
} from "@/lib/checklist-view";
import { fieldWritable } from "@/lib/record-rights";
import type { FeedFolds } from "@/lib/feed-folds";
import type { Field, Row, User, View } from "@/lib/types";
import { focusOpener, focusSoon } from "./focus-after";

// The lines a paste into "+ Hinzufügen" turns into records, at most this many.
const PASTE_MAX = 50;

const empty = (value: unknown) => value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0);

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
  titleText,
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
  // This person's folds of the database (lib/feed-folds.ts).
  folds?: FeedFolds;
  members: User[];
  related: Record<string, Row[]>;
  // May change records (else read-only).
  editable: boolean;
  readOnlyFields?: string[];
  display: (row: Row, field: Field) => ReactNode;
  titleText: (row: Row) => string;
  onOpen: (id: string) => void;
  onTick: (row: Row, ticked: boolean) => Promise<unknown> | void;
  // A new record from a group's add line (title and group value).
  onAdd: (title: string, section: ChecklistSection | null) => void;
  onBulk: (kind: ChecklistBulk, rows: Row[]) => void;
  // People who may change the properties: add a checkbox "Erledigt".
  onAddDoneProperty?: () => void;
  orderHandle: (row: Row, groupKey?: string) => ReactNode;
  rowEvents: (row: Row, groupKey?: string) => HTMLAttributes<HTMLElement>;
}) {
  const t = useT();
  const root = useRef<HTMLElement>(null);
  const ids = useId();
  const fold = usePhoneGroupFolds(databaseId, view.id, folds, checklistFoldedByDefault);
  if (!rule)
    return (
      <div className="empty-state checklist-no-rule" role="note">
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
  // A record typed into a group gets the group's value.
  const canAdd = checklistCanAdd(fields) && (grouped ? fieldWritable({ editable, readOnlyFields }, checklistGroupField(fields, view)) : editable);
  const allDone = rows.filter((r) => isTicked(rule, r));
  const changeable = allDone.filter((r) => canTick(r, { editable, readOnlyFields }, rule));
  const deletable = allDone.filter((r) => editable && r.role !== "viewer");
  const openCount = rows.length - allDone.length;
  const who = { editable, readOnlyFields };
  // A ticked record goes to the other list, and its checkbox with it: the
  // focus goes on to the next one (at the end the one before), without
  // neighbours to the record in its new place.
  const tick = async (row: Row, ticked: boolean, box: HTMLInputElement) => {
    const item = box.closest("li");
    const near = [item?.nextElementSibling, item?.previousElementSibling].map((li) => li?.querySelector<HTMLInputElement>(".checklist-check input"));
    const group = box.closest(".checklist-group");
    const next = () => {
      if (box.isConnected) return null;
      const moved = root.current?.querySelector(`[data-row-id="${CSS.escape(row.id)}"] .checklist-check input`);
      return near.find((el) => el?.isConnected && !el.disabled) ?? moved ?? group?.querySelector(".checklist-done-toggle") ?? root.current?.querySelector(".checklist-done-toggle");
    };
    focusSoon(next, box);
    await onTick(row, ticked);
    focusSoon(next, box);
  };
  const line = (row: Row, groupKey: string | undefined, ticked: boolean) => {
    const title = titleText(row) || t("Ohne Titel", "Untitled");
    const tickable = canTick(row, who, rule);
    const shown = meta.filter((f) => !empty(row.cells[f.id]));
    const events = rowEvents(row, groupKey);
    const about = `${ids}${row.id}-${encodeURIComponent(groupKey ?? "")}`;
    return (
      <li
        key={row.id}
        {...events}
        className={`checklist-item${ticked ? " checklist-item-done" : ""} ${events.className || ""}`}
        data-row-id={row.id}
        {...(groupKey !== undefined ? { "data-row-group": groupKey } : {})}
      >
        <label className="checklist-check">
          <input
            type="checkbox"
            checked={ticked}
            disabled={!tickable}
            aria-label={ticked ? t(`${title} wieder öffnen`, `Mark ${title} as open`) : t(`${title} abhaken`, `Tick off ${title}`)}
            onChange={(e) => void tick(row, e.target.checked, e.currentTarget)}
          />
        </label>
        {/* As on a card (#2081): the title is the button. */}
        <div
          className="checklist-title opener-area"
          onClick={(e) => {
            focusOpener(e);
            onOpen(row.id);
          }}
        >
          <button type="button" className="checklist-title-text card-opener" aria-describedby={shown.length > 0 ? about : undefined}>
            {title}
          </button>
          {shown.length > 0 && (
            <span className="checklist-meta" id={about}>
              {shown.map((f) => (
                <span key={f.id} className="checklist-meta-value" title={f.name}>
                  {display(row, f)}
                </span>
              ))}
            </span>
          )}
        </div>
        {!ticked && tickable && orderHandle(row, groupKey)}
      </li>
    );
  };
  const doneList = (key: string, list: Row[], groupKey: string | undefined, label: string) => {
    if (!list.length) return null;
    const open = !fold.folded(doneFoldKey(key));
    const id = `checklist-done-${view.id}-${sections.findIndex((s) => s.key === key)}`;
    return (
      <div className="checklist-done">
        <button
          type="button"
          className="checklist-done-toggle"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => fold.setFolded(doneFoldKey(key), open)}
        >
          {open ? <CaretDown size={14} aria-hidden /> : <CaretRight size={14} aria-hidden />}
          {label} ({list.length})
        </button>
        {open && (
          <ul id={id} className="checklist-items" aria-label={label}>
            {list.map((r) => line(r, groupKey, true))}
          </ul>
        )}
      </div>
    );
  };
  return (
    <section ref={root} className="database-checklist" aria-label={t("Checkliste", "Checklist")}>
      <div className="checklist-toolbar">
        <p className="checklist-count muted" role="status">
          {t(`${openCount} offen · ${allDone.length} erledigt`, `${openCount} open · ${allDone.length} completed`)}
        </p>
        {(changeable.length > 0 || deletable.length > 0) && (
          <div className="checklist-bulk">
            {changeable.length > 0 && (
              <button type="button" className="button compact" onClick={() => onBulk("reopen", changeable)}>
                <ArrowCounterClockwise size={14} aria-hidden /> {t("Alle wieder öffnen", "Mark all as open")}
              </button>
            )}
            {deletable.length > 0 && (
              <button type="button" className="button compact danger" onClick={() => onBulk("delete", deletable)}>
                <Trash size={14} aria-hidden /> {t("Erledigte in den Papierkorb", "Move completed to trash")}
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
              <h2 className="checklist-group-header">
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
              </h2>
            )}
            {!folded && (
              <div id={bodyId}>
                {section.open.length > 0 && (
                  <ul className="checklist-items" aria-label={grouped ? section.label : t("Offen", "Open||task status")}>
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
      className="checklist-add"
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
          const left = lines.length - PASTE_MAX;
          if (left > 0)
            showNotice(t(`${PASTE_MAX} von ${lines.length} Zeilen hinzugefügt, ${left} nicht: Höchstens ${PASTE_MAX} gehen auf einmal.`, `${PASTE_MAX} of ${lines.length} lines added, ${left} left out: at most ${PASTE_MAX} go in at once.`));
        }}
      />
    </form>
  );
}
