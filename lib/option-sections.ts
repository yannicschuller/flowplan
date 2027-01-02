// Sections of the options of a select or multi-select (#2144), like the
// groups of Notion's status: "To-do", "In progress", "Complete". Stored
// beside the options as `optionSections`, in their order; an option is in
// one section at most, and those in none come after all sections.
//
// `options` stays the flat list of every option, in the order shown:
// section by section, then the rest. Sorting, board columns and groups
// follow it, and what does not know sections works on as before. Within a
// section the order is that of `options` too, so an older app that moves
// an option there moves it here.
//
// A filter takes a whole section with the value `@section:<id>`: it stands
// for the options the section has at that moment (lib/database-filters.ts,
// lib/database-query.ts). Client-safe (no server imports).
import { isTagField } from "./page-properties";
import type { Field } from "./types";

export type OptionSection = { id: string; name: string; options: string[] };
export const MAX_OPTION_SECTIONS = 20;
export const MAX_SECTION_NAME = 100;

type Options = Pick<Field, "options" | "optionSections">;

// A section's name as stored, and how two are compared.
export const cleanSectionName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, MAX_SECTION_NAME).trim();
export const foldSectionName = (name: string) => cleanSectionName(name).toLocaleLowerCase();

// The sections as they may be stored: names trimmed and unique (case
// aside), only options the property has, each in one section, in the order
// of `options`. Two sections of one name (or id) become the first of them.
export function cleanSections(sections: readonly OptionSection[] | undefined, options: readonly string[]): OptionSection[] {
  if (!Array.isArray(sections)) return [];
  const known = new Set(options);
  const placed = new Set<string>();
  const out: OptionSection[] = [];
  for (const section of sections as OptionSection[]) {
    const name = typeof section?.name === "string" ? cleanSectionName(section.name) : "";
    if (!name || typeof section.id !== "string" || !section.id) continue;
    let target = out.find((s) => s.id === section.id || foldSectionName(s.name) === foldSectionName(name));
    if (!target) {
      if (out.length >= MAX_OPTION_SECTIONS) continue;
      out.push((target = { id: section.id, name, options: [] }));
    }
    for (const option of Array.isArray(section.options) ? section.options : []) {
      if (!known.has(option) || placed.has(option)) continue;
      placed.add(option);
      target.options.push(option);
    }
  }
  return out.map((s) => {
    const own = new Set(s.options);
    return { ...s, options: options.filter((o) => own.has(o)) };
  });
}

// The flat list in the order shown.
export function orderBySections(options: readonly string[], sections: readonly OptionSection[] | undefined): string[] {
  if (!sections?.length) return [...options];
  const placed = new Set(sections.flatMap((s) => s.options));
  return [...sections.flatMap((s) => s.options), ...options.filter((o) => !placed.has(o))];
}

// Renamed options stay in their section. An option merged into another one
// (`before`: the options so far) leaves that one where it is.
export function carrySections(
  sections: readonly OptionSection[] | undefined,
  renames: readonly { from: string; to: string }[],
  before: readonly string[] = [],
): OptionSection[] | undefined {
  if (!sections) return undefined;
  const next = sections.map((s) => ({ ...s, options: [...s.options] }));
  for (const { from, to } of renames) {
    if (before.includes(to) || next.some((s) => s.options.includes(to))) continue;
    for (const s of next) s.options = s.options.map((o) => (o === from ? to : o));
  }
  return next;
}

// Prepares sections and options as they are stored, in place (part of
// colorOptions, lib/option-colors.ts, which every change of a schema goes
// through): a property without `optionSections` keeps the stored ones (an
// older app does not know them; `[]` removes them), renamed options stay in
// theirs, and an empty list is no list.
export function sectionOptions(f: Field, stored: Field | undefined, renames: readonly { from: string; to: string }[] = []): void {
  const given = f.optionSections === undefined ? stored?.optionSections : f.optionSections;
  const sections = cleanSections(carrySections(given, renames, stored?.options), f.options || []);
  if (sections.length) {
    f.optionSections = sections;
    f.options = orderBySections(f.options || [], sections);
  } else delete f.optionSections;
}

// ---- Showing ----

export type OptionGroup = { section: OptionSection | null; options: string[] };
// The given options (all of them, or what a search found) by section, in
// the sections' order and the given one within each; without the empty
// ones. null: the property has no sections.
export function groupOptions(field: Options, options: readonly string[] = field.options || []): OptionGroup[] | null {
  const sections = field.optionSections;
  if (!sections?.length) return null;
  const at = new Map(sections.flatMap((s) => s.options.map((o) => [o, s] as const)));
  return [...sections, null]
    .map((section) => ({ section, options: options.filter((o) => (at.get(o) ?? null) === section) }))
    .filter((g) => g.options.length);
}

