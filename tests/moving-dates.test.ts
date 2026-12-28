// Moving values of the date comparisons (#1863): "before today", "on or
// after the start of the week" – worked out at `now` in the condition's
// time zone, never stored as a date.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { conditionTimeZone, filterSchema, hasRelativeFilters, matches, matchesFilterGroup, movedByOperator, relativeDays, usesMovingDate } from "../lib/database-filters";
import { isMovingDate, MOVING_DATES, movingDate, movingDateText, movingOffset } from "../lib/moving-dates";
import { relativeDateWindow } from "../lib/relative-dates";
import { filterChipText, filterSentence } from "../lib/database-phone";
import { cellsFromFilters } from "../lib/filter-cells";
import { MovingDate } from "../components/moving-date";
import { queryRows } from "../lib/database";
import type { Field, Filter, FilterGroup, Row, View } from "../lib/types";

const BERLIN = "Europe/Berlin";
const due: Field = { id: "due", name: "Fällig", type: "date" },
  title: Field = { id: "title", name: "Name", type: "text" },
  created: Field = { id: "created", name: "Erstellt", type: "created_at" },
  formula: Field = { id: "f", name: "Frist", type: "formula", formula: "" };
// Wednesday, 1 April 2026, 00:30 in Berlin; still 31 March in UTC.
const now = new Date("2026-03-31T22:30:00Z");
const f = (op: Filter["op"], value: string, extra: Partial<Filter> = {}): Filter => ({ field: "due", op, value, timeZone: BERLIN, ...extra });
const holds = (day: unknown, condition: Filter, at = now, field = due) => matches({ [field.id]: day }, { ...condition, field: field.id }, field, at);
const group = (...rules: Filter[]): FilterGroup => ({ kind: "group", join: "and", rules: rules.map((r) => ({ ...r, kind: "condition" as const })) });

test("tokens stand for a day in the time zone", () => {
  const at = (value: string, zone = BERLIN) => movingDate(value, zone, now);
  assert.deepEqual(MOVING_DATES.map((v) => at(v)), ["2026-04-01", "2026-03-31", "2026-04-02", "2026-03-30", "2026-04-05", "2026-04-01", "2026-04-30", "2026-01-01", "2026-12-31"]);
  assert.equal(at("@today", "UTC"), "2026-03-31");
  assert.equal(at("@month_start", "UTC"), "2026-03-01");
  assert.equal(at("@today+30"), "2026-05-01");
  assert.equal(at("@today-90"), "2026-01-01");
  assert.equal(at("@today", "No/Where"), null);
  // The same week as the relative periods: Monday to Sunday.
  const week = relativeDateWindow("this_week", BERLIN, undefined, now)!;
  assert.equal(Date.parse(at("@week_start")!) / 86_400_000, week.start);
  assert.equal(Date.parse(at("@week_end")!) / 86_400_000, week.end - 1);
  for (const bad of ["today", "@Today", "@today+0", "@today+07", "@today+36601", "@today+1.5", "@today +1", "@week", "@me", "", undefined, 5]) assert.equal(isMovingDate(bad), false, String(bad));
  assert.equal(movingOffset("@today-36600"), -36600);
});

test("a leap day, the turn of the year and the clock change", () => {
  assert.equal(movingDate("@today+1", "UTC", new Date("2028-02-28T12:00:00Z")), "2028-02-29");
  assert.equal(movingDate("@month_end", "UTC", new Date("2028-02-10T12:00:00Z")), "2028-02-29");
  assert.equal(movingDate("@week_start", "UTC", new Date("2027-01-01T12:00:00Z")), "2026-12-28");
  // Berlin on 29 March 2026 has 23 hours, on 25 October 25.
  assert.equal(movingDate("@today+1", BERLIN, new Date("2026-03-28T23:30:00Z")), "2026-03-30");
  assert.equal(movingDate("@today+1", BERLIN, new Date("2026-10-24T22:30:00Z")), "2026-10-26");
});

test("overdue: before today, anew every day", () => {
  assert.equal(holds("2026-03-31", f("before", "@today")), true);
  assert.equal(holds("2019-01-01", f("before", "@today")), true);
  assert.equal(holds("2026-04-01", f("before", "@today")), false);
  assert.equal(holds("2026-04-01", f("before", "@today"), new Date("2026-04-01T22:00:00Z")), true);
  assert.equal(holds("", f("before", "@today")), false);
  assert.equal(holds(undefined, f("before", "@today")), false);
  assert.equal(holds("2026-04-08", f("on_or_before", "@today+7")), true);
  assert.equal(holds("2026-04-09", f("on_or_before", "@today+7")), false);
  assert.equal(holds("2026-04-06", f("after", "@week_end")), true);
  assert.equal(holds("2026-03-30", f("on_or_after", "@week_start")), true);
  assert.equal(holds("2026-04-01", f("eq", "@today")), true);
  assert.equal(holds("2026-04-01", f("neq", "@today")), false);
  assert.equal(holds("2026-04-15", f("between", "@month_start", { to: "@month_end" })), true);
  assert.equal(holds("2026-05-01", f("between", "@month_start", { to: "@month_end" })), false);
  assert.equal(holds("2026-04-15", f("between", "2026-04-10", { to: "@today" })), false);
  // Without a zone the UTC day counts, as for fixed dates.
  assert.equal(holds("2026-03-31", f("eq", "@today", { timeZone: undefined })), true);
  // An unknown token matches nothing.
  assert.equal(holds("2019-01-01", f("before", "@someday")), false);
});

test("timestamps count for their day in the condition's zone", () => {
  // 31 March 23:59 and 1 April 00:01 in Berlin.
  assert.equal(holds("2026-03-31 21:59:00", f("before", "@today"), now, created), true);
  assert.equal(holds("2026-03-31 22:01:00", f("before", "@today"), now, created), false);
  assert.equal(holds("2026-03-31T22:01:00Z", f("eq", "@today")), true);
});

