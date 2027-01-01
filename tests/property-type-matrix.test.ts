import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Field, FieldType } from "../lib/types";

// Every property type in every place that writes a value (#1822, #1823,
// #1643, #1802): one row per type – and per kind of result a formula or
// rollup can have –, one column per place. A type added to FieldType does not
// compile until it has a row here; a place that forgets it shows what is
// stored (an id, JSON, 0.5, 2026-12-01) and fails.
process.env.FLOWPLAN_DATA_DIR = mkdtempSync(join(tmpdir(), "flowplan-matrix-"));
const { cellLabel, numberField } = await import("../lib/cell-label");
const { clipboardCell } = await import("../lib/database-clipboard");
const { databaseGroups, canGroupField } = await import("../lib/database-groups");
const { chartDateLabel, chartGroupField, chartPoints } = await import("../lib/database-chart");
const { cell } = await import("../lib/displays/render/format");
const { eventValues } = await import("../lib/calendar-event-text");
const { placeholderValue } = await import("../lib/record-placeholders");
const { publicText } = await import("../lib/public-value");
const { publicField } = await import("../lib/shared-content");
const { valueText } = await import("../lib/mobile-widgets");
const { databaseCsv } = await import("../lib/database-csv");
const { RollupValue } = await import("../components/rollup-value");
const { displayText } = await import("../lib/field-format");
const { titleDisplayText } = await import("../lib/title-input");

const ANNA = "cea38fa8-8e61-4144-aa88-90f1d0c0ffee",
  RECORD = "1b0c0c4e-3f6e-4b44-9d43-2c2f1a6a7b10",
  SPRINT = "5b0c0c4e-3f6e-4b44-9d43-2c2f1a6a7b11",
  FILE = "/api/files/7b0c0c4e-3f6e-4b44-9d43-2c2f1a6a7b12";
const members = [{ id: ANNA, name: "Anna Schmidt" }];
const sprints = [{ id: SPRINT, name: "Sprint 4" }];
const files = [{ url: FILE, name: "plan.pdf" }];
const linked: Field[] = [
  { id: "title", name: "Name", type: "text" },
  { id: "who", name: "Wer", type: "person" },
  { id: "day", name: "Tag", type: "date" },
  { id: "price", name: "Preis", type: "number", format: "eur" },
  { id: "todo", name: "Punkte", type: "checklist" },
  { id: "back", name: "Zurück", type: "relation", relationPage: "there" },
  { id: "note", name: "Notiz", type: "text" },
  { id: "ok", name: "Fertig", type: "checkbox" },
  { id: "weight", name: "Gewicht", type: "number", unit: "kg", decimals: 1 },
  { id: "gross", name: "Brutto", type: "formula", format: "eur" },
  { id: "sum", name: "Summe", type: "rollup", relationField: "back", rollupField: "price", aggregate: "sum" },
  { id: "share", name: "Anteil", type: "rollup", relationField: "back", rollupField: "ok", aggregate: "percent_checked" },
];
const related = { there: [{ id: RECORD, cells: { title: "Druckerei" } }] };
const schemas = { there: linked };