// For people outside (shared records, forms): the options as one list.
export const withoutSections = (fields: Field[]): Field[] =>
  fields.map((f) => {
    if (f.optionSections === undefined) return f;
    const { optionSections: _inside, ...rest } = f;
    return rest;
  });

// ---- Filters ----

const TOKEN = "@section:";
export const sectionValue = (id: string) => `${TOKEN}${id}`;
export const isSectionValue = (value: string): boolean => value.startsWith(TOKEN);
// The section a filter's value stands for; undefined for every other value
// and for a section that is gone (the value then matches no option, like
// one that was deleted).
export function sectionOf(field: Pick<Field, "type" | "tagOptions" | "optionSections"> | undefined, value: unknown): OptionSection | undefined {
  if (typeof value !== "string" || !isSectionValue(value) || !field || (field.type !== "select" && field.type !== "multiselect") || isTagField(field)) return undefined;
  const id = value.slice(TOKEN.length);
  return field.optionSections?.find((s) => s.id === id);
}
const names = new WeakMap<OptionSection, Set<string>>();
// The names a section stands for, in lower case as filters compare them.
export function sectionNames(section: OptionSection): Set<string> {
  let known = names.get(section);
  if (!known) names.set(section, (known = new Set(section.options.map((o) => o.toLowerCase()))));
  return known;
}

// ---- Arranging (the property's settings, components/option-color-list.tsx) ----

export type Arranged = { options: string[]; sections: OptionSection[] };
type Group = { id: string | null; options: string[] };
const groupsOf = ({ options, sections }: Arranged): Group[] => {
  const placed = new Set(sections.flatMap((s) => s.options));
  return [...sections.map((s) => ({ id: s.id as string | null, options: [...s.options] })), { id: null, options: options.filter((o) => !placed.has(o)) }];
};
const arranged = (groups: Group[], sections: OptionSection[]): Arranged => ({
  options: groups.flatMap((g) => g.options),
  sections: sections.map((s) => ({ ...s, options: groups.find((g) => g.id === s.id)!.options })),
});

// An option into a section (null: none), at the place `at` or its end; null
// when nothing moves.
export function placeOption(state: Arranged, option: string, section: string | null, at = Infinity): Arranged | null {
  const groups = groupsOf(state);
  const from = groups.find((g) => g.options.includes(option)),
    to = groups.find((g) => g.id === section);
  if (!from || !to) return null;
  const was = from.options.indexOf(option);
  from.options.splice(was, 1);
  const place = Math.max(0, Math.min(to.options.length, at));
  if (from === to && place === was) return null;
  to.options.splice(place, 0, option);
  return arranged(groups, state.sections);
}
// Dropped before or after another option.
export function dropOption(state: Arranged, option: string, over: string, side: "before" | "after"): Arranged | null {
  const to = groupsOf(state).find((g) => g.options.includes(over));
  if (!to || option === over) return null;
  const rest = to.options.filter((o) => o !== option);
  return placeOption(state, option, to.id, rest.indexOf(over) + (side === "after" ? 1 : 0));
}
// One place on; past the end of its section into the next one.
export function stepOption(state: Arranged, option: string, step: 1 | -1): Arranged | null {
  const groups = groupsOf(state);
  const g = groups.findIndex((x) => x.options.includes(option));
  if (g < 0) return null;
  const at = groups[g].options.indexOf(option) + step;
  if (at >= 0 && at < groups[g].options.length) return placeOption(state, option, groups[g].id, at);
  const next = groups[g + step];
  return next ? placeOption(state, option, next.id, step > 0 ? 0 : Infinity) : null;
}
// A section one place up or down, with its options.
export function stepSection(state: Arranged, id: string, step: 1 | -1): Arranged | null {
  const from = state.sections.findIndex((s) => s.id === id),
    to = from + step;
  if (from < 0 || to < 0 || to >= state.sections.length) return null;
  const sections = [...state.sections];
  sections.splice(to, 0, ...sections.splice(from, 1));
  return { options: orderBySections(state.options, sections), sections };
}
// Its options stay, without a section.
export function removeSection(state: Arranged, id: string): Arranged {
  const sections = state.sections.filter((s) => s.id !== id);
  return { options: orderBySections(state.options, sections), sections };
}
