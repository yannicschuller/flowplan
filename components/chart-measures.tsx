"use client";
// "Weitere Werte" of a chart: up to four more values next to the main one,
// each with its own calculation. In the settings of the chart view
// (components/database-chart.tsx) and of a dashboard's chart tile (#1812).
import { useT } from "./i18n";
import { Select } from "./select";
import { chartNumberField, type ChartConfig } from "@/lib/database-chart";
import type { Field } from "@/lib/types";

export const MAX_CHART_MEASURES = 4;
export type ChartMeasure = NonNullable<ChartConfig["measures"]>[number];

export function ChartMeasures({ measures, fields, onChange }: { measures: ChartMeasure[]; fields: Pick<Field, "id" | "name" | "type">[]; onChange: (measures: ChartMeasure[]) => void }) {
  const t = useT();
  const numbers = fields.filter((f) => chartNumberField(f as Field));
  const names: Record<ChartMeasure["aggregate"], string> = {
    sum: t("Summe", "Sum"),
    average: t("Mittelwert", "Average"),
    min: t("Minimum", "Minimum"),
    max: t("Maximum", "Maximum"),
  };
  const change = (at: number, patch: Partial<ChartMeasure>) => onChange(measures.map((m, i) => (i === at ? { ...m, ...patch } : m)));
  return (
    <>
      {measures.length > 0 && (
        <div className="chart-measures">
          {measures.map((m, i) => (
            <div key={i} className="chart-measure">
              <Select aria-label={t(`Weiterer Wert ${i + 1}: Berechnung`, `Extra value ${i + 1}: calculation`)} value={m.aggregate} onChange={(e) => change(i, { aggregate: e.target.value as ChartMeasure["aggregate"] })}>
                {(["sum", "average", "min", "max"] as const).map((a) => (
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
