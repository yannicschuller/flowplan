"use client";
// "SLA" in a database's "…" menu (#1264, lib/sla.ts): switched on, the
// working hours and holidays, the targets for the first response and the
// resolution (by default and per value of a select such as the priority),
// the statuses that pause the clock and when a target counts as at risk.
// Only whoever may change the database's settings changes it; everyone else
// reads it.
import { useMemo, useState } from "react";
import { Plus, Trash } from "@phosphor-icons/react";
import { useT } from "./i18n";
import { NumberInput } from "./number-field";
import { Select } from "./select";
import { DraftConflict, useReportDirty, useStoredDraft } from "./settings-draft";
import { isoWeekdayOrder } from "@/lib/date-grid";
import { browserZone } from "@/lib/date-values";
import { formatDuration, parseMinutes } from "@/lib/durations";
import { formatFieldDate } from "@/lib/field-format";
import { WEEK_START } from "@/lib/locale-tag";
import { slaStatusField, type SlaSettings } from "@/lib/sla";
import type { DatabaseSettings } from "@/lib/database-settings-schema";
import type { Field } from "@/lib/types";

type Draft = Omit<SlaSettings, "since">;
type Rule = Draft["rules"][number];

// i18n-table: 1 – [German, English] pairs (weekdays, Monday first)
const WEEKDAYS: [string, string][] = [
  ["Mo", "Mon"],
  ["Di", "Tue"],
  ["Mi", "Wed"],
  ["Do", "Thu"],
  ["Fr", "Fri"],
  ["Sa", "Sat"],
  ["So", "Sun"],
];

export function defaultSla(zone: string): Draft {
  return {
    enabled: true,
    hours: { days: [1, 2, 3, 4, 5], from: "09:00", to: "17:00", timeZone: zone },
    holidays: [],
    pause: [],
    rules: [],
    response: 4 * 60,
    resolution: 3 * 8 * 60,
    warn: { unit: "percent", value: 25 },
  };
}

// A duration in working time: "4h", "30m", "1h 30m", "1:30"; empty is none.
function DurationInput({ label, value, onChange, disabled }: { label: string; value: number | null; onChange: (minutes: number | null) => void; disabled?: boolean }) {
  const t = useT();
  // As typed until the field is left; what it says counts at once.
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <input
      className="sla-duration"
      aria-label={label}
      placeholder={t("z. B. 4h", "e.g. 4h")}
      value={typed ?? (value ? formatDuration(value * 60) : "")}
      disabled={disabled}
      inputMode="text"
      onChange={(e) => {
        const minutes = parseMinutes(e.target.value);
        setTyped(e.target.value);
        onChange(minutes > 0 ? minutes : null);
      }}
      onBlur={() => setTyped(null)}
    />
  );
}

