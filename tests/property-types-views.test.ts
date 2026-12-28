import { test } from "node:test";
import assert from "node:assert/strict";
import { keysOf } from "./helpers/keys-of";
import type { Field, FieldType, Row, View } from "../modules/shared/types";

// Every property type drawn in every view: nothing shows an id, JSON, a
// stored time or a code; a date reads 2026-12-01 in K-Note, which is how a day
// is stored. The texts themselves: property-type-matrix.test.ts.
const { makeRow, renderDatabase, rowId } = await import("./helpers/render-database");
const ANNA = "cea38fa8-8e61-4144-aa88-90f1d0c0ffee",
  THERE = "1b0c0c4e-3f6e-4b44-9d43-2c2f1a6a7b10",
  SPRINT = "5b0c0c4e-3f6e-4b44-9d43-2c2f1a6a7b11",
  FILE = "/api/files/7b0c0c4e-3f6e-4b44-9d43-2c2f1a6a7b12";
type Sample = [Partial<Field>, Row["cells"][string], RegExp];
// [property, stored value, what a view shows of it]
const TYPES = {
  number: [{ format: "eur" }, 1234.5, /1\.234,50/],
  date: [{}, "2026-12-01", /2026-12-01/],
  select: [{ options: ["Offen"] }, "Offen", /Offen/],
  multiselect: [{ options: ["Alpha"] }, ["Alpha"], /Alpha/],
  checkbox: [{}, true, /./],
  url: [{}, "https://example.org/a", /example\.org/],
  email: [{}, "a@example.org", /a@example\.org/],
  phone: [{}, "+49 30 1234", /\+49 30 1234/],
  checklist: [{}, [{ id: "a", text: "Milch", done: true }, { id: "b", text: "Brot", done: false }], /1\/2/],
  person: [{}, ANNA, /Anna Schmidt/],
  relation: [{ relationPage: "there" }, [THERE], /Druckerei/],
  rollup: [{ relationField: "relation", rollupField: "who", aggregate: "show_original" }, undefined, /Anna Schmidt/],
  formula: [{ formula: "0.1 + 0.2" }, undefined, /0,3/],
  created_at: [{}, undefined, /2026-12-01/],
  updated_at: [{}, undefined, /2026-12-01/],
  created_by: [{}, undefined, /Anna Schmidt/],
  updated_by: [{}, undefined, /Anna Schmidt/],
  files: [{}, [FILE], /plan\.pdf/],
  id: [{ prefix: "WEB" }, undefined, /WEB-1/],
  progress: [{}, undefined, /./],
  time: [{}, 5400, /1h 30m/],
  sprint: [{}, SPRINT, /Sprint 4/],
  aliases: [{}, ["DoD"], /DoD/],
  sla: [{}, "risk", /Gefährdet/],
  last_contact: [{}, "2026-12-01", /2026-12-01/],
  next_step: [{}, "2026-12-01", /2026-12-01/],
} satisfies Record<Exclude<FieldType, "text">, Sample>;
const title: Field = { id: "title", name: "Name", type: "text" };
const day: Field = { id: "day0", name: "Beginn", type: "date" };
const relation: Field = { id: "relation", name: "relation", type: "relation", relationPage: "there" };
type Options = (id: string) => Partial<View>;
const VIEWS = {
  table: () => ({}),
  board: (id) => ({ groupBy: id }),
  list: () => ({}),
  gallery: () => ({}),
  feed: () => ({}),
  calendar: (id) => ({ dateField: "day0", calendar: { mode: "month", timeZone: "UTC", showWeekends: true, showFields: [id] } }),
  timeline: (id) => ({ dateField: "day0", timeline: { scale: "month", showWeekends: true, labelFields: [id] } }),
} satisfies Partial<Record<View["type"], Options>>;
// The text people see or hear; links and data attributes may hold ids.
const visible = (html: string) =>
  [...html.split(/<style[\s\S]*?<\/style>/).join("").matchAll(/>([^<]+)<|\s(?:title|aria-label|alt|placeholder)="([^"]*)"/g)].map((m) => m[1] || m[2]).join(" · ").replace(/&quot;/g, '"').replace(/[\u00a0\u202f]/g, " ");

for (const type of keysOf(VIEWS))
  test(`every property type in a ${type}`, async () => {
    const wrong: string[] = [];
    const options: Options = VIEWS[type];
    for (const fieldType of keysOf(TYPES)) {
      const [more, value, shown]: Sample = TYPES[fieldType];
      const field: Field = { id: fieldType, name: fieldType, type: fieldType, ...more };
      const fields = [title, day, ...(fieldType === "relation" ? [] : [relation]), field];
      const html = await renderDatabase({
        fields,
        rows: [makeRow(1, { title: "Eintrag", day0: new Date().toISOString().slice(0, 10), relation: [THERE], ...(value !== undefined && { [fieldType]: value }) }, { created_by: ANNA, updated_by: ANNA })],
        view: { type, ...options(fieldType) },
        settings: { sprints: [{ id: SPRINT, name: "Sprint 4", start: "2026-12-01", end: "2026-12-14", goal: "", state: "active" }] },
        data: {
          files: [{ url: FILE, name: "plan.pdf", mime: "application/pdf" }],
          related: { there: [{ ...makeRow(2, { title: "Druckerei", who: ANNA }), id: THERE, page_id: "there" }] },
          relatedSchemas: { there: [title, { id: "who", name: "Wer", type: "person" }] },
        },
        props: { members: [{ id: ANNA, name: "Anna Schmidt", email: "anna@example.org", disabled: 0 }] },
      });
      const text = visible(html);
      const raw = /[0-9a-f]{8}-[0-9a-f]{4}-[^ ]*|\{"[^ ]*|\b2026-12-01T|0\.3000\d*|\brisk\b|\[object/.exec(text.replaceAll(rowId(1), ""));
      if (raw) wrong.push(`${fieldType}: ${raw[0]}`);
      if (!["calendar", "timeline"].includes(type) && !shown.test(text)) wrong.push(`${fieldType}: missing`);
    }
    assert.deepEqual(wrong, []);
  });
