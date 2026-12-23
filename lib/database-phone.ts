// Databases on phones (#992): the pure parts of the phone presentation of
// table views (components/database-phone.tsx, components/database-view.tsx).
//
// - Cards instead of the table: the title and up to four properties as
//   chips. The view chooses them ("Auf dem Handy zeigen", view.phoneFields);
//   unset, Flowplan picks one of each kind in this order: status/select,
//   date, person, checkbox, tags – skipping hidden properties and those
//   no record of the view has a value in.
// - "Als Tabelle zeigen" in the tools' row shows the real table again,
//   remembered per view on the device (localStorage, PHONE_TABLE_KEY; "*"
//   stands for every view); the table keeps the same view chips and tools,
//   and the same button ("Als Karten zeigen") goes back (#1013).
// - Swipes on a card: right completes the record (its checkbox) or sets the
//   next status option, left reveals More. A finger that moved first
//   mostly up or down scrolls and never swipes (direction lock).
// - Quick add: the title and the two or three most important properties.
// - The full-screen record: "3 von 24" and the record before or after in
//   the view's order.
import { isEmptyValue } from "./empty-value";
import { isTagField } from "./page-properties";
import { isMultiPerson } from "./person-values";
import { doneRule, type DatabaseSettings } from "./database-settings-schema";
import type { Field, FilterGroup, FilterNode, Row, View } from "./types";

/** At most this many properties on a card (and in "Auf dem Handy zeigen"). */
export const PHONE_CARD_MAX = 4;
/** At most this many properties in the quick-add sheet besides the title. */
export const QUICK_ADD_MAX = 3;

/** Properties that are computed: shown, never typed. */
const COMPUTED = new Set(["formula", "rollup", "created_at", "updated_at", "created_by", "updated_by", "id", "progress", "sla", "last_contact", "next_step"]);

type Kind = "status" | "date" | "person" | "checkbox" | "tags";
const KINDS: Kind[] = ["status", "date", "person", "checkbox", "tags"];

// The kind a property counts as for the automatic choice (null: none).
function kindOf(field: Field): Kind | null {
  if (field.type === "select") return "status";
  if (field.type === "date") return "date";
  if (field.type === "person") return "person";
  if (field.type === "checkbox") return "checkbox";
  if (field.type === "multiselect") return "tags";
  return null;
}

// A select named like a status goes before other selects; a tag property
// before other multi-selects.
function rank(field: Field, statusId?: string) {
  if (field.id === statusId) return 0;
  if (field.type === "select" && /status|stand|zustand|phase|état|statut|状态/i.test(field.name)) return 1;
  if (isTagField(field)) return 1;
  return 2;
}

/**
 * The properties a view's cards show on phones, in order.
 * `fields` in the view's order; `hidden` the ids the view hides; `rows`
 * the view's records (only for the automatic choice: properties without any
 * value in them are skipped).
 */
export function phoneCardFields(
  view: Pick<View, "phoneFields">,
  fields: Field[],
  hidden: readonly string[],
  rows: readonly Pick<Row, "cells">[],
  settings?: DatabaseSettings,
): Field[] {
  const titleId = fields[0]?.id;
  const byId = new Map(fields.map((f) => [f.id, f]));
  // Chosen for the view: those that still exist, without the title.
  if (Array.isArray(view.phoneFields)) {
    const seen = new Set<string>();
    return view.phoneFields
      .filter((id) => typeof id === "string" && id !== titleId && byId.has(id) && !seen.has(id) && !!seen.add(id))
      .map((id) => byId.get(id)!)
      .slice(0, PHONE_CARD_MAX);
  }
  return autoFields(fields, (f) => !hidden.includes(f.id) && rows.some((r) => !isEmptyValue(r.cells[f.id], f.type)), PHONE_CARD_MAX, settings);
}

