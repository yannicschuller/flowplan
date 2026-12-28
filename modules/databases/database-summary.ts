import { isCellNumber, isCellText } from "@/modules/database-model/empty-value";
import { columnCalculations, type ColumnCalculation, type CalculationChoice } from "@/modules/shared/column-calculations";
export { columnCalculations, type ColumnCalculation, type CalculationChoice } from "@/modules/shared/column-calculations";
import { LOCALE_TAG } from "@/modules/i18n/locale-tag";
import { UNIT_SPACE, fieldUnit, calculatedNumberText, formatFieldDate, formatFieldNumber, formulaNumberFormat } from "@/modules/database-model/field-format";
import type { Field, Row } from "@/modules/shared/types";
import { isFormulaError } from "@/modules/shared/formula";
import { z } from "zod";
import { aggregateRollup, allowedAggregates, aggregateNames, emptyRollupValue, numericAggregates, checkboxAggregates, dateAggregates, percentAggregate } from "@/modules/database-model/rollups";
import {
  validDateValue,
  isTimed,
  hasOffset,
  sqlTimestampToIso,
} from "@/modules/shared/date-values";

// Parse entries explicitly: a record parser drops the valid imported ID __proto__.
export const calculationsSchema = z.preprocess(
  (value) =>
    z.util.isObject(value)
      ? Object.entries(value)
      : undefined,
  z
    .array(
      z.tuple([
        z.string().min(1).max(500),
        z.enum(["none", ...columnCalculations]),
      ]),
    )
    .max(80)
    .transform((entries): Record<string, CalculationChoice> =>
      Object.fromEntries(entries),
    ),
);
export function calculationFor(
  settings: Record<string, CalculationChoice> | undefined,
  id: string,
) {
  return settings && Object.hasOwn(settings, id) ? settings[id] : undefined;
}
export function calculationOptions(field: Field): ColumnCalculation[] {
  const allowed = allowedAggregates(field);
  return columnCalculations.filter(
    (a) =>
      allowed.includes(a) ||
      (["formula", "rollup"].includes(field.type) &&
        (checkboxAggregates.has(a) || dateAggregates.has(a))),
  );
}
export const calculationName = (choice: CalculationChoice | "auto") =>
  choice === "auto"
    ? "Automatisch"
    : choice === "none"
      ? "Keine Berechnung"
      : choice === "count"
        ? "Einträge zählen"
        : aggregateNames[choice];
