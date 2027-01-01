"use client";
import { useState } from "react";
import { useT } from "./i18n";
import { Select } from "./select";
import { DraftConflict, useReportDirty, useStoredDraft } from "./settings-draft";
import { doneRule, dueDates, dueSetting, type DatabaseSettings } from "@/lib/database-settings-schema";
import type { Field, View } from "@/lib/types";

type Workflow = NonNullable<DatabaseSettings["workflow"]>;

// When a record counts as done, and optionally a status workflow: which
// changes are allowed, what a status needs, which statuses only owners set.
export function DatabaseWorkflow({
  fields,
  views,
  settings,
  editable,
  save,
  onDirty,
}: {
  fields: Field[];
  // For the automatic due date: a range's end (#1295).
  views?: View[];
  settings: DatabaseSettings;
  editable: boolean;
  save: (patch: Record<string, unknown>) => Promise<boolean>;
  onDirty?: (dirty: boolean) => void;
}) {
  const t = useT();
  const selects = fields.filter((f) => f.type === "select" && f.options?.length);
  const doneFields = fields.filter((f) => (f.type === "select" && f.options?.length) || f.type === "checkbox");
  const detected = doneRule(fields, settings);
  // The due date (#248): "auto" (guessed by name), "none" or a property id.
  const dates = fields.filter((f) => f.type === "date");
  const storedDue = dueSetting(fields, settings);
  const { draft, setDraft, dirty, stale, reload } = useStoredDraft({
    done: settings.done || (detected ? { field: detected.field.id, values: detected.values } : undefined),
    due: (storedDue.mode === "field" ? storedDue.field.id : storedDue.mode) as string,
    flow: settings.workflow as Workflow | undefined,
  });
  const { done, due, flow } = draft;
  const setDone = (next: typeof done) => setDraft((d) => ({ ...d, done: next }));
  const setDue = (next: string) => setDraft((d) => ({ ...d, due: next }));
  const setFlow = (next: Workflow | undefined) => setDraft((d) => ({ ...d, flow: next }));
  // What "automatic" picks now (#1295: the end of a calendar or timeline range).
  const guessed = dueDates(fields, { ...settings, due: undefined }, views)?.field;
  const [busy, setBusy] = useState(false);
  useReportDirty(dirty && !busy, onDirty);
  const doneField = fields.find((f) => f.id === done?.field);
  const flowField = fields.find((f) => f.id === flow?.field);
  const options = flowField?.options || [];
  const others = fields.filter((f) => f.id !== flow?.field && !["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "button"].includes(f.type));
  const allowed = (from: string, to: string) => !flow?.transitions[from] || flow.transitions[from].includes(to);
  const toggle = (from: string, to: string, on: boolean) => {
    if (!flow) return;
    const current = flow.transitions[from] || options.filter((o) => o !== from);
    const next = on ? [...new Set([...current, to])] : current.filter((o) => o !== to);
    const transitions = { ...flow.transitions };
    // Everything allowed again: no entry (free).
    if (options.filter((o) => o !== from).every((o) => next.includes(o))) delete transitions[from];
    else transitions[from] = next;
    setFlow({ ...flow, transitions });
  };
  return (
    <form
      className="workflow-settings"
      onSubmit={async (e) => {
        e.preventDefault();
        if (stale) return;
        setBusy(true);
        let saved = false;
        try {
          saved = await save({ done: done ?? null, due: due === "auto" ? null : due === "none" ? { none: true } : { field: due }, workflow: flow ?? null });
        } finally {
          setBusy(saved); // Saved: the dialog is closing.
        }
      }}
    >
      <fieldset disabled={!editable}>
        <legend>{t("Wann ist ein Eintrag erledigt?", "When is a record done?")}</legend>
        <p className="muted">
          {t(
            "Gilt für Sprints, Fortschritt von Unteraufgaben, überfällige Einträge und „Meine Aufgaben“.",
            "Used for sprints, subtask progress, overdue records and “My tasks”.",
          )}
        </p>
        <Select
          aria-label={t("Eigenschaft für erledigt", "Property for done")}
          value={done?.field || ""}
          onChange={(e) => {
            const field = fields.find((f) => f.id === e.target.value);
            setDone(field ? { field: field.id, values: field.type === "checkbox" ? ["true"] : [] } : undefined);
          }}
        >
          <option value="">{t("Nicht festgelegt", "Not set")}</option>
          {doneFields.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </Select>
        {doneField?.type === "select" && (
          <div className="check-grid">
            {(doneField.options || []).map((o) => (
              <label className="checkbox-label" key={o}>
                <input
                  type="checkbox"
                  checked={done!.values.includes(o)}
                  onChange={(e) => setDone({ ...done!, values: e.target.checked ? [...done!.values, o] : done!.values.filter((v) => v !== o) })}
                />
                {o}
              </label>
            ))}
          </div>
        )}
        {doneField?.type === "checkbox" && <p className="muted">{t("Erledigt, wenn abgehakt.", "Done when checked.")}</p>}
      </fieldset>
      <fieldset disabled={!editable}>
        <legend>{t("Fälligkeitsdatum", "Due date")}</legend>
        <p className="muted">
          {t(
            "Wann ein Eintrag fällig ist – für „Meine Aufgaben“, Erinnerungen an fällige Einträge und die Widgets der App.",
            "When a record is due – for “My tasks”, reminders of due records and the app’s widgets.",
          )}
        </p>
        <Select aria-label={t("Eigenschaft für das Fälligkeitsdatum", "Property for the due date")} value={due} onChange={(e) => setDue(e.target.value)}>
          <option value="auto">{guessed ? t(`Automatisch (zurzeit „${guessed.name}“)`, `Automatic (currently “${guessed.name}”)`) : t("Automatisch", "Automatic")}</option>
          {dates.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
          <option value="none">{t("Kein Fälligkeitsdatum", "No due date")}</option>
        </Select>
        {due === "auto" && (
          <p className="muted">
            {t(
              "Automatisch nimmt eine Datums-Eigenschaft, die wie ein Fälligkeitsdatum heißt (etwa „Fällig“, „Deadline“, „Échéance“), sonst die erste.",
              "Automatic takes a date property named like a due date (such as “Due”, “Deadline”, “Échéance”), otherwise the first one.",
            )}
          </p>
        )}
        {due === "none" && (
          <p className="muted">
            {t(
              "Einträge erscheinen ohne Datum in „Meine Aufgaben“ und lösen keine Erinnerungen an Fälligkeiten aus.",
              "Records show without a date in “My tasks” and trigger no due reminders.",
            )}
          </p>
        )}
      </fieldset>
      <fieldset disabled={!editable}>
        <legend>{t("Status-Workflow", "Status workflow")}</legend>
        <label className="checkbox-label">
          <input
            type="checkbox"
            checked={!!flow}
            disabled={!selects.length}
            onChange={(e) =>
              setFlow(e.target.checked ? { field: (selects.find((f) => f.id === done?.field) || selects[0]).id, transitions: {}, required: {}, ownersOnly: [] } : undefined)
            }
          />
          {t("Erlaubte Wechsel und Pflichtfelder festlegen", "Set allowed changes and required properties")}
        </label>
        {!selects.length && <p className="muted">{t("Dafür braucht die Datenbank eine Auswahl-Eigenschaft wie „Status“.", "This needs a select property such as “Status”.")}</p>}
        {flow && (
          <>
            <Select
              aria-label={t("Status-Eigenschaft", "Status property")}
              value={flow.field}
              onChange={(e) => setFlow({ field: e.target.value, transitions: {}, required: {}, ownersOnly: [] })}
            >
              {selects.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
            <div className="workflow-matrix-wrap">
              <table className="workflow-matrix">
                <caption>{t("Von (Zeile) nach (Spalte) erlaubt", "Allowed from (row) to (column)")}</caption>
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="sr-only">{t("Zeile", "Row")}</span>
                    </th>
                    {options.map((o) => (
                      <th key={o} scope="col">
                        {o}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {["", ...options].map((from) => (
                    <tr key={from || "-"}>
                      <th scope="row">{from || t("(leer)", "(empty)")}</th>
                      {options.map((to) => (
                        <td key={to}>
                          {from !== to && (
                            <label className="hit-check">
                              <input
                                type="checkbox"
                                aria-label={from ? t(`Von ${from} nach ${to}`, `From ${from} to ${to}`) : t(`Von leer nach ${to}`, `From empty to ${to}`)}
                                checked={allowed(from, to)}
                                onChange={(e) => toggle(from, to, e.target.checked)}
                              />
                            </label>
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="workflow-statuses">
              {options.map((o) => (
                <details key={o}>
                  <summary className="fold-summary">
                    <strong>{o}</strong>
                    <span className="muted">
                      {[
                        (flow.required[o] || []).length ? t(`braucht ${(flow.required[o] || []).length}`, `needs ${(flow.required[o] || []).length}`) : "",
                        flow.ownersOnly.includes(o) ? t("nur Verantwortliche", "owners only") : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </summary>
                  <p className="muted">{t(`Pflicht, um „${o}“ zu setzen:`, `Required to set “${o}”:`)}</p>
                  <div className="check-grid">
                    {others.map((f) => (
                      <label className="checkbox-label" key={f.id}>
                        <input
                          type="checkbox"
                          checked={(flow.required[o] || []).includes(f.id)}
                          onChange={(e) => {
                            const list = flow.required[o] || [];
                            const next = e.target.checked ? [...list, f.id] : list.filter((x) => x !== f.id);
                            const required = { ...flow.required, [o]: next };
                            if (!next.length) delete required[o];
                            setFlow({ ...flow, required });
                          }}
                        />
                        {f.name}
                      </label>
                    ))}
                  </div>
                  <label className="checkbox-label">
                    <input
                      type="checkbox"
                      checked={flow.ownersOnly.includes(o)}
                      onChange={(e) => setFlow({ ...flow, ownersOnly: e.target.checked ? [...flow.ownersOnly, o] : flow.ownersOnly.filter((x) => x !== o) })}
                    />
                    {t("Nur Verantwortliche der Datenbank dürfen das setzen", "Only owners of the database may set this")}
                  </label>
                </details>
              ))}
            </div>
          </>
        )}
      </fieldset>
      {stale && !busy && <DraftConflict onReload={reload} />}
      {editable && (
        <div className="modal-actions">
          <button className="button primary" disabled={busy || stale}>
            {busy ? t("Wird gespeichert …", "Saving …") : t("Speichern", "Save")}
          </button>
        </div>
      )}
    </form>
  );
}