// One property of each kind, in the kinds' order, among those `usable`.
function autoFields(fields: Field[], usable: (f: Field) => boolean, max: number, settings?: DatabaseSettings): Field[] {
  const titleId = fields[0]?.id;
  const statusId = doneRule(fields, settings)?.field.id;
  const candidates = fields.filter((f) => f.id !== titleId && usable(f));
  const out: Field[] = [];
  for (const kind of KINDS) {
    const best = candidates
      .filter((f) => kindOf(f) === kind)
      .map((f, index) => ({ f, index }))
      .sort((a, b) => rank(a.f, statusId) - rank(b.f, statusId) || a.index - b.index)[0];
    if (best) out.push(best.f);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * The properties of the quick-add sheet: the cards' choice (the view's, or
 * the automatic one without skipping empty properties – a new database has
 * none yet), only those that can be typed and this person may set.
 */
export function quickAddFields(
  view: Pick<View, "phoneFields">,
  fields: Field[],
  hidden: readonly string[],
  readOnly: readonly string[] = [],
  settings?: DatabaseSettings,
): Field[] {
  const typed = (f: Field) => !COMPUTED.has(f.type) && !readOnly.includes(f.id) && !f.ai;
  const chosen = Array.isArray(view.phoneFields)
    ? phoneCardFields(view, fields, hidden, [], settings).filter(typed)
    : autoFields(fields, (f) => typed(f) && !hidden.includes(f.id), QUICK_ADD_MAX, settings);
  return chosen.slice(0, QUICK_ADD_MAX);
}

/** The cells of a record added with quick add: the title and what was set. */
export function quickAddCells(fields: Field[], title: string, values: Record<string, unknown>): Record<string, unknown> {
  const titleField = fields[0];
  const cells: Record<string, unknown> = {};
  const text = title.trim();
  if (titleField && text) cells[titleField.id] = text;
  for (const [id, value] of Object.entries(values)) {
    const field = fields.find((f) => f.id === id);
    if (!field || field.id === titleField?.id || COMPUTED.has(field.type)) continue;
    if (isEmptyValue(value, field.type)) continue;
    cells[id] = value;
  }
  return cells;
}

// ---- Swipes ----

/** A finger moved this far before the gesture decides its direction. */
export const SWIPE_SLOP_PX = 10;
/** Sideways at least this much more than up or down to count as a swipe. */
export const SWIPE_RATIO = 1.2;

/**
 * Which way a gesture goes, decided once the finger moved beyond the slop:
 * "x" (a swipe) only when clearly sideways, "y" (a scroll) otherwise; null
 * while undecided. Once decided it stays (the caller keeps the answer).
 */
export function swipeAxis(dx: number, dy: number, slop = SWIPE_SLOP_PX): "x" | "y" | null {
  if (dx * dx + dy * dy <= slop * slop) return null;
  return Math.abs(dx) > Math.abs(dy) * SWIPE_RATIO ? "x" : "y";
}

/** How far a card must be swiped to act: a third of its width, 72–140 px. */
export function swipeThreshold(width: number) {
  return Math.min(140, Math.max(72, width / 3));
}

/**
 * What a sideways swipe does once the finger lifts: right beyond the
 * threshold acts on the record ("primary"), left beyond it reveals the More
 * actions ("reveal"); a fast flick (px/ms) counts from half the threshold.
 */
export function swipeOutcome(dx: number, width: number, velocity = 0): "primary" | "reveal" | "none" {
  const needed = swipeThreshold(width);
  const flick = Math.abs(velocity) > 0.6 && Math.abs(dx) > needed / 2;
  if (dx >= needed || (flick && dx > 0)) return "primary";
  if (dx <= -needed || (flick && dx < 0)) return "reveal";
  return "none";
}

export type SwipeChange = { field: Field; value: unknown; kind: "complete" | "reopen" | "status" };

/**
 * What a swipe to the right changes on a record: its checkbox (the
 * database's "done" checkbox, else the first checkbox on the card) is
 * ticked – or unticked when it already is; without one the status (the
 * database's status select, else the first select on the card) moves to its
 * next option, after the last back to the first. null: nothing to change
 * (no such property, or one this person may not change).
 */
export function swipeRightChange(
  fields: Field[],
  card: Field[],
  row: Pick<Row, "cells">,
  settings?: DatabaseSettings,
  readOnly: readonly string[] = [],
): SwipeChange | null {
  const open = (f: Field | undefined) => !!f && !readOnly.includes(f.id) && !f.ai;
  const rule = doneRule(fields, settings);
  const checkbox = [rule?.field, ...card, ...fields].find((f) => f?.type === "checkbox" && open(f));
  if (checkbox) {
    const done = row.cells[checkbox.id] === true;
    return { field: checkbox, value: !done, kind: done ? "reopen" : "complete" };
  }
  const status = [rule?.field, ...card].find((f) => f?.type === "select" && (f.options?.length ?? 0) > 0 && open(f));
  if (!status) return null;
  const options = status.options || [];
  const current = row.cells[status.id];
  const at = typeof current === "string" ? options.indexOf(current) : -1;
  return { field: status, value: options[(at + 1) % options.length], kind: "status" };
}

// ---- The full-screen record ----

/** Where a record stands in the view's order: "3 von 24" and its neighbours. */
export function pagerPosition(ids: readonly string[], current: string) {
  const order = [...new Set(ids)];
  const index = order.indexOf(current);
  if (index < 0) return null;
  return { index, total: order.length, previous: order[index - 1] ?? null, next: order[index + 1] ?? null };
}

// ---- "Tabelle" per view on this device ----

export const PHONE_TABLE_KEY = "flowplan-phone-table";

/** The views shown as a table on this device, from the stored value. */
export function phoneTableViews(stored: string | null | undefined): string[] {
  if (!stored) return [];
  try {
    const value = JSON.parse(stored);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string").slice(-200) : [];
  } catch {
    return [];
  }
}

/** Whether the view shows its real table on this device ("*": every view). */
export function showsPhoneTable(views: readonly string[], viewId: string) {
  return views.includes("*") || views.includes(viewId);
}

/** The stored list after switching a view to the table (true) or to cards. */
export function withPhoneTable(views: readonly string[], viewId: string, table: boolean): string[] {
  const rest = views.filter((v) => v !== viewId);
  return (table ? [...rest, viewId] : rest).slice(-200);
}

// ---- Folded groups per person ----

/** The view's entry in the person's folds (lib/feed-folds.ts) for its groups. */
export const groupFoldsView = (viewId: string) => `groups:${viewId}`.slice(0, 100);

/** A group's key as stored (at most 100 characters: longer keys by a hash). */
export function groupFoldKey(key: string): string {
  if (key.length <= 100) return key;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `#${(hash >>> 0).toString(36)}:${key.slice(0, 80)}`;
}

// ---- Active filters as chips ----

export type FilterChip = { index: number; field: string; condition: Extract<FilterNode, { kind: "condition" }> };

/** The top-level conditions of a view's filters, each a removable chip
 *  (nested groups stay in the filter sheet). */
export function filterChips(group: FilterGroup): FilterChip[] {
  return group.rules.flatMap((rule, index) => (rule.kind === "condition" && !unfinished(rule) ? [{ index, field: rule.field, condition: rule }] : []));
}

// A condition still being filled in ("Name enthält …" without a value)
// filters nothing yet, so it gets no chip.
function unfinished(rule: Extract<FilterNode, { kind: "condition" }>): boolean {
  if (valueless(rule.op, (de) => de) !== null) return false;
  return !String(rule.value ?? "").trim() && !(rule.values ?? []).length;
}

/** The filters without the chip's condition. */
export function withoutFilterChip(group: FilterGroup, index: number): FilterGroup {
  return { ...group, rules: group.rules.filter((_, i) => i !== index) };
}

// The words of conditions without a value (literal calls, so the catalogues
// collect them).
function valueless(op: string, t: (de: string, en: string) => string): string | null {
  switch (op) {
    case "empty":
      return t("leer", "empty");
    case "notempty":
      return t("nicht leer", "not empty");
    case "checked":
      return t("abgehakt", "checked");
    case "unchecked":
      return t("nicht abgehakt", "not checked");
    case "complete":
      return t("vollständig", "complete");
    case "incomplete":
      return t("unvollständig", "incomplete");
    case "in_relative":
      return t("relativer Zeitraum", "relative period");
    case "not_in_relative":
      return t("außerhalb des Zeitraums", "outside the period");
    default:
      return null;
  }
}
const NEGATED = new Set(["neq", "not_contains", "none_of"]);

/** A filter chip's words: "Status: Offen", "Fällig: leer", "Person ≠ Ana". */
export function filterChipText(
  chip: FilterChip,
  fields: Pick<Field, "id" | "name" | "type">[],
  t: (de: string, en: string) => string,
  people: Pick<{ id: string; name: string }, "id" | "name">[] = [],
  // Names of other values that are stored as ids (a relation's records).
  nameOf?: (value: string) => string | undefined,
): string {
  const field = fields.find((f) => f.id === chip.field);
  const name = field?.name || t("gelöschte Eigenschaft", "deleted property");
  const c = chip.condition;
  const words = valueless(c.op, t);
  if (words) return `${name}: ${words}`;
  const person = (v: string) => nameOf?.(v) ?? (field && ["person", "created_by", "updated_by"].includes(field.type) ? people.find((p) => p.id === v)?.name || v : v);
  const values = (c.values?.length ? c.values : [c.value]).filter((v) => v !== undefined && v !== "").map(person);
  const shown = c.op === "between" && c.to ? `${person(c.value)} – ${person(c.to)}` : values.join(", ");
  const sign = NEGATED.has(c.op) ? " ≠ " : c.op === "gt" || c.op === "after" ? " > " : c.op === "lt" || c.op === "before" ? " < " : c.op === "gte" || c.op === "on_or_after" ? " ≥ " : c.op === "lte" || c.op === "on_or_before" ? " ≤ " : ": ";
  return `${name}${sign}${shown}`.slice(0, 80);
}

// The verb of a condition as words (literal calls, so the catalogues
// collect them); null: the chip's sign.
function verb(op: string, t: (de: string, en: string) => string): string | null {
  switch (op) {
    case "eq":
      return t("ist", "is");
    case "neq":
      return t("ist nicht", "is not");
    case "contains":
      return t("enthält", "contains");
    case "not_contains":
      return t("enthält nicht", "does not contain");
    case "starts_with":
      return t("beginnt mit", "starts with");
    case "ends_with":
      return t("endet mit", "ends with");
    case "before":
      return t("ist vor", "is before");
    case "after":
      return t("ist nach", "is after");
    case "on_or_before":
      return t("ist am oder vor", "is on or before");
    case "on_or_after":
      return t("ist am oder nach", "is on or after");
    case "gt":
      return t("ist größer als", "is greater than");
    case "gte":
      return t("ist mindestens", "is at least");
    case "lt":
      return t("ist kleiner als", "is less than");
    case "lte":
      return t("ist höchstens", "is at most");
    case "any_of":
      return t("ist eines von", "is any of");
    case "none_of":
      return t("ist keines von", "is none of");
    case "all_of":
      return t("enthält alle von", "has all of");
    case "between":
      return t("liegt zwischen", "is between");
    case "empty":
      return t("ist leer", "is empty");
    case "notempty":
      return t("ist nicht leer", "is not empty");
    case "checked":
      return t("ist abgehakt", "is checked");
    case "unchecked":
      return t("ist nicht abgehakt", "is not checked");
    case "complete":
      return t("ist vollständig", "is complete");
    case "incomplete":
      return t("ist unvollständig", "is incomplete");
    default:
      return null;
  }
}

/**
 * A condition as a sentence for the filter sheet on phones: "Status ist
 * nicht Erledigt", "Fällig ist leer". Conditions without words of their
 * own (relative periods) read as their chip.
 */
export function filterSentence(
  chip: FilterChip,
  fields: Pick<Field, "id" | "name" | "type">[],
  t: (de: string, en: string) => string,
  people: Pick<{ id: string; name: string }, "id" | "name">[] = [],
): string {
  const c = chip.condition;
  const words = verb(c.op, t);
  if (!words) return filterChipText(chip, fields, t, people);
  const field = fields.find((f) => f.id === chip.field);
  const name = field?.name || t("gelöschte Eigenschaft", "deleted property");
  if (valueless(c.op, t)) return `${name} ${words}`;
  const person = (v: string) => (field && ["person", "created_by", "updated_by"].includes(field.type) ? people.find((p) => p.id === v)?.name || v : v);
  const values = (c.values?.length ? c.values : [c.value]).filter((v) => v !== undefined && v !== "").map(person);
  const shown = c.op === "between" && c.to ? t(`${person(c.value)} und ${person(c.to)}`, `${person(c.value)} and ${person(c.to)}`) : values.join(", ");
  return (shown ? `${name} ${words} ${shown}` : `${name} ${words} …`).slice(0, 120);
}

/** Whether a person property takes several people (the bulk bar's picker). */
export const takesSeveralPeople = (field: Field) => isMultiPerson(field);

// ---- The date sheet of the full-screen record and quick add ----
// Quick choices as chips, a month to tap a day in, the time of day as two
// choices (hour, minute) in the person's clock (#986) and the reminder.
// Days are plain "YYYY-MM-DD" texts; a draft with a time is
// "YYYY-MM-DDTHH:MM" (components/date-input.tsx, lib/date-values.ts).

/** The day `n` days after `day` (before, for a negative `n`). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export type QuickDate = "today" | "tomorrow" | "nextWeek";

/** "Heute", "Morgen", "Nächste Woche" (the first day of next week). */
export function quickDates(today: string, weekStart: "monday" | "sunday" = "monday"): Record<QuickDate, string> {
  const [y, m, d] = today.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const first = weekStart === "sunday" ? 0 : 1;
  return { today, tomorrow: addDays(today, 1), nextWeek: addDays(today, (first - weekday + 7) % 7 || 7) };
}

/** A draft on another day; a time of day stays. */
export function withDay(draft: string, day: string): string {
  return draft.includes("T") ? `${day}${draft.slice(10)}` : day;
}

/** Hour and minute of a draft with a time (null without one). */
export function draftTime(draft: string): { hour: number; minute: number } | null {
  const match = /T(\d{2}):(\d{2})/.exec(draft);
  return match ? { hour: Number(match[1]), minute: Number(match[2]) } : null;
}

/** A draft at this time of day (on `day` while it has no date yet). */
export function withTime(draft: string, day: string, hour: number, minute: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${draft.slice(0, 10) || day}T${pad(hour)}:${pad(minute)}`;
}

/**
 * Whether the time choices read 12 hours: the property's own format
 * (#327) first, then the person's clock (#986: 24, 12 or null for the
 * language), then the language (`languageTwelve`).
 */
export function twelveHours(own: "24" | "12" | undefined, clock: 24 | 12 | null, languageTwelve: boolean): boolean {
  if (own) return own === "12";
  if (clock) return clock === 12;
  return languageTwelve;
}

/** The minutes to choose from: every five, and the current one. */
export function minuteChoices(current?: number): number[] {
  const list = Array.from({ length: 12 }, (_, i) => i * 5);
  if (current !== undefined && Number.isInteger(current) && current >= 0 && current < 60 && !list.includes(current)) list.push(current);
  return list.sort((a, b) => a - b);
}