// `text`: what people read. `not`: what must never show. `places`: places
// that say it another way on purpose, with their own text.
type Place = "label" | "clipboard" | "group" | "chart" | "display" | "event" | "placeholder" | "public" | "widget" | "title";
type Sample = { field?: Partial<Field>; value: unknown; text: string; places?: Partial<Record<Place, string>> };
const rollup = (rollupField: string, aggregate: Field["aggregate"], value: unknown, text: string, places?: Sample["places"]): Sample => ({
  field: { relationField: "rel", rollupField, aggregate },
  value,
  text,
  places,
});
const list = { clipboard: "", placeholder: "" };
const SAMPLES: Record<FieldType, Sample[]> = {
  text: [{ value: "**Fett** und mehr", text: "Fett und mehr" }],
  number: [
    { field: { format: "eur" }, value: 1234.5, text: "1.234,50 €" },
    { field: { unit: "kg" }, value: 0.5, text: "0,5 kg" },
    { value: 0, text: "0" },
    { field: { format: "percent" }, value: -0.25, text: "-25 %" },
  ],
  date: [
    { value: "2026-12-01", text: "1. Dez. 2026" },
    { field: { format: "eu" }, value: "2026-12-01", text: "01.12.2026" },
    { value: "2026-12-01T09:30", text: "1. Dez. 2026, 09:30 (UTC+00:00)", places: { display: "1. Dez. 2026, 09:30", placeholder: "1. Dez. 2026, 09:30", widget: "1. Dez. 2026, 09:30", chart: "Dez. 2026" } },
  ],
  select: [{ field: { options: ["Offen"] }, value: "Offen", text: "Offen" }],
  multiselect: [{ field: { options: ["A", "B"] }, value: ["A", "B"], text: "A, B" }],
  checkbox: [{ value: true, text: "✓ Feld", places: { clipboard: "Ja", public: "Ja", group: "Abgehakt", chart: "Abgehakt", display: "✓", placeholder: "✓", title: "✓" } }],
  url: [{ value: "https://example.org/a", text: "https://example.org/a" }],
  email: [{ value: "a@example.org", text: "a@example.org" }],
  phone: [{ value: "+49 30 1234", text: "+49 30 1234" }],
  checklist: [{ value: [{ text: "Milch", done: true }, { text: "Brot", done: false }], text: "1/2", places: { clipboard: "[x] Milch; [ ] Brot", placeholder: "Milch, Brot", widget: "2" } }],
  person: [{ value: ANNA, text: "Anna Schmidt" }],
  relation: [{ field: { relationPage: "there" }, value: [RECORD], text: "Druckerei", places: { widget: "1" } }],
  rollup: [
    // Sums and averages in the currency and unit of what they are worked out
    // from, through formulas and other rollups; counts and shares without.
    // A placeholder reads no other database.
    rollup("price", "sum", 1234.5, "1.234,50 €", { placeholder: "1.234,5" }),
    rollup("price", "average", 10 / 3, "3,33 €", { placeholder: "3,33" }),
    rollup("weight", "max", 12.5, "12,5 kg", { placeholder: "12,5" }),
    rollup("gross", "range", 20, "20,00 €", { placeholder: "20" }),
    rollup("sum", "min", 5, "5,00 €", { placeholder: "5" }),
    rollup("share", "average", 0.5, "50 %", { placeholder: "0,5" }),
    rollup("price", "count", 3, "3"),
    rollup("price", "count_values", 3, "3"),
    rollup("price", "percent_empty", 0.5, "50 %"),
    rollup("ok", "percent_checked", 0.5, "50 %"),
    rollup("day", "earliest_date", "2026-12-01", "1. Dez. 2026"),
    rollup("who", "show_original", [ANNA], "Anna Schmidt", list),
    rollup("back", "show_original", [RECORD], "Druckerei", list),
    rollup("day", "show_original", ["2026-12-01"], "1. Dez. 2026", list),
    rollup("price", "show_unique", [1234.5], "1.234,50 €", list),
    rollup("todo", "show_original", [{ text: "a", done: true }], "1/1", list),
    rollup("note", "show_original", ["**Fett**"], "Fett", list),
    rollup("ok", "show_original", [true], "Ja", list),
  ],
  formula: [
    { value: 0.1 + 0.2, text: "0,3" },
    { field: { format: "eur" }, value: 1353.28, text: "1.353,28 €" },
    { field: { format: "date" }, value: "2026-12-01", text: "1. Dez. 2026" },
    { value: "Hallo", text: "Hallo" },
    { value: true, text: "Ja" },
    { value: false, text: "Nein" },
  ],
  created_at: [{ value: "2026-12-01 09:30:00", text: "1. Dez. 2026, 09:30 (UTC+00:00)", places: { display: "1. Dez. 2026, 09:30", placeholder: "1. Dez. 2026, 09:30", widget: "1. Dez. 2026, 09:30", chart: "Dez. 2026" } }],
  updated_at: [{ value: "2026-12-01 09:30:00", text: "1. Dez. 2026, 09:30 (UTC+00:00)", places: { display: "1. Dez. 2026, 09:30", placeholder: "1. Dez. 2026, 09:30", widget: "1. Dez. 2026, 09:30", chart: "Dez. 2026" } }],
  created_by: [{ value: ANNA, text: "Anna Schmidt" }],
  updated_by: [{ value: ANNA, text: "Anna Schmidt" }],
  files: [{ value: [FILE], text: "plan.pdf", places: { display: "1", widget: "1" } }],
  id: [{ value: "WEB-12", text: "WEB-12" }],
  progress: [{ value: 0.5, text: "50 %" }],
  time: [{ value: 5400, text: "1h 30m", places: { placeholder: "1.5 h", widget: "1.5 h" } }],
  sprint: [{ value: SPRINT, text: "Sprint 4" }],
  aliases: [{ value: ["DoD", "Fertig"], text: "DoD, Fertig" }],
  sla: [{ value: "risk", text: "Gefährdet" }],
  last_contact: [{ value: "2026-12-01", text: "1. Dez. 2026" }],
  next_step: [{ value: "2026-12-01", text: "1. Dez. 2026" }],
  // No value anywhere (#2087).
  button: [{ field: { buttonLabel: "Freigeben" }, value: undefined, text: "" }],
};
const de = (text: string) => text;
const plain = (text: string) => text.replace(/[\u00a0\u202f\u2009]/g, " ");
const relation: Field = { id: "rel", name: "Bezug", type: "relation", relationPage: "there" };
const title: Field = { id: "title", name: "Name", type: "text" };
const samples = (Object.entries(SAMPLES) as [FieldType, Sample[]][]).flatMap(([type, all]) =>
  all.map((s) => ({ ...s, type, field: { id: "f", name: "Feld", type, ...s.field } as Field, at: `${type} ${JSON.stringify(s.field?.aggregate ?? s.field?.format ?? "")} ${JSON.stringify(s.value)}` })),
);
const ctx = (field: Field) => ({ fields: [title, relation, field], members, related, schemas, sprints, files, zone: "UTC", t: de });