export function availableCalculations(
  settings: Record<string, CalculationChoice>,
  fields: Field[],
) {
  return Object.fromEntries(
    Object.entries(settings).filter(([id, choice]) => {
      const field = fields.find((f) => f.id === id);
      return (
        field &&
        (choice === "none" || calculationOptions(field).includes(choice))
      );
    }),
  );
}
export function validateCalculations(
  settings: Record<string, CalculationChoice> | undefined,
  fields: Field[],
  previous: Field[] = [],
) {
  if (!settings) return undefined;
  const valid = availableCalculations(settings, fields);
  for (const key of Object.keys(settings)) {
    if (Object.hasOwn(valid, key)) continue;
    const old = previous.find((f) => f.id === key);
    const current = fields.find((f) => f.id === key);
    // Removing or changing a property also removes its obsolete calculation.
    if (old && (!current || current.type !== old.type)) continue;
    throw new Error(
      "Berechnung verweist auf eine unbekannte oder ungeeignete Eigenschaft.",
    );
  }
  return valid;
}
export type ColumnSummary = {
  calculation: ColumnCalculation;
  value: unknown;
  errors: number;
  overflow: boolean;
};
export function columnSummary(
  field: Field,
  rows: Pick<Row, "cells">[],
  choice?: CalculationChoice,
): ColumnSummary | null {
  if (choice === "none") return null;
  if (!choice) {
    const result = numericSummary(field, rows);
    return result
      ? {
          calculation: "sum",
          value: result.sum,
          errors: result.errors,
          overflow: result.sum === null,
        }
      : null;
  }
  if (!calculationOptions(field).includes(choice)) return null;
  if (choice === "count")
    return {
      calculation: choice,
      value: rows.length,
      errors: 0,
      overflow: false,
    };
  const values: unknown[] = [];
  let errors = 0;
  for (const row of rows) {
    let value = Object.hasOwn(row.cells, field.id)
      ? row.cells[field.id]
      : undefined;
    if (["formula", "rollup"].includes(field.type) && isFormulaError(value)) {
      errors++;
      continue;
    }
    if (numericAggregates.has(choice) && !emptyRollupValue(value)) {
      const numeric =
        isCellNumber(value)
          ? value
          : field.type === "number" && isCellText(value) && value.trim()
            ? Number(value)
            : NaN;
      if (!Number.isFinite(numeric)) {
        errors++;
        continue;
      }
      value = numeric;
    }
    if (checkboxAggregates.has(choice)) {
      if (emptyRollupValue(value)) value = false;
      else if (value !== true && value !== false) {
        errors++;
        continue;
      }
    }
    if (dateAggregates.has(choice) && !emptyRollupValue(value)) {
      if (
        ["created_at", "updated_at"].includes(field.type) &&
        isCellText(value)
      )
        value = sqlTimestampToIso(value);
      if (!validDateValue(value)) {
        errors++;
        continue;
      }
      if (isTimed(value) && !hasOffset(value)) value += "Z";
    }
    values.push(value);
  }
  let value = aggregateRollup(values, choice, field.type);
  if (
    (choice === "average" || choice === "median") &&
    isCellNumber(value) &&
    !Number.isFinite(value)
  ) {
    const numbers = values
      .filter(isCellNumber)
      .sort((a, b) => a - b);
    if (numbers.length)
      value =
        choice === "average"
          ? numbers.reduce((sum, n) => sum + n / numbers.length, 0)
          : numbers.length % 2
            ? numbers[Math.floor(numbers.length / 2)]
            : numbers[numbers.length / 2 - 1] / 2 +
              numbers[numbers.length / 2] / 2;
  }
  const overflow = isCellNumber(value) && !Number.isFinite(value);
  return {
    calculation: choice,
    value: overflow ? null : value,
    errors,
    overflow,
  };
}
export function summaryText(
  result: ColumnSummary,
  field?: Pick<Field, "type" | "format" | "timeFormat" | "decimals" | "unit" | "aggregate">,
  // Translates the German labels (useT() of the client).
  tr: (text: string) => string = (text) => text,
) {
  const label =
    result.calculation === "sum"
      ? "Σ"
      : result.calculation === "average"
        ? "Ø"
        : tr(calculationName(result.calculation));
  // Calculations in the property's own terms: its format and unit (#522);
  // counts and shares stay plain.
  const valued = ["sum", "average", "median", "min", "max", "range"].includes(result.calculation);
  const unit = valued && (field?.type === "number" || field?.type === "formula") ? fieldUnit(field) : "";
  const value = result.overflow
    ? tr("Zahlenbereich überschritten")
    : result.value === null || result.value === undefined
      ? tr("Keine Werte")
      : isCellNumber(result.value) &&
          field?.type === "number" &&
          (field.format || field.decimals !== undefined) &&
          valued
        ? formatFieldNumber(result.value, field)
        : isCellNumber(result.value) && valued && ((field?.type === "formula" && formulaNumberFormat(field)) || (field?.type === "rollup" && percentAggregate(field.aggregate)))
          ? calculatedNumberText(result.value, field, LOCALE_TAG, field?.type === "rollup" ? 2 : 4)
          : isCellNumber(result.value)
          ? new Intl.NumberFormat(LOCALE_TAG, {
              maximumFractionDigits: 4,
              ...(percentAggregate(result.calculation) &&
                  { style: "percent" as const }),
            }).format(result.value) + (unit && Number.isFinite(result.value) ? UNIT_SPACE + unit : "")
          : field?.type === "date"
            ? formatFieldDate(result.value, field, "UTC")
            : formatFieldDate(result.value, undefined, "UTC");
  return `${label} ${value}${result.errors ? ` (${result.errors} ${tr("fehlerhaft")})` : ""}`;
}

// Rows must already contain computed cells and match the active filters.
export function numericSummary(field: Field, rows: Pick<Row, "cells">[]) {
  if (!["number", "formula", "rollup"].includes(field.type)) return null;
  let sum = 0,
    count = 0,
    errors = 0;
  for (const row of rows) {
    const value = Object.hasOwn(row.cells, field.id)
      ? row.cells[field.id]
      : undefined;
    if (value === null || value === undefined || value === "") continue;
    if (isFormulaError(value)) {
      errors++;
      continue;
    }
    const number = field.type === "number" ? Number(value) : value;
    if (!isCellNumber(number)) return null;
    if (!Number.isFinite(number)) {
      errors++;
      continue;
    }
    count++;
    sum += number;
  }
  if (!count && field.type !== "number" && !errors) return null;
  return { sum: Number.isFinite(sum) ? sum : null, count, errors };
}
