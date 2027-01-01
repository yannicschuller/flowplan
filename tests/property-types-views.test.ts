import { test } from "node:test";
import assert from "node:assert/strict";
import type { Field, FieldType, View } from "../lib/types";

// Every property type drawn in every view: nothing shows an id, JSON, a
// stored date or a code. The texts themselves: property-type-matrix.test.ts.
const { makeRow, renderDatabase, rowId } = await import("./helpers/render-database");
const ANNA = "cea38fa8-8e61-4144-aa88-90f1d0c0ffee",
  THERE = "1b0c0c4e-3f6e-4b44-9d43-2c2f1a6a7b10",
  SPRINT = "5b0c0c4e-3f6e-4b44-9d43-2c2f1a6a7b11",
  FILE = "/api/files/7b0c0c4e-3f6e-4b44-9d43-2c2f1a6a7b12";
type Sample = [Partial<Field>, unknown, RegExp];
// [property, stored value, what a view shows of it]
const TYPES: Record<Exclude<FieldType, "text">, Sample> = {
  number: [{ format: "eur" }, 1234.5, /1\.234,50/],
  date: [{}, "2026-12-01", /1\. Dez\. 2026/],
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
  created_at: [{}, undefined, /1\. Dez\. 2026/],
  updated_at: [{}, undefined, /1\. Dez\. 2026/],
  created_by: [{}, undefined, /Anna Schmidt/],
  updated_by: [{}, undefined, /Anna Schmidt/],
  files: [{}, [FILE], /plan\.pdf/],
  id: [{ prefix: "WEB" } as Partial<Field>, undefined, /WEB-1/],
  progress: [{}, undefined, /./],
  time: [{}, 5400, /1h 30m/],
  sprint: [{}, SPRINT, /Sprint 4/],
  aliases: [{}, ["DoD"], /DoD/],
  sla: [{}, "risk", /Gefährdet/],
  last_contact: [{}, "2026-12-01", /1\. Dez\. 2026/],
  next_step: [{}, "2026-12-01", /1\. Dez\. 2026/],
  button: [{ buttonLabel: "Freigeben" }, undefined, /Freigeben/],
};
const title: Field = { id: "title", name: "Name", type: "text" };
const day: Field = { id: "day0", name: "Beginn", type: "date" };
const relation: Field = { id: "relation", name: "relation", type: "relation", relationPage: "there" };
const VIEWS: Partial<Record<View["type"], (id: string) => object>> = {
  table: () => ({}),
  board: (id) => ({ groupBy: id }),
  list: () => ({}),
  gallery: () => ({}),
  feed: () => ({}),
  calendar: (id) => ({ dateField: "day0", calendar: { mode: "month", timeZone: "UTC", showWeekends: true, showFields: [id] } }),
  timeline: (id) => ({ dateField: "day0", timeline: { scale: "month", showWeekends: true, labelFields: [id] } }),
};
// The text people see or hear; links and data attributes may hold ids.
const visible = (html: string) =>
  [...html.split(/<style[\s\S]*?<\/style>/).join("").matchAll(/>([^<]+)<|\s(?:title|aria-label|alt|placeholder)="([^"]*)"/g)].map((m) => m[1] || m[2]).join(" · ").replace(/&quot;/g, '"').replace(/[\u00a0\u202f]/g, " ");

for (const [type, options] of Object.entries(VIEWS) as [View["type"], (id: string) => object][])
  test(`every property type in a ${type}`, async () => {
    const wrong: string[] = [];
    for (const [fieldType, [more, value, shown]] of Object.entries(TYPES) as [FieldType, Sample][]) {
      const field = { id: fieldType, name: fieldType, type: fieldType, ...more } as Field;
      const fields = [title, day, ...(fieldType === "relation" ? [] : [relation]), field];
      const html = await renderDatabase({
        fields,
        rows: [makeRow(1, { title: "Eintrag", day0: new Date().toISOString().slice(0, 10), relation: [THERE], ...(value === undefined ? {} : { [fieldType]: value }) }, { created_by: ANNA, updated_by: ANNA })],
        view: { type, ...options(fieldType) },
        settings: { sprints: [{ id: SPRINT, name: "Sprint 4", start: "2026-12-01", end: "2026-12-14", state: "active" }] },
        data: {
          files: [{ id: FILE.slice(11), url: FILE, name: "plan.pdf", mime: "application/pdf", size: 9 }],
          related: { there: [{ ...makeRow(2, { title: "Druckerei", who: ANNA }), id: THERE, page_id: "there" }] },
          relatedSchemas: { there: [title, { id: "who", name: "Wer", type: "person" }] },
        },
        props: { members: [{ id: ANNA, name: "Anna Schmidt" }] },
      });
      const text = visible(html);
      const raw = /[0-9a-f]{8}-[0-9a-f]{4}-[^ ]*|\{"[^ ]*|\b2026-12-01\b|0\.3000\d*|\brisk\b|\[object/.exec(text.replaceAll(rowId(1), ""));
      if (raw) wrong.push(`${fieldType}: ${raw[0]}`);
      if (!["calendar", "timeline"].includes(type) && !shown.test(text)) wrong.push(`${fieldType}: missing`);
    }
    assert.deepEqual(wrong, []);
  });
