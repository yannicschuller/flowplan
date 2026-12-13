import type { Hosts } from "@/modules/ui/host-slots";
import { reportDatabaseError } from "./database-action";
import { ArrowsClockwise as RecurrenceIcon } from "@phosphor-icons/react";
import { useT } from "@/modules/i18n/ui/i18n";
import { parseRecurrence, recurrenceLabels, recurrenceText, type Recurrence } from "@/modules/shared/recurrence";
import type { Row } from "@/modules/shared/types";
import { Select } from "@/modules/ui/ui/select";
import { RecordPropertyValue } from "./record-property-value";

export function RecordRecurrence({ row, editable, autoOpen, act }: {
  row: Pick<Row, "id" | "version" | "recurrence">;
  editable: boolean;
  autoOpen: boolean;
  act: Parameters<Hosts["databaseView"]["default"]>[0]["mutate"];
}) {
  const t = useT();
  const rule = parseRecurrence(row.recurrence);
  const save = (next: Recurrence | null) =>
    act({
      action: "row.recurrence",
      rowId: row.id,
      version: row.version,
      recurrence: next,
    }).catch(reportDatabaseError);
  const base: Recurrence = rule || { freq: "weekly", interval: 1 };
  const summary = rule ? recurrenceText(rule, t) : "";
  return (
    <div className="row-property [font-weight:400] recurrence-property">
      <span className="row-property-name min-w-[0]">
        <RecurrenceIcon size={13} aria-hidden />
        <span className="row-property-label min-w-[0]">{t("Wiederholung", "Recurrence")}</span>
      </span>
      {editable ? (
        // Compact like the properties (#519, #521): the rule as text,
        // its controls on click.
        <span className="row-property-value">
          <RecordPropertyValue
            name={t("Wiederholung", "Recurrence")}
            autoOpen={autoOpen}
            text={summary}
            emptyText={t("Keine", "None")}
            display={summary || null}
            editor={() => (
              <span className="recurrence-choice flex flex-wrap items-center gap-fixed-8">
                <Select
                  aria-label={t("Wiederholung", "Recurrence")}
                  disabled={!editable}
                  value={rule?.freq || ""}
                  onChange={(e) => {
                    if (!e.target.value) return save(null);
                    const freq = e.target.value;
                    if (freq === "daily" || freq === "weekly" || freq === "monthly" || freq === "yearly") return save({ ...base, freq });
                  }}
                >
                  <option value="">{t("Keine", "None")}</option>
                  {Object.entries(recurrenceLabels).map(([key, [label]]) => (
                    <option key={key} value={key}>
                      {t(label)}
                    </option>
                  ))}
                </Select>
                {rule && (
                  <>
                    <label>
                      {t("Alle", "Every")}
                      <input
                        type="number"
                        min={1}
                        max={99}
                        aria-label={t("Wiederholungsintervall", "Recurrence interval")}
                        disabled={!editable}
                        defaultValue={rule.interval}
                        onBlur={(e) => {
                          const interval = Math.min(
                            99,
                            Math.max(1, Math.round(Number(e.target.value) || 1)),
                          );
                          if (interval !== rule.interval) return save({ ...rule, interval });
                        }}
                      />
                      {t(recurrenceLabels[rule.freq][1])}
                    </label>
                    <label>
                      {t("Endet", "Ends")}
                      <input
                        type="date"
                        aria-label={t("Wiederholung endet am", "Recurrence ends on")}
                        disabled={!editable}
                        defaultValue={rule.until || ""}
                        onBlur={(e) => {
                          const until = e.target.value || undefined;
                          if (until !== rule.until) return save({ ...rule, count: undefined, until });
                        }}
                      />
                    </label>
                    <label>
                      {t("Termin auslassen", "Skip occurrence")}
                      <input
                        type="date"
                        aria-label={t("Termin auslassen am", "Skip occurrence on")}
                        disabled={!editable}
                        onChange={(e) => {
                          const date = e.target.value;
                          e.target.value = "";
                          if (date && !rule.exclude?.includes(date))
                            return save({
                              ...rule,
                              exclude: [...(rule.exclude || []), date].sort(),
                            });
                        }}
                      />
                    </label>
                    {!!rule.exclude?.length && (
                      <span className="recurrence-exclusions flex flex-wrap gap-fixed-4 basis-full">
                        {rule.exclude.map((date) => (
                          <button
                            key={date}
                            type="button"
                            className="chip"
                            disabled={!editable}
                            aria-label={t(`${date} wieder einplanen`, `Schedule ${date} again`)}
                            onClick={() =>
                              save({
                                ...rule,
                                exclude: rule.exclude!.filter((d) => d !== date),
                              })
                            }
                          >
                            {date} ×
                          </button>
                        ))}
                      </span>
                    )}
                    <small className="muted">{summary}</small>
                  </>
                )}
              </span>
            )}
          />
        </span>
      ) : (
        <span className="record-value box-border m-[0] [line-height:1.5] readonly">
          {summary || <span className="record-value-empty">{t("Keine", "None")}</span>}
        </span>
      )}
    </div>
  );
}