const PLACES: Record<Place, (field: Field, value: unknown) => string | null | Promise<string | null>> = {
  label: (f, v) => cellLabel(f, v, ctx(f)),
  clipboard: (f, v) => clipboardCell(f, v, { ...ctx(f), yes: "Ja", no: "Nein", untitled: "Ohne Titel", unavailable: "Nicht verfügbar" }, f.type === "text"),
  // Tables, boards, lists and galleries by group; one entry of a list each.
  group: (f, v) => (canGroupField(f) ? databaseGroups([{ id: "r", cells: { f: v } } as never], f, related as never, members, de, ctx(f)).filter((g) => g.rows.length).map((g) => g.label).join(", ") : null),
  chart: (f, v) =>
    chartGroupField(f)
      ? chartPoints([{ id: "r", cells: { f: v } } as never], [title, relation, f], { kind: "bar", xField: "f", aggregate: "count", dateBucket: "day", order: "label_asc", includeEmpty: true, showValues: true }, related as never, members, de, { schemas, sprints })
          .map((p) => chartDateLabel(p.key, p.label, numberField(f, ctx(f)), "day", de))
          .join(", ")
      : null,
  display: (f, v) => cell(f, v, { fields: [title, relation, f], members: new Map([[ANNA, "Anna Schmidt"]]), related: related as never, schemas, sprints, lang: "de", zone: "UTC", hour12: false })?.text ?? "",
  event: (f, v) => eventValues(f, v, ctx(f)).join(", "),
  placeholder: (f, v) =>
    f.type === "text" ? null : placeholderValue(f, v, { tag: "de-DE", zone: "UTC", person: () => "Anna Schmidt", relation: () => ["Druckerei"], file: () => "plan.pdf", sprint: () => "Sprint 4" }),
  // Formulas show there when everything they read does.
  public: (f, v) => (publicField(f) || f.type === "formula" ? publicText(f, v, { ...ctx(f), t: de }) : null),
  widget: (f, v) => (["person", "created_by", "updated_by"].includes(f.type) || (f.type === "rollup" && Array.isArray(v)) ? null : valueText(f, v, { ...ctx(f), zone: "UTC", sprints })),
  // The properties a title can be (lib/title-input.ts).
  title: (f, v) => (["number", "date", "formula", "rollup", "person", "created_by", "updated_by", "created_at", "updated_at", "checkbox", "multiselect", "id", "relation"].includes(f.type) && !(f.type === "rollup" && Array.isArray(v)) ? titleDisplayText(f, v, ctx(f)) : null),
};

for (const place of Object.keys(PLACES) as Place[])
  test(`every property type reads the same: ${place}`, async () => {
    const wrong: string[] = [];
    for (const s of samples) {
      const shown = await PLACES[place](s.field, s.value);
      if (shown === null || s.places?.[place] === "" ) continue;
      const wanted = s.places?.[place] ?? s.text;
      // A chart by day groups times by their day.
      if (place === "chart" && s.places?.chart?.startsWith("Dez")) {
        if (shown !== "1. Dez. 2026") wrong.push(`${s.at}: ${shown}`);
        continue;
      }
      if (plain(shown) !== wanted) wrong.push(`${s.at}: „${shown}“ statt „${wanted}“`);
    }
    assert.deepEqual(wrong, []);
  });

test("a rollup in a cell says what the label says", () => {
  for (const s of samples.filter((x) => x.type === "rollup")) {
    const html = renderToStaticMarkup(createElement(RollupValue, { field: s.field, value: s.value, names: ctx(s.field) }));
    assert.equal(plain(html.split(/<[^>]+>/).join("")), s.text, s.at);
  }
  // Why there is no result, in words.
  assert.equal(cellLabel({ ...SAMPLES.rollup[0].field, id: "f", name: "F", type: "rollup" } as Field, "#ACCESS", { t: de }), "Kein Zugriff auf die verknüpfte Datenbank");
});

