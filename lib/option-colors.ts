// Colours of the options of select and multi-select properties (#242).
// Each option may have one of the workspace tags' colours
// (lib/page-properties.ts PAGE_TAG_COLORS), stored next to the options as
// `optionColors: { [option]: colour }` in the property (the database's
// fields JSON). Since #868 every option gets one when it is created – by
// hand, in a cell, on the board, through the API, an import, a template or
// the AI: the fixed words keep their earlier colour (Done green, High
// red …), the others take the next colour in turn. Options from before got
// theirs once (data step option-colors-163, lib/data-steps.ts); an option
// whose colour was removed ("{}") shows the earlier look (the fixed words,
// otherwise grey). Client-safe.
import { isTagField, PAGE_TAG_COLORS, type PageTagColor } from "./page-properties";
import { sectionOptions } from "./option-sections";
import type { Field } from "./types";

export const OPTION_COLORS = PAGE_TAG_COLORS;
export type OptionColor = PageTagColor;
// New options take these in turn (grey would look like "no colour").
export const AUTO_COLORS: readonly OptionColor[] = PAGE_TAG_COLORS.filter((c) => c !== "gray");

export const isOptionColor = (value: unknown): value is OptionColor =>
  typeof value === "string" && (OPTION_COLORS as readonly string[]).includes(value);
// A select or multi-select with options of its own (tag-backed ones show
// the tags' colours, lib/tag-fields.ts).
export const hasOwnOptions = (f: Pick<Field, "type" | "tagOptions"> | undefined) =>
  !!f && (f.type === "select" || f.type === "multiselect") && !isTagField(f);

export function optionColor(f: Pick<Field, "optionColors"> | undefined, option: string): OptionColor | undefined {
  const color = f?.optionColors?.[option];
  return isOptionColor(color) ? color : undefined;
}

// The colour after `previous` in the round, or the one for this place in
// the list when there is no previous one.
export function nextColor(previous: OptionColor | undefined, index: number): OptionColor {
  const at = previous ? AUTO_COLORS.indexOf(previous) : -1;
  return AUTO_COLORS[at >= 0 ? (at + 1) % AUTO_COLORS.length : index % AUTO_COLORS.length];
}

// A fixed word's colour (legacyOptionColor), none for the other words.
const fixedColor = (option: string): OptionColor | undefined => {
  const legacy = legacyOptionColor(option);
  return legacy === "gray" ? undefined : legacy;
};
// The colours the fixed words stand for (green done, blue in progress,
// red high, yellow medium): other words take them only when the rest of
// the round is taken, so "Not started" is not red like an alarm.
const RESERVED = new Set<string>(["green", "blue", "red", "yellow"]);
// The first colour of the round from `start` on that no option of the
// property has yet (`taken`) and no fixed word stands for; then the first
// free one of those; when all are taken, `start` itself.
function freeColor(start: OptionColor, taken: ReadonlySet<string>): OptionColor {
  const at = Math.max(0, AUTO_COLORS.indexOf(start));
  const round = AUTO_COLORS.map((_, k) => AUTO_COLORS[(at + k) % AUTO_COLORS.length]);
  return round.find((c) => !taken.has(c) && !RESERVED.has(c)) ?? round.find((c) => !taken.has(c)) ?? start;
}
// The colours a property's options show: their own, else a fixed word's.
function takenColors(options: readonly string[], colors: Record<string, string | undefined>): Set<string> {
  const taken = new Set<string>();
  for (const option of options) {
    const color = colors[option] ?? fixedColor(option);
    if (color) taken.add(color);
  }
  return taken;
}

// The colour a new option gets (#868): a fixed word keeps the colour it
// always had (Done green, In progress blue, High red …); the others take
// the colour after the previous option's (or the one of their place), or
// the next one in the round that no other option of the property has
// (`taken`: their colours and the fixed words' colours), the colours the
// fixed words stand for only when no other is free (freeColor).
export function newOptionColor(option: string, previous: OptionColor | undefined, index: number, taken: ReadonlySet<string> = new Set()): OptionColor {
  return fixedColor(option) ?? freeColor(nextColor(previous, index), taken);
}

// The colour an option without one gets once (#868, lib/data-steps.ts),
// and options of old copies (backups, versions) when they come back: a
// fixed word its colour, the others the colour of their place – as the
// timeline showed them before – or the next one in the round that is not
// `taken` by another option of the property.
export function placeColor(option: string, index: number, taken: ReadonlySet<string> = new Set()): OptionColor {
  return fixedColor(option) ?? freeColor(AUTO_COLORS[index % AUTO_COLORS.length], taken);
}
// Gives the options of own selects and multi-selects without a colour
// their placeColor, in the order of the options, in place; tag-backed
// properties and coloured options stay as they are. Whether anything
// changed.
export function fillOptionColors(fields: Field[]): boolean {
  let changed = false;
  for (const f of fields) {
    if (!hasOwnOptions(f) || !Array.isArray(f.options) || !f.options.length) continue;
    const options = f.options;
    const own = (option: string) => optionColor(f, option);
    if (options.every(own)) continue;
    const taken = takenColors(options, Object.fromEntries(options.map((o) => [o, own(o)])));
    const colors: Record<string, OptionColor> = { ...f.optionColors };
    options.forEach((option, i) => {
      if (own(option)) return;
      colors[option] = placeColor(option, i, taken);
      taken.add(colors[option]);
    });
    f.optionColors = colors;
    changed = true;
  }
  return changed;
}