export function DatabaseSla({
  fields,
  settings,
  editable,
  save,
  onDirty,
}: {
  fields: Field[];
  settings: DatabaseSettings;
  editable: boolean;
  save: (patch: Record<string, unknown>) => Promise<boolean>;
  onDirty?: (dirty: boolean) => void;
}) {
  const t = useT();
  const zones = useMemo(() => [...new Set([browserZone(), "UTC", ...Intl.supportedValuesOf("timeZone")])].sort(), []);
  const stored = settings.sla;
  const start = useMemo<Draft>(() => {
    if (!stored) return defaultSla(browserZone());
    const { since: _since, ...rest } = stored;
    return rest;
  }, [stored]);
  const { draft: form, setDraft: setForm, dirty, stale, reload } = useStoredDraft({ on: !!stored?.enabled, draft: start });
  const { on, draft } = form;
  const setOn = (next: boolean) => setForm((f) => ({ ...f, on: next }));
  const [holiday, setHoliday] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useReportDirty(dirty && !busy, onDirty);
  const selects = fields.filter((f) => f.type === "select" && f.options?.length);
  const status = slaStatusField(fields, { ...settings, sla: { ...draft, enabled: true } });
  const byField = fields.find((f) => f.id === draft.field && f.type === "select");
  const set = (patch: Partial<Draft>) => setForm((f) => ({ ...f, draft: { ...f.draft, ...patch } }));
  const setRule = (i: number, patch: Partial<Rule>) => set({ rules: draft.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const disabled = !editable || !on;
  return (
    <form
      className="workflow-settings sla-settings"
      onSubmit={async (e) => {
        e.preventDefault();
        if (stale) return;
        // What the server would refuse with "Ungültige Eingabe." only (lib/sla-schema.ts, #1640).
        const wrong =
          !stored && !on
            ? ""
            : !draft.hours.days.length
              ? t("Bitte mindestens einen Arbeitstag auswählen.", "Please choose at least one working day.")
              : draft.hours.from >= draft.hours.to
                ? t("Die Arbeitszeit endet vor ihrem Beginn.", "The working hours end before they begin.")
                : "";
        setProblem(wrong);
        if (wrong) return;
        setBusy(true);
        try {
          await save({ sla: stored || on ? { ...draft, enabled: on } : null });
        } finally {
          setBusy(false);
        }
      }}
    >
      <p className="muted">
        {t(
          "Fristen für die erste Antwort und die Lösung jedes neuen Eintrags, gezählt in Arbeitszeit. Die Spalte „SLA“ zeigt, wie viel Zeit bleibt: grün im Plan, gelb gefährdet, rot verpasst, grau pausiert, ✓ eingehalten.",
          "Deadlines for the first response and the resolution of every new record, counted in working time. The “SLA” column shows how much time is left: green on track, amber at risk, red missed, grey paused, ✓ met.",
        )}
      </p>
      <label className="checkbox-label sla-switch">
        <input type="checkbox" checked={on} disabled={!editable} onChange={(e) => setOn(e.target.checked)} />
        {t("SLA für neue Einträge verfolgen", "Track SLA for new records")}
      </label>
      <fieldset disabled={disabled}>
        <legend>{t("Arbeitszeit", "Working hours")}</legend>
        <div className="sla-days" role="group" aria-label={t("Arbeitstage", "Working days")}>
          {isoWeekdayOrder(WEEK_START).map((day) => (
            <label key={day} className="sla-day">
              <input
                type="checkbox"
                checked={draft.hours.days.includes(day)}
                onChange={(e) =>
                  set({ hours: { ...draft.hours, days: e.target.checked ? [...draft.hours.days, day].sort() : draft.hours.days.filter((d) => d !== day) } })
                }
              />
              <span>{t(...WEEKDAYS[day - 1])}</span>
            </label>
          ))}
        </div>
        <div className="automation-row">
          <label>
            {t("Von", "From")}
            <input type="time" value={draft.hours.from} onChange={(e) => e.target.value && set({ hours: { ...draft.hours, from: e.target.value } })} />
          </label>
          <label>
            {t("Bis", "To||range")}
            <input type="time" value={draft.hours.to === "24:00" ? "23:59" : draft.hours.to} onChange={(e) => e.target.value && set({ hours: { ...draft.hours, to: e.target.value } })} />
          </label>
          <label>
            {t("Zeitzone", "Time zone")}
            {/* Its own name: wrapped in the label, the zones' option texts would become part of it ("Africa/Bissau" matched "Bis"). */}
            <Select aria-label={t("Zeitzone", "Time zone")} value={draft.hours.timeZone} onChange={(e) => set({ hours: { ...draft.hours, timeZone: e.target.value } })}>
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </Select>
          </label>
        </div>
        {problem && (
          <p className="error" role="alert">
            {problem}
          </p>
        )}
        <div className="sla-holidays">
          <span className="sla-caption">{t("Feiertage (ohne Arbeitszeit)", "Holidays (no working time)")}</span>
          <ul className="sla-holiday-list">
            {draft.holidays.map((day) => (
              <li key={day}>
                <span>{formatFieldDate(day)}</span>
                <button type="button" className="icon-button" aria-label={t(`${formatFieldDate(day)} entfernen`, `Remove ${formatFieldDate(day)}`)} onClick={() => set({ holidays: draft.holidays.filter((d) => d !== day) })}>
                  <Trash />
                </button>
              </li>
            ))}
          </ul>
          <div className="automation-row">
            <input type="date" aria-label={t("Feiertag", "Holiday")} value={holiday} onChange={(e) => setHoliday(e.target.value)} />
            <button
              type="button"
              className="button"
              disabled={!holiday || draft.holidays.includes(holiday)}
              onClick={() => {
                set({ holidays: [...draft.holidays, holiday].sort() });
                setHoliday("");
              }}
            >
              <Plus /> {t("Feiertag hinzufügen", "Add holiday")}
            </button>
          </div>
        </div>
      </fieldset>
      <fieldset disabled={disabled}>
        <legend>{t("Fristen", "Targets")}</legend>
        <div className="sla-targets" role="table" aria-label={t("Fristen", "Targets")}>
          <div className="sla-target-row sla-target-head" role="row">
            <span role="columnheader">{byField ? byField.name : <span className="sr-only">{t("Einträge", "Records")}</span>}</span>
            <span role="columnheader">{t("Erste Antwort", "First response")}</span>
            <span role="columnheader">{t("Lösung", "Resolution")}</span>
            <span role="columnheader">
              <span className="sr-only">{t("Entfernen", "Remove")}</span>
            </span>
          </div>
          <div className="sla-target-row" role="row">
            <span role="cell">{draft.rules.length ? t("Sonst", "Otherwise") : t("Alle Einträge", "All records")}</span>
            <span role="cell">
              <DurationInput label={t("Erste Antwort (Standard)", "First response (default)")} value={draft.response} onChange={(m) => set({ response: m })} disabled={disabled} />
            </span>
            <span role="cell">
              <DurationInput label={t("Lösung (Standard)", "Resolution (default)")} value={draft.resolution} onChange={(m) => set({ resolution: m })} disabled={disabled} />
            </span>
            <span role="cell" />
          </div>
          {byField &&
            draft.rules.map((rule, i) => (
              <div className="sla-target-row" role="row" key={`${i}:${rule.value}`}>
                <span role="cell">
                  <Select aria-label={byField.name} value={rule.value} onChange={(e) => setRule(i, { value: e.target.value })}>
                    {(byField.options || []).map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </Select>
                </span>
                <span role="cell">
                  <DurationInput label={t(`Erste Antwort bei ${rule.value}`, `First response for ${rule.value}`)} value={rule.response} onChange={(m) => setRule(i, { response: m })} disabled={disabled} />
                </span>
                <span role="cell">
                  <DurationInput label={t(`Lösung bei ${rule.value}`, `Resolution for ${rule.value}`)} value={rule.resolution} onChange={(m) => setRule(i, { resolution: m })} disabled={disabled} />
                </span>
                <span role="cell">
                  <button type="button" className="icon-button" aria-label={t("Regel löschen", "Delete rule")} onClick={() => set({ rules: draft.rules.filter((_, j) => j !== i) })}>
                    <Trash />
                  </button>
                </span>
              </div>
            ))}
        </div>
        <div className="automation-row">
          <label>
            {t("Fristen nach", "Targets by")}
            <Select value={draft.field || ""} onChange={(e) => set({ field: e.target.value || undefined, rules: [] })}>
              <option value="">{t("Für alle gleich", "The same for all")}</option>
              {selects.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </Select>
          </label>
          {byField && (
            <button
              type="button"
              className="button"
              disabled={draft.rules.length >= (byField.options || []).length}
              onClick={() => {
                const value = (byField.options || []).find((o) => !draft.rules.some((r) => r.value === o)) || "";
                set({ rules: [...draft.rules, { value, response: draft.response, resolution: draft.resolution }] });
              }}
            >
              <Plus /> {t("Frist für einen Wert", "Target for a value")}
            </button>
          )}
        </div>
        <p className="muted">{t("Leer: keine Frist. Dauer wie 4h, 30m oder 1h 30m.", "Empty: no target. Durations like 4h, 30m or 1h 30m.")}</p>
        <div className="automation-row">
          <label>
            {t("Gefährdet ab", "At risk from")}
            <NumberInput min={1} max={draft.warn.unit === "percent" ? 99 : 43200} value={draft.warn.value} live onValue={(value) => set({ warn: { ...draft.warn, value } })} />
          </label>
          <label>
            {t("Einheit", "Unit")}
            <Select value={draft.warn.unit} onChange={(e) => set({ warn: { ...draft.warn, unit: e.target.value === "minutes" ? "minutes" : "percent" } })}>
              <option value="percent">{t("% der Frist vor Ablauf", "% of the target before it ends")}</option>
              <option value="minutes">{t("Minuten vor Ablauf", "minutes before it ends")}</option>
            </Select>
          </label>
        </div>
      </fieldset>
      <fieldset disabled={disabled}>
        <legend>{t("Status", "Status")}</legend>
        <label>
          {t("Statuseigenschaft", "Status property")}
          <Select value={draft.status || ""} onChange={(e) => set({ status: e.target.value || undefined, pause: [] })}>
            <option value="">{status && !draft.status ? t(`Automatisch (zurzeit „${status.name}“)`, `Automatic (currently “${status.name}”)`) : t("Automatisch", "Automatic")}</option>
            {selects.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </Select>
        </label>
        <p className="muted">
          {t(
            "Erste Antwort: der erste Wechsel des Status oder ein Kommentar eines Mitglieds, das den Eintrag nicht erstellt hat. Lösung: der Eintrag ist erledigt.",
            "First response: the first change of the status or a comment by a member who didn't create the record. Resolution: the record is done.",
          )}
        </p>
        {status && (
          <>
            <span className="sla-caption">{t("Uhr pausiert bei", "Clock paused at")}</span>
            <div className="check-grid">
              {(status.options || []).map((o) => (
                <label className="checkbox-label" key={o}>
                  <input type="checkbox" checked={draft.pause.includes(o)} onChange={(e) => set({ pause: e.target.checked ? [...draft.pause, o] : draft.pause.filter((x) => x !== o) })} />
                  {o}
                </label>
              ))}
            </div>
          </>
        )}
      </fieldset>
      {stale && !busy && <DraftConflict onReload={reload} />}
      {editable && (
        <div className="modal-actions">
          <button className="button primary" disabled={busy || stale || (on && !draft.hours.days.length)}>
            {busy ? t("Wird gespeichert …", "Saving …") : t("Speichern", "Save")}
          </button>
        </div>
      )}
    </form>
  );
}