test("calculations over a rollup are written like its cells", async () => {
  const { numberFields } = await import("../lib/cell-label");
  const { summaryText } = await import("../lib/database-summary");
  const { chartNumberText } = await import("../lib/database-chart");
  const of = (rollupField: string, aggregate: Field["aggregate"]) => numberFields([title, relation, { id: "f", name: "F", type: "rollup", relationField: "rel", rollupField, aggregate }], schemas);
  const footer = (fields: Field[]) => plain(summaryText({ calculation: "sum", value: 2469, errors: 0 } as never, fields[2]));
  assert.equal(footer(of("price", "sum")), "Σ 2.469,00 €");
  assert.equal(footer(of("price", "count")), "Σ 2.469");
  assert.equal(plain(chartNumberText(2469, "sum", "f", of("price", "sum"))), "2.469,00 €");
  // Not to be read (another space, a hidden property): the plain number.
  assert.equal(cellLabel(of("price", "sum")[0], 1, {}), "1");
  assert.equal(cellLabel({ id: "f", name: "F", type: "rollup", relationField: "rel", rollupField: "price", aggregate: "sum" }, 1234.5, { fields: [relation], schemas: {} }), "1.234,5");
});

test("no place shows an id, JSON or rounding noise, and empty stays empty", async () => {
  for (const s of samples)
    for (const place of Object.keys(PLACES) as Place[]) {
      const shown = (await PLACES[place](s.field, s.value)) ?? "";
      assert.doesNotMatch(shown, /[0-9a-f]{8}-[0-9a-f]{4}-|\{"|0000000/, `${place}: ${s.at}`);
      for (const empty of [null, undefined, "", []]) {
        if (s.type === "checkbox" || ["group", "chart"].includes(place)) continue;
        assert.equal((await PLACES[place](s.field, empty)) || "", "", `${place}: ${s.type} without a value`);
      }
    }
});

test("exports keep what is stored, but never an id", () => {
  for (const s of samples) {
    const csv = databaseCsv([s.field], [title, relation, s.field], [{ cells: { f: s.value } }], {
      members: members.map((m) => ({ ...m, email: "anna@example.org" })), related, relatedSchemas: schemas, files, sprints, untitled: "Ohne Titel", unavailable: "Nicht verfügbar",
    });
    assert.doesNotMatch(csv, /[0-9a-f]{8}-[0-9a-f]{4}-/, s.at);
  }
});

test("groups by name keep the order of the stored values", async () => {
  const { configuredGroups } = await import("../lib/database-groups");
  const day: Field = { id: "f", name: "Tag", type: "date" };
  const rows = ["2027-01-02", "2026-12-01", "2026-02-10"].map((v, i) => ({ id: String(i), cells: { f: v } }) as never);
  const view = { id: "v", name: "V", type: "board", filters: [], sorts: [], groupSettings: { sort: "asc", hideEmpty: true, collapsed: [] } } as never;
  assert.deepEqual(configuredGroups(databaseGroups(rows, day, {}, [], de), view).map((g) => g.label), ["10. Feb. 2026", "1. Dez. 2026", "2. Jan. 2027"]);
});

test("published values are written in the visitor's language", () => {
  const f = (type: FieldType, more: Partial<Field> = {}) => ({ id: "f", name: "F", type, ...more }) as Field;
  const en = { t: (_: string, text: string) => text, tag: "en-US", hours: 12 as const };
  assert.equal(publicText(f("date"), "2026-12-01", en), "Dec 1, 2026");
  assert.equal(publicText(f("number"), 1234.5, en), "1,234.5");
  assert.equal(publicText(f("formula"), 0.5, en), "0.5");
  assert.equal(publicText(f("created_at"), "2026-12-01 21:05:00", en), "Dec 1, 2026, 9:05 PM (UTC+00:00)");
  assert.equal(publicText(f("sla"), "risk", en), "At risk");
  assert.equal(publicText(f("checkbox"), false, en), "No");
  assert.equal(displayText(f("rollup", { aggregate: "percent_checked" }), 0.5, "UTC", 24, "en-US"), "50%");
});

test("a survey's number is typed as text and read like every other number", async () => {
  const { NumberTextInput } = await import("../components/number-text-input");
  assert.match(renderToStaticMarkup(createElement(NumberTextInput, { value: 1234.56, onValue: () => {} })), /type="text"/);
  const source = (await import("node:fs")).readFileSync(new URL("../components/survey-runner.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /type="number"|number: "number"/, "a number field drops or misreads 1.234,56");
  assert.match(source, /onUnreadable=\{set\}/, "what is no number reaches the check");
});