// fillOptionColors on a copy, for what is about to be stored.
export function withOptionColors(fields: Field[]): Field[] {
  const copy = structuredClone(fields);
  fillOptionColors(copy);
  return copy;
}

// Every option coloured in turn from the start ("Assign colours
// automatically"); replaces the colours set so far.
export function autoColors(options: readonly string[]): Record<string, OptionColor> {
  return Object.fromEntries(options.map((o, i) => [o, AUTO_COLORS[i % AUTO_COLORS.length]]));
}

// While the options are typed as text, a renamed option keeps its colour.
export function carryColors(
  colors: Record<string, string> | undefined,
  renames: readonly { from: string; to: string }[],
): Record<string, OptionColor> | undefined {
  if (!colors) return colors;
  const next: Record<string, OptionColor> = {};
  for (const [option, color] of Object.entries(colors)) if (isOptionColor(color)) next[option] = color;
  for (const r of renames) if (next[r.from] && !next[r.to]) next[r.to] = next[r.from];
  return next;
}

// Prepares the colours (and the sections, lib/option-sections.ts) of the
// properties as they are stored, in place:
// - a property without `optionColors` keeps the stored colours (an API
//   client that does not know them leaves them alone; `{}` clears them);
// - renamed options (`renames`, as database.update's optionRenames) take
//   their colour along;
// - options that are new to the property get one (newOptionColor),
//   options it had before stay as they are (coloured or not);
// - colours of options that are gone are dropped; no colours, no key.
// `before` is the stored state (omitted: every option is new).
export function colorOptions(
  fields: Field[],
  before?: readonly Field[] | null,
  renames: readonly { field: string; from: string; to: string }[] = [],
): Field[] {
  for (const f of fields) {
    if (!hasOwnOptions(f)) {
      delete f.optionColors;
      delete f.optionSections;
      continue;
    }
    const old = before?.find((o) => o.id === f.id);
    const stored = hasOwnOptions(old) ? old : undefined;
    // Their sections first: they decide the options' order.
    sectionOptions(f, stored, renames.filter((r) => r.field === f.id));
    const known = new Set(stored?.options || []);
    const given = f.optionColors === undefined ? stored?.optionColors : f.optionColors;
    const colors = carryColors(given || {}, []) || {};
    for (const r of renames) {
      if (r.field !== f.id) continue;
      // A renamed option is not a new one: uncoloured, it stays so.
      if (known.has(r.from)) known.add(r.to);
      const color = optionColor(stored, r.from);
      if (color && !colors[r.to]) colors[r.to] = color;
    }
    const options = f.options || [];
    const next: Record<string, OptionColor> = {};
    // New options skip the colours the others already show (#868).
    const taken = takenColors(options, colors);
    options.forEach((option, i) => {
      const color = colors[option] ?? (known.has(option) ? undefined : newOptionColor(option, next[options[i - 1]], i, taken));
      if (color) {
        next[option] = color;
        taken.add(color);
      }
    });
    if (Object.keys(next).length) f.optionColors = next;
    else delete f.optionColors;
  }
  return fields;
}

// The look options without a colour had before (#242 keeps it): a few
// fixed words in colour, everything else grey.
export function legacyOptionColor(value: string): "green" | "blue" | "red" | "yellow" | "gray" {
  if (["Erledigt", "Niedrig", "Done", "Low"].includes(value)) return "green";
  if (["In Arbeit", "Design", "In progress"].includes(value)) return "blue";
  if (["Hoch", "High"].includes(value)) return "red";
  if (["Mittel", "Produkt", "Medium", "Product"].includes(value)) return "yellow";
  return "gray";
}

// The classes of a value's chip (app/option-colors.css): its own colour,
// a tag's colour for tag-backed properties, otherwise the earlier look.
export function choiceChipClass(
  f: Pick<Field, "type" | "tagOptions" | "optionColors"> | undefined,
  value: string,
  tagColor?: (name: string) => OptionColor,
) {
  const color = f && isTagField(f) ? (tagColor?.(value) ?? "gray") : optionColor(f, value);
  return color ? `tag tag-choice tag-colored opt-${color}` : `tag tag-choice tag-${legacyOptionColor(value)}`;
}

// The colour a board column of an option is tinted with (#1014): the
// colour its chip shows – its own, its tag's, or the earlier look of the
// fixed words (grey otherwise). Only columns of select and multi-select
// properties; other columns (people, checkboxes …) and "no value" stay
// neutral (undefined).
export function columnTint(
  f: Pick<Field, "type" | "tagOptions" | "optionColors"> | undefined,
  value: string | null,
  tagColor?: (name: string) => OptionColor,
): OptionColor | undefined {
  if (!f || value === null || (f.type !== "select" && f.type !== "multiselect")) return undefined;
  if (isTagField(f)) return tagColor?.(value) ?? "gray";
  return optionColor(f, value) ?? legacyOptionColor(value);
}