test("formulas take moving dates and keep a zone for them; a text stays a text", () => {
  assert.equal(holds("2026-03-31", f("before", "@today"), now, formula), true);
  assert.equal(holds("2026-04-01", f("eq", "@today"), now, formula), true);
  assert.equal(conditionTimeZone({ op: "before", value: "@today" }, formula, BERLIN), BERLIN);
  assert.equal(conditionTimeZone({ op: "before", value: "2026-01-01" }, formula, BERLIN), undefined);
  assert.equal(holds("@today", f("eq", "@today"), now, title), true);
  assert.equal(usesMovingDate({ op: "eq", value: "@today" }, title), false);
  assert.equal(usesMovingDate({ op: "contains", value: "@today" }, due), false);
});

test("the schema keeps known tokens and refuses unknown ones", () => {
  for (const value of [...MOVING_DATES, "@today+7", "@today-7", "2026-01-01", ""]) assert.equal(filterSchema.safeParse(f("before", value)).success, true, value);
  for (const value of ["@someday", "@today+0"]) assert.equal(filterSchema.safeParse(f("on_or_after", value)).success, false, value);
  assert.equal(filterSchema.safeParse(f("between", "@week_start", { to: "@never" })).success, false);
  assert.equal(filterSchema.safeParse(f("eq", "@someone")).success, true);
  assert.deepEqual(filterSchema.parse(f("before", "@today")), f("before", "@today"));
});

test("views with moving dates follow the clock", () => {
  assert.equal(hasRelativeFilters(group(f("before", "@today"))), true);
  assert.equal(hasRelativeFilters(group(f("before", "2026-01-01"))), false);
  assert.equal(relativeDays(group(f("before", "2026-01-01")), now), "");
  assert.equal(relativeDays(group(f("before", "@today")), now), "2026-04-01");
  assert.equal(relativeDays(group(f("before", "@today", { timeZone: "UTC" })), now), "2026-03-31");
  const rows = ["2026-03-31", "2026-04-01"].map((day) => ({ id: day, cells: { due: day }, position: 0 })) as unknown as Row[];
  const view = { id: "v", name: "", type: "table", filters: [], sorts: [], filterGroup: group(f("before", "@today")) } as View;
  const shown = (at: Date) => queryRows(rows, [title, due], view, "", {}, {}, at).map((r) => r.id);
  assert.deepEqual(shown(now), ["2026-03-31"]);
  assert.deepEqual(shown(new Date("2026-04-01T22:00:01Z")), ["2026-03-31", "2026-04-01"]);
  assert.equal(matchesFilterGroup({ due: "2026-03-31" }, view.filterGroup!, [due], now), true);
});

test("another operator: comparisons keep the value, periods turn into it and back", () => {
  assert.equal(movedByOperator(f("before", "@today"), "after"), null);
  assert.equal(movedByOperator(f("before", "@today"), "empty"), null);
  assert.deepEqual(movedByOperator(f("before", "@today"), "contains"), { value: "" });
  assert.deepEqual(movedByOperator(f("before", "@today"), "in_relative"), { value: "today" });
  assert.deepEqual(movedByOperator(f("after", "@today+7"), "in_relative"), { value: "next_days", days: 7 });
  assert.deepEqual(movedByOperator(f("after", "@month_end"), "not_in_relative"), { value: "this_month" });
  assert.deepEqual(movedByOperator(f("after", "2026-01-01"), "in_relative"), { value: "today" });
  assert.equal(movedByOperator(f("in_relative", "today"), "before")?.value, "@today");
  assert.equal(movedByOperator(f("in_relative", "this_year"), "on_or_before")?.value, "@year_end");
  assert.equal(movedByOperator(f("in_relative", "last_7_days"), "before")?.value, "");
  assert.equal(movedByOperator(f("in_relative", "this_week"), "eq")?.value, "");
  assert.equal(movedByOperator(f("in_relative", "today"), "contains")?.value, "");
});

test("a new record takes no value from a moving date", () => {
  const fields = [title, due];
  for (const op of ["eq", "before", "on_or_after"] as const) assert.deepEqual(cellsFromFilters(fields, { filters: [f(op, "@today")] } as unknown as View), {});
});

test("chips and sentences say the value", () => {
  const t = (de: string, en: string) => (void de, en.split("||")[0]);
  const de = (german: string) => german;
  const chip = (condition: Filter) => ({ index: 0, field: "due", condition: { ...condition, kind: "condition" as const } });
  assert.equal(filterChipText(chip(f("before", "@today")), [due], t), "Fällig < today");
  assert.equal(filterSentence(chip(f("before", "@today")), [due], de), "Fällig ist vor heute");
  assert.equal(filterSentence(chip(f("on_or_after", "@today-1")), [due], de), "Fällig ist am oder nach heute − 1 Tag");
  assert.equal(filterSentence(chip(f("between", "@week_start", { to: "@today+3" })), [due], de), "Fällig liegt zwischen Anfang der Woche und heute + 3 Tage");
  assert.ok(MOVING_DATES.every((v) => movingDateText(v, t)));
  assert.equal(movingDateText("2026-01-01", t), null);
});

test("the control shows the fixed field, a moving value or its number of days", () => {
  const html = (value: string) => renderToStaticMarkup(createElement(MovingDate, { label: "Value", value, onChange: () => {}, children: createElement("i", null, "field") }));
  assert.match(html("2026-01-01"), /<i>field<\/i>/);
  assert.doesNotMatch(html("@today"), /<i>field<\/i>|type="number"/);
  assert.match(html("@today-14"), /type="number"[^>]*value="14"/);
});
