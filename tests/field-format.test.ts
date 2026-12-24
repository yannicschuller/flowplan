import { test } from "node:test";
import assert from "node:assert/strict";
import {
  formatFieldNumber,
  formatNumber,
  formatFieldDate,
  displayText,
  numberFormats,
} from "../modules/database-model/field-format";
import { formatDateValue } from "../modules/shared/date-values";
import { summaryText } from "../modules/databases/database-summary";
import { field as fieldSchema } from "../modules/databases/database-schema";

const nbsp = (s: string) => s.replace(/ | /g, " ");

test("number formats cover currencies, percent, grouping and fixed decimals", () => {
  assert.equal(nbsp(formatNumber(1234.5)), "1.234,5");
  assert.equal(nbsp(formatNumber(1234.5, "plain")), "1234,5");
  assert.equal(nbsp(formatNumber(3, "decimal2")), "3,00");
  assert.equal(nbsp(formatNumber(0.125, "percent")), "12,5 %");
  assert.equal(nbsp(formatNumber(1234.5, "eur")), "1.234,50 €");
  assert.equal(nbsp(formatNumber(10, "usd")), "10,00 $");
  assert.equal(nbsp(formatNumber(10, "jpy")), "10 ¥");
  assert.equal(nbsp(formatNumber(10, "chf")), "10,00 CHF");
  assert.equal(nbsp(formatNumber(-2, "unknown")), "-2");
  assert.ok(Object.keys(numberFormats).length > 35);
});

test("legacy field formats keep the same ISO date and 24-hour presentation", () => {
  const f = (format: string, timeFormat?: "24" | "12") => ({
    format,
    timeFormat,
  });
  assert.equal(formatFieldDate("2026-09-04", f("")), "2026-09-04");
  assert.equal(formatFieldDate("2026-09-04", f("long")), "2026-09-04");
  assert.equal(formatFieldDate("2026-09-04", f("eu")), "2026-09-04");
  assert.equal(formatFieldDate("2026-09-04", f("iso")), "2026-09-04");
  assert.equal(formatFieldDate("2026-09-04", f("us")), "2026-09-04");
  assert.equal(
    formatFieldDate("2026-09-04T14:05:00Z", f("eu", "12"), "UTC"),
    "2026-09-04 14:05",
  );
  assert.equal(
    formatFieldDate("2026-09-04T00:30:00Z", f("iso", "12"), "UTC"),
    "2026-09-04 00:30",
  );
  assert.equal(
    formatDateValue("2026-09-04T14:05:00Z", "Europe/Berlin"),
    "2026-09-04 16:05",
  );
  assert.equal(
    displayText({ type: "number", format: "eur" }, 5).replace(/ /g, " "),
    "5,00 €",
  );
  assert.equal(displayText({ type: "text" }, ["a", "b"]), "a, b");
});

test("summaries use the property format for value calculations only", () => {
  const eur = { type: "number" as const, format: "eur" };
  assert.equal(
    nbsp(
      summaryText(
        { calculation: "sum", value: 12.5, errors: 0, overflow: false },
        eur,
      ),
    ),
    "Σ 12,50 €",
  );
  assert.ok(
    !summaryText(
      { calculation: "count", value: 3, errors: 0, overflow: false },
      eur,
    ).includes("€"),
  );
  assert.equal(
    summaryText(
      {
        calculation: "earliest_date",
        value: "2026-01-02",
        errors: 0,
        overflow: false,
      },
      { type: "date", format: "iso" },
    ).endsWith("2026-01-02"),
    true,
  );
  assert.equal(
    fieldSchema.safeParse({
      id: "d",
      name: "D",
      type: "date",
      timeFormat: "12",
    }).success,
    true,
  );
  assert.equal(
    fieldSchema.safeParse({
      id: "d",
      name: "D",
      type: "date",
      timeFormat: "13",
    }).success,
    false,
  );
});

test("fixed decimals apply to plain numbers, currencies and summaries", () => {
  assert.equal(nbsp(formatNumber(2, "", 1)), "2,0");
  assert.equal(nbsp(formatNumber(1234.567, "eur", 0)), "1.235 €");
  assert.equal(nbsp(formatNumber(0.5, "percent", 0)), "50 %");
  assert.equal(nbsp(formatNumber(3.14159, "plain", 3)), "3,142");
  assert.equal(
    nbsp(
      summaryText(
        { calculation: "average", value: 1.23456, errors: 0, overflow: false },
        { type: "number", decimals: 1 },
      ),
    ),
    "Ø 1,2",
  );
  assert.equal(
    fieldSchema.safeParse({ id: "n", name: "N", type: "number", decimals: 11 })
      .success,
    false,
  );
});

test("star ratings store whole values within the configured maximum", async () => {
  const { numberCell, ratingMax } = await import("../modules/database-model/field-format");
  const { validateFormValues, formConfigSchema } =
    await import("../modules/database-model/form-settings");
  const rating = {
    id: "score",
    name: "Bewertung",
    type: "number" as const,
    rollupDisplay: "rating" as const,
  };
  assert.equal(ratingMax(rating), 5);
  assert.equal(ratingMax({ rollupMax: 40 }), 10);
  assert.equal(fieldSchema.parse(rating).rollupDisplay, "rating");
  assert.equal(numberCell(rating, 4), 4);
  assert.equal(numberCell(rating, null), null);
  assert.throws(() => numberCell(rating, 6), /zwischen 0 und 5/);
  assert.throws(() => numberCell(rating, 2.5), /zwischen/);
  assert.throws(() => numberCell(rating, -1), /zwischen/);
  assert.equal(numberCell({ ...rating, rollupDisplay: undefined }, 2.5), 2.5);
  const config = formConfigSchema.parse({});
  assert.deepEqual(validateFormValues([rating], config, { score: 3 }).cells, {
    score: 3,
  });
  assert.ok(validateFormValues([rating], config, { score: 9 }).errors.score);
});

test("a formula's number without a format: the language's way, no noise, no grouping (#1643)", () => {
  const f = { type: "formula" as const };
  assert.equal(displayText(f, 0.1 + 0.2), formatNumber(0.3, "plain"));
  assert.equal(displayText(f, 42.44), formatNumber(42.44, "plain"));
  assert.equal(displayText(f, 2026), "2026");
  assert.equal(displayText({ ...f, unit: "kg" }, 1234.5), formatFieldNumber(1234.5, { unit: "kg" }));
  assert.equal(displayText(f, "Hallo"), "Hallo");
});
