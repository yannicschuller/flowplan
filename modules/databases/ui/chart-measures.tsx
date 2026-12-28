"use client";
// "Weitere Werte" of a chart: up to four more values next to the main one,
// each with its own calculation. In the settings of the chart view
// (modules/databases/ui/database-chart.tsx) and of a dashboard's chart tile (#1812).
import { useT } from "@/modules/i18n/ui/i18n";
import { Select } from "@/modules/ui/ui/select";
import { chartNumberField, type ChartConfig } from "@/modules/database-model/database-chart";
import type { Field } from "@/modules/shared/types";

export const MAX_CHART_MEASURES = 4;
const measureAggregates = ["sum", "average", "min", "max"] as const;
export type ChartMeasure = NonNullable<ChartConfig["measures"]>[number];

export function ChartMeasures({ measures, fields, onChange }: { measures: ChartMeasure[]; fields: Field[]; onChange: (measures: ChartMeasure[]) => void }) {
  const t = useT();
  const numbers = fields.filter((f) => chartNumberField(f));
  const names = {
    sum: t("Summe", "Sum"),
    average: t("Mittelwert", "Average"),
    min: t("Minimum", "Minimum"),
    max: t("Maximum", "Maximum"),
  } satisfies Record<ChartMeasure["aggregate"], string>;
  const change = (at: number, patch: Partial<ChartMeasure>) => onChange(measures.map((m, i) => (i === at ? { ...m, ...patch } : m)));
  return (
    <>
      {measures.length > 0 && (
        <div className="chart-measures display-grid gap-fixed-8">
          {measures.map((m, i) => (
            <div key={i} className="chart-measure display-grid grid-cols-[minmax(0,_1fr)_minmax(0,_1.4fr)_auto] gap-fixed-6 items-center">
              <Select aria-label={t(`Weiterer Wert ${i + 1}: Berechnung`, `Extra value ${i + 1}: calculation`)} value={m.aggregate} onChange={(e) => {
                const aggregate = measureAggregates.find((value) => value === e.target.value);
                if (aggregate) change(i, { aggregate });
              }}>
                {measureAggregates.map((a) => (
                  <option key={a} value={a}>
                    {names[a]}
                  </option>
                ))}
              </Select>
              <Select aria-label={t(`Weiterer Wert ${i + 1}: Eigenschaft`, `Extra value ${i + 1}: property`)} value={m.field} onChange={(e) => change(i, { field: e.target.value })}>
                {!numbers.some((f) => f.id === m.field) && <option value={m.field}>{t("Nicht verfügbar", "Not available")}</option>}
                {numbers.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </Select>
              <button type="button" className="icon-button" aria-label={t(`Weiteren Wert ${i + 1} entfernen`, `Remove extra value ${i + 1}`)} onClick={() => onChange(measures.filter((_, j) => j !== i))}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      {measures.length < MAX_CHART_MEASURES && numbers.length > 0 && (
        <button type="button" className="button compact chart-measure-add" onClick={() => onChange([...measures, { aggregate: "sum", field: numbers[0].id }])}>
          {t("+ Wert hinzufügen", "+ Add value")}
        </button>
      )}
    </>
  );
}
